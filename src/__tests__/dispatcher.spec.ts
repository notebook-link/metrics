import type { JupyterFrontEnd } from '@jupyterlab/application';
import { PageConfig } from '@jupyterlab/coreutils';
import { Event as JupyterEvent } from '@jupyterlab/services';
import { ISettingRegistry, SettingRegistry } from '@jupyterlab/settingregistry';
import { CommandRegistry } from '@lumino/commands';
import { JSONExt } from '@lumino/coreutils';
import { Stream } from '@lumino/signaling';
import { CommandExecuted } from '../emissions/command-executed';
import { CurrentChanged } from '../emissions/current-changed';
import { NotebookKernelExecuted } from '../emissions/notebook-kernel-executed';
import { IMetrics } from '../metrics';
import { dispatcher } from '../plugins';

// The dispatcher tests use the command registry without loading the notebook UI.
jest.mock('@jupyterlab/cells', () => ({}));
jest.mock('@jupyterlab/notebook', () => ({}));

// Let the event stream drain before checking what the collector received.
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const enabled: Partial<IMetrics.Filter> = {
  disabled: false,
  anonymous: false,
  sensitivity: 'high'
};

const commandEvent = (): JupyterEvent.Emission => ({
  level: { anonymous: false, sensitivity: 'high' },
  metrics: { command: 'metrics:test' },
  schema_id: CommandExecuted.SCHEMA,
  timestamp: new Date().toISOString(),
  version: CommandExecuted.VERSION
});

async function activate({
  user = {},
  excluded = {},
  override = ''
}: {
  user?: Partial<IMetrics.Filter>;
  excluded?: IMetrics.Filter['excluded'];
  override?: string;
} = {}) {
  jest.spyOn(PageConfig, 'getOption').mockReturnValue(override);
  const schema = JSONExt.deepCopy(
    jest.requireActual<ISettingRegistry.ISchema>('../../schema/dispatcher.json')
  );
  schema.properties!.excluded.default = excluded;
  let raw = JSON.stringify(user);
  const registry = new SettingRegistry({
    connector: {
      fetch: async id => ({
        id,
        raw,
        version: '1',
        data: { composite: {}, user: {} },
        schema
      }),
      save: async (_, value) => {
        raw = value;
      },
      list: jest.fn(),
      remove: jest.fn()
    }
  });
  const stream = new Stream<object, JupyterEvent.Emission>({});
  const emit = jest.fn().mockResolvedValue(undefined);
  const collect = jest.fn().mockResolvedValue(undefined);
  const app = {
    serviceManager: { events: { emit, stream } }
  } as unknown as JupyterFrontEnd;
  const start = () => dispatcher.activate(app, { collect }, registry);
  const stop = () => dispatcher.deactivate!(app);
  const api = await start();
  const commands = new CommandRegistry();
  commands.addCommand('metrics:test', { execute: () => undefined });
  const register = (target: IMetrics.IDispatcher) =>
    target.register(CommandExecuted.SCHEMA, emitter =>
      CommandExecuted.broadcast(emitter, commands)
    );
  register(api);
  return {
    api,
    collect,
    emit,
    register,
    start,
    stop,
    stream,
    execute: () => commands.execute('metrics:test'),
    update: (settings: Partial<IMetrics.Filter>) =>
      registry.upload(IMetrics.DISPATCHER, JSON.stringify(settings))
  };
}

describe('dispatcher', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('applies settings changes before posting to Jupyter Events', async () => {
    const { emit, execute, update } = await activate();
    await execute();
    expect(emit).not.toHaveBeenCalled();

    await update(enabled);
    await execute();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({
      schema_id: CommandExecuted.SCHEMA,
      data: { metrics: { command: 'metrics:test' } }
    });

    await update({ ...enabled, disabled: true });
    await execute();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it.each([
    { disabled: true },
    { anonymous: true },
    { sensitivity: 'moderate' as const },
    { excluded: { [CommandExecuted.SCHEMA]: true } }
  ])('blocks both emission and collection for %j', async policy => {
    const { emit, execute, collect, stream } = await activate({
      user: { ...enabled, ...policy }
    });
    await execute();
    stream.emit(commandEvent());
    await flush();
    expect(emit).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });

  it('collects only registered events with valid privacy labels', async () => {
    const { api, collect, stream } = await activate({ user: enabled });
    const event = {
      ...commandEvent(),
      schema_id: 'https://example.org/custom/v1'
    };
    api.register(event.schema_id);
    stream.emit({ ...event, schema_id: 'https://example.org/other/v1' });
    stream.emit({ schema_id: event.schema_id });
    stream.emit({ ...event, level: { anonymous: 'yes', sensitivity: 'high' } });
    stream.emit(event);
    await flush();
    expect(collect).toHaveBeenCalledTimes(1);
    expect(collect).toHaveBeenCalledWith(event.schema_id, event);
  });

  it('preserves exclusions for other URLs across all three settings layers', async () => {
    const { emit, execute, update } = await activate({
      excluded: { [CommandExecuted.SCHEMA]: true },
      user: { ...enabled, excluded: { [CurrentChanged.SCHEMA]: true } },
      override: JSON.stringify({
        excluded: { [NotebookKernelExecuted.SCHEMA]: false }
      })
    });
    await execute();
    expect(emit).not.toHaveBeenCalled();

    await update({ ...enabled, excluded: { [CommandExecuted.SCHEMA]: false } });
    await execute();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('gives page config the final say on both paths', async () => {
    const { emit, execute, collect, stream } = await activate({
      user: enabled,
      override: JSON.stringify({ excluded: { [CommandExecuted.SCHEMA]: true } })
    });
    await execute();
    stream.emit(commandEvent());
    await flush();
    expect(emit).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });

  it.each(['{', '{"disabled":0}', '{"excluded":{"custom":"yes"}}'])(
    'keeps metrics off for an invalid override %s',
    async override => {
      const warn = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const { emit, execute } = await activate({ user: enabled, override });
      await execute();
      expect(emit).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Invalid notebook-metrics override. Metrics disabled.'
      );
    }
  );

  it('disposes each activation and registers a source only once', async () => {
    const { api, register, emit, execute, start, stop } = await activate({
      user: enabled
    });
    register(api);
    await execute();
    await stop();
    await execute();
    expect(emit).toHaveBeenCalledTimes(1);

    register(await start());
    await execute();
    await stop();
    await execute();
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it('continues after a collector failure without logging event contents', async () => {
    const warning = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const { collect, stream } = await activate({ user: enabled });
    collect.mockRejectedValueOnce(new Error('private command arguments'));
    stream.emit(commandEvent());
    stream.emit(commandEvent());
    await flush();
    expect(collect).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith('Metrics collector failed.');
  });
});
