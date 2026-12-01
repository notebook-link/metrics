import { Cell, CodeCell } from '@jupyterlab/cells';
import { PathExt } from '@jupyterlab/coreutils';
import { Notebook, NotebookActions, NotebookPanel } from '@jupyterlab/notebook';
import { JSONObject } from '@lumino/coreutils';
import { DisposableDelegate, IDisposable } from '@lumino/disposable';
import type { IMetrics } from '../metrics';
import { SCHEMA_ROOT } from '../schema';

type Execution = {
  cell: Cell;
  notebook: Notebook;
};

type Outcome =
  | { success: true }
  | {
      success: false;
      output_type: 'error';
      ename: string;
      evalue: string;
      traceback: string[];
    };

/**
 * The notebook kernel executed metrics type.
 */
export type NotebookKernelExecuted = Outcome & {
  /**
   * The executed cell.
   */
  cell: {
    id: string;
    metadata: JSONObject;
  };

  /**
   * The executed notebook.
   */
  notebook: {
    id: string;
    filename: string;
    filepath: string;
    metadata: JSONObject;
  };
};

/**
 * A namespace for notebook kernel executed metrics.
 */
export namespace NotebookKernelExecuted {
  /**
   * The event schema version.
   */
  export const VERSION = '1';

  /**
   * The event schema URL.
   */
  export const SCHEMA = `${SCHEMA_ROOT}/notebook-kernel-executed/v${VERSION}`;

  /**
   * Broadcasts when notebook code cell execution succeeds or fails.
   * @param emitter - An event emitter, e.g. JupyterLab's event manager.
   * @returns a disposable that stops broadcasting when disposed.
   */
  export function broadcast(emitter: IMetrics.Event.Emitter): IDisposable {
    const seen = new WeakSet<CodeCell['outputArea']['future']>();
    const pending = new WeakSet<CodeCell>();
    const scheduled = (_: unknown, { cell }: Execution) => {
      if (!(cell instanceof CodeCell) || pending.has(cell)) {
        return;
      }
      // Only skip the future that predates this run. An empty rerun can
      // keep this run's future while it is still waiting for a reply.
      pending.add(cell);
      if (cell.outputArea.future) {
        seen.add(cell.outputArea.future);
      }
    };
    const executed = async (_: unknown, { notebook, cell }: Execution) => {
      const panel = notebook.parent;
      if (!(cell instanceof CodeCell) || !(panel instanceof NotebookPanel)) {
        return;
      }
      pending.delete(cell);
      const { future } = cell.outputArea;
      if (!future || seen.has(future)) {
        return;
      }
      seen.add(future);
      const reply = await future.done.catch(() => undefined);
      if (
        !reply ||
        (reply.content.status !== 'ok' && reply.content.status !== 'error') ||
        registration.isDisposed ||
        cell.isDisposed
      ) {
        return;
      }
      const { localPath, model, path } = panel.context;
      const { content } = reply;
      const outcome: Outcome =
        content.status === 'ok'
          ? { success: true }
          : {
              success: false,
              output_type: 'error',
              ename: content.ename,
              evalue: content.evalue,
              traceback: content.traceback
            };
      const data: IMetrics.Event<NotebookKernelExecuted> = {
        level: { anonymous: false, sensitivity: 'high' },
        metrics: {
          ...outcome,
          cell: {
            id: cell.model.id,
            metadata: cell.model.metadata as JSONObject
          },
          notebook: {
            id: notebook.id,
            filename: PathExt.basename(localPath),
            filepath: path,
            metadata: model.metadata as JSONObject
          }
        },
        timestamp: new Date().toISOString()
      };
      void emitter.emit({ data, schema_id: SCHEMA, version: VERSION });
    };

    const registration = new DisposableDelegate(() => {
      NotebookActions.executionScheduled.disconnect(scheduled);
      NotebookActions.executed.disconnect(executed);
    });
    NotebookActions.executionScheduled.connect(scheduled);
    NotebookActions.executed.connect(executed);
    return registration;
  }
}
