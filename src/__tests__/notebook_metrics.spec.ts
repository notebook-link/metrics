import { PageConfig } from '@jupyterlab/coreutils';
import { Event as JupyterEvent } from '@jupyterlab/services';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { CommandRegistry } from '@lumino/commands';
import { PromiseDelegate } from '@lumino/coreutils';
import { Signal } from '@lumino/signaling';
import { Widget } from '@lumino/widgets';
import { CommandExecuted } from '../emissions/command-executed';
import { CurrentChanged } from '../emissions/current-changed';
import { NotebookKernelExecuted } from '../emissions/notebook-kernel-executed';
import { IMetrics } from '../metrics';

jest.mock('@jupyterlab/cells', () => ({ CodeCell: class {} }));

jest.mock('@jupyterlab/notebook', () => {
  const { Signal } = jest.requireActual(
    '@lumino/signaling'
  ) as typeof import('@lumino/signaling');
  return {
    NotebookActions: {
      executionScheduled: new Signal({}),
      executed: new Signal({})
    },
    NotebookPanel: class {
      constructor(readonly context: unknown) {}
    }
  };
});

const { dispatcher } = jest.requireActual(
  '../plugins'
) as typeof import('../plugins');

const { CodeCell } = jest.requireMock('@jupyterlab/cells') as {
  CodeCell: new () => object;
};

const { NotebookActions, NotebookPanel } = jest.requireMock(
  '@jupyterlab/notebook'
) as {
  NotebookPanel: new (context: unknown) => unknown;
  NotebookActions: {
    executionScheduled: Signal<unknown, { notebook: unknown; cell: unknown }>;
    executed: Signal<
      unknown,
      { notebook: unknown; cell: unknown; success: boolean }
    >;
  };
};

const flush = async (count = 5) => {
  for (let index = 0; index < count; index++) {
    await Promise.resolve();
  }
};

const create = (): JupyterEvent.Emission =>
  ({
    level: { anonymous: false, sensitivity: 'high' },
    metrics: { command: 'metrics:test' },
    schema_id: CommandExecuted.SCHEMA,
    timestamp: new Date().toISOString(),
    version: CommandExecuted.VERSION
  }) as unknown as JupyterEvent.Emission;

const reset = (composite: Partial<IMetrics.Filter>) => {
  const sender = {};
  const changed = new Signal<
    typeof sender,
    ISettingRegistry.ISettings<Partial<IMetrics.Filter>>
  >(sender);
  const settings = {
    changed,
    composite
  } as unknown as ISettingRegistry.ISettings<Partial<IMetrics.Filter>>;
  return { settings };
};

const enqueue = <T>() => {
  const values: T[] = [];
  const resolvers: Array<(result: IteratorResult<T>) => void> = [];
  let done = false;

  const next = () => {
    if (values.length > 0) {
      return Promise.resolve({ value: values.shift()!, done: false });
    }
    if (done) {
      return Promise.resolve({ done: true, value: undefined as T });
    }
    return new Promise<IteratorResult<T>>(resolve => {
      resolvers.push(resolve);
    });
  };

  return {
    close: () => {
      done = true;
      for (const resolve of resolvers.splice(0)) {
        resolve({ done: true, value: undefined as T });
      }
    },
    push: (value: T) => {
      const resolve = resolvers.shift();
      if (resolve) {
        resolve({ done: false, value });
        return;
      }
      values.push(value);
    },
    stream: {
      [Symbol.asyncIterator]: () => ({ next })
    } as AsyncIterable<T>
  };
};

const activate = async (
  collector: IMetrics.ICollector,
  settings: ISettingRegistry.ISettings<Partial<IMetrics.Filter>>,
  stream: AsyncIterable<JupyterEvent.Emission>
) => {
  const plugin = dispatcher;
  const registry = {
    load: async () => settings
  } as unknown as ISettingRegistry;
  const events = {
    emit: jest.fn().mockResolvedValue(undefined),
    stream
  };
  const app = { serviceManager: { events } };
  const api = await plugin.activate(app as never, collector, registry);
  return { api };
};

