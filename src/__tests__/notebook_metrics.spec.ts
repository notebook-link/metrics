import type { Event as JupyterEvent } from '@jupyterlab/services';
import { CommandRegistry } from '@lumino/commands';
import { PromiseDelegate } from '@lumino/coreutils';
import { Signal } from '@lumino/signaling';
import { Widget } from '@lumino/widgets';
import { CommandExecuted } from '../emissions/command-executed';
import { CurrentChanged } from '../emissions/current-changed';
import { NotebookKernelExecuted } from '../emissions/notebook-kernel-executed';
import { RuntimeError } from '../emissions/runtime-error';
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

// Let pending kernel replies finish before checking the emitted events.
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('built-in broadcasts', () => {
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

  it('handles rejections without a string message and detaches the listener', () => {
    const emit = jest.fn().mockResolvedValue(undefined);
    const registration = RuntimeError.broadcast({ emit });
    const reject = (reason: unknown) =>
      window.dispatchEvent(
        Object.assign(new Event('unhandledrejection'), { reason })
      );

    reject(null);
    reject({ message: { private: true } });
    reject(new Error('test rejection'));
    registration.dispose();
    reject(new Error('after disposal'));

    expect(
      emit.mock.calls.map(([event]) => event.data.metrics.description)
    ).toEqual([
      'onunhandledrejection',
      'onunhandledrejection',
      'test rejection'
    ]);
  });
});