describe('notebook-metrics', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('broadcasts command executions as schema events', async () => {
    const emitted: JupyterEvent.Request[] = [];
    const commands = new CommandRegistry();
    const label = 'Metrics Test';
    commands.addCommand('metrics:test', {
      execute: () => undefined,
      label
    });

    const registration = CommandExecuted.broadcast(
      { emit: async event => void emitted.push(event) },
      commands
    );

    await commands.execute('metrics:test', { source: 'jest' });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      data: {
        level: { anonymous: false, sensitivity: 'high' },
        metrics: {
          args: { source: 'jest' },
          command: 'metrics:test',
          label
        }
      },
      schema_id: CommandExecuted.SCHEMA,
      version: CommandExecuted.VERSION
    });

    registration.dispose();
    await commands.execute('metrics:test');

    expect(emitted).toHaveLength(1);
  });

  it('broadcasts notebook kernel executions as schema events', async () => {
    const emitted: JupyterEvent.Request[] = [];
    const registration = NotebookKernelExecuted.broadcast({
      emit: async event => void emitted.push(event)
    });

    const context = {
      path: 'drive:examples/Untitled.ipynb',
      localPath: 'examples/Untitled.ipynb',
      model: { metadata: { course: { name: 'metrics' } } }
    };
    const notebook = { id: 'id345', parent: new NotebookPanel(context) };
    const model = {
      type: 'code',
      executionCount: null,
      id: '32',
      metadata: { editable: false }
    };
    const outputArea: { future?: { done: Promise<{ content: unknown }> } } = {};
    const cell = Object.assign(new CodeCell(), { model, outputArea });
    const execution = { notebook, cell };
    const { executed, executionScheduled } = NotebookActions;
    const run = (content: { status: string }) => {
      executionScheduled.emit(execution);
      outputArea.future = { done: Promise.resolve({ content }) };
      executed.emit({ ...execution, success: content.status === 'ok' });
    };
    const ok = { status: 'ok', execution_count: null };
    const error = {
      status: 'error',
      ename: 'NameError',
      evalue: "name 'foo' is not defined",
      traceback: ['Traceback']
    };

    // An empty run can inherit a future that predates the subscription.
    outputArea.future = { done: Promise.resolve({ content: ok }) };
    executionScheduled.emit(execution);
    executed.emit({ ...execution, success: true });
    run(ok);
    run(error);
    run({ status: 'aborted' });
    await flush();

    const metrics = {
      cell: { id: model.id, metadata: model.metadata },
      notebook: {
        id: notebook.id,
        filename: 'Untitled.ipynb',
        filepath: context.path,
        metadata: context.model.metadata
      }
    };
    expect(emitted.map(event => event.data.metrics)).toEqual([
      { ...metrics, success: true },
      {
        ...metrics,
        success: false,
        output_type: 'error',
        ename: error.ename,
        evalue: error.evalue,
        traceback: error.traceback
      }
    ]);
    for (const event of emitted) {
      expect(event).toMatchObject({
        data: {
          level: { anonymous: false, sensitivity: 'high' },
          timestamp: expect.any(String)
        },
        schema_id:
          'https://schema.notebook.link/metrics/notebook-kernel-executed/v1',
        version: '1'
      });
    }

    // An empty rerun still has the previous run's future.
    run(ok);
    executionScheduled.emit(execution);
    executed.emit({ ...execution, success: true });
    executed.emit({
      notebook,
      cell: { model: { type: 'markdown' } },
      success: true
    });
    await flush();
    expect(emitted).toHaveLength(3);

    run(ok);
    registration.dispose();
    run(ok);
    await flush();
    expect(emitted).toHaveLength(3);
  });

  it('broadcasts the pending kernel reply once after an empty rerun', async () => {
    const emitted: JupyterEvent.Request[] = [];
    const registration = NotebookKernelExecuted.broadcast({
      emit: async event => void emitted.push(event)
    });
    const notebook = {
      id: 'notebook',
      parent: new NotebookPanel({
        path: 'a.ipynb',
        localPath: 'a.ipynb',
        model: { metadata: {} }
      })
    };
    const content = {
      status: 'error',
      ename: 'ValueError',
      evalue: 'original run',
      traceback: []
    };
    const reply = new PromiseDelegate<{ content: typeof content }>();
    const outputArea: { future?: { done: typeof reply.promise } } = {};
    const cell = Object.assign(new CodeCell(), {
      model: { id: '32', metadata: {} },
      outputArea
    });
    const execution = { cell, notebook };
    const { executionScheduled, executed } = NotebookActions;

    try {
      executionScheduled.emit(execution);
      outputArea.future = { done: reply.promise };
      // The empty rerun completes while the original request is pending.
      executionScheduled.emit(execution);
      executed.emit({ ...execution, success: true });
      await flush();
      expect(emitted).toHaveLength(0);

      reply.resolve({ content });
      executed.emit({ ...execution, success: false });
      await flush();
      expect(emitted.map(event => event.data.metrics)).toMatchObject([
        { success: false, evalue: content.evalue }
      ]);
    } finally {
      registration.dispose();
    }
  });

  it('ignores null current-changed notifications', () => {
    const emitted: JupyterEvent.Request[] = [];
    const sender = {};
    const currentChanged = new Signal<
      typeof sender,
      { newValue: Widget | null; oldValue: Widget | null }
    >(sender);

    const registration = CurrentChanged.broadcast(
      { emit: async event => void emitted.push(event) },
      { currentChanged } as never
    );

    currentChanged.emit({ newValue: null, oldValue: null });

    expect(emitted).toHaveLength(0);

    const widget = new Widget();
    const label = 'Notebook';
    widget.title.label = label;
    currentChanged.emit({ newValue: widget, oldValue: null });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      data: { metrics: { label } },
      schema_id: CurrentChanged.SCHEMA
    });

    registration.dispose();
  });

  it('does not dispatch excluded schemas from settings', async () => {
    jest.spyOn(PageConfig, 'getOption').mockReturnValue('');
    const collector = { collect: jest.fn().mockResolvedValue(undefined) };
    const { settings } = reset({
      anonymous: false,
      disabled: false,
      excluded: { [CommandExecuted.SCHEMA]: true },
      sensitivity: 'high'
    });
    const queue = enqueue<JupyterEvent.Emission>();
    const { api } = await activate(collector, settings, queue.stream);

    api.register(CommandExecuted.SCHEMA);
    queue.push(create());
    await flush(20);
    queue.close();

    expect(collector.collect).toHaveBeenCalledTimes(0);
  });

  it('lets page config overrides exclude schemas before dispatch', async () => {
    jest
      .spyOn(PageConfig, 'getOption')
      .mockReturnValue(
        JSON.stringify({ excluded: { [CommandExecuted.SCHEMA]: true } })
      );
    const collector = { collect: jest.fn().mockResolvedValue(undefined) };
    const { settings } = reset({
      anonymous: false,
      disabled: false,
      excluded: { [CommandExecuted.SCHEMA]: false },
      sensitivity: 'high'
    });
    const queue = enqueue<JupyterEvent.Emission>();
    const { api } = await activate(collector, settings, queue.stream);

    api.register(CommandExecuted.SCHEMA);
    queue.push(create());
    await flush(20);
    queue.close();

    expect(collector.collect).toHaveBeenCalledTimes(0);
  });

  it('catches collector failures and continues dispatching', async () => {
    jest.spyOn(PageConfig, 'getOption').mockReturnValue('');
    const warning = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const collector = {
      collect: jest
        .fn()
        .mockRejectedValueOnce(new Error('collector failed'))
        .mockResolvedValueOnce(undefined)
    };
    const { settings } = reset({
      anonymous: false,
      disabled: false,
      excluded: { [CommandExecuted.SCHEMA]: false },
      sensitivity: 'high'
    });
    const queue = enqueue<JupyterEvent.Emission>();
    const { api } = await activate(collector, settings, queue.stream);
    api.register(CommandExecuted.SCHEMA);
    queue.push(create());
    queue.push(create());
    await flush(20);
    queue.close();
    expect(collector.collect).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith(
      'metrics collector failed',
      expect.objectContaining({ message: 'collector failed' })
    );
  });
});
