import { DisposableDelegate, IDisposable } from '@lumino/disposable';
import type { IMetrics } from '../metrics';
import { SCHEMA_ROOT } from '../schema';

/**
 * The runtime error metrics type.
 */
export type RuntimeError = { type: string; description: string };

/**
 * A namespace for runtime error metrics.
 */
export namespace RuntimeError {
  /**
   * The event schema version.
   */
  export const VERSION = '1';

  /**
   * The event schema URL.
   */
  export const SCHEMA = `${SCHEMA_ROOT}/runtime-error/v${VERSION}`;

  /**
   * Listens for window error/unhandledrejection events and broadcasts them.
   * @param emitter - An event emitter, e.g. JupyterLab's event manager.
   * @returns a disposable that stops broadcasting when disposed.
   */
  export function broadcast(emitter: IMetrics.Event.Emitter): IDisposable {
    const report = (metrics: RuntimeError) => {
      const data: IMetrics.Event<RuntimeError> = {
        level: { anonymous: false, sensitivity: 'high' },
        metrics,
        timestamp: new Date().toISOString()
      };
      void emitter.emit({ data, schema_id: SCHEMA, version: VERSION });
    };
    const errorHandler = ({ message }: ErrorEvent) => {
      report({ type: 'window-level error', description: message });
    };
    const rejectionHandler = ({ reason }: PromiseRejectionEvent) => {
      const message = reason?.message;
      report({
        type: 'window-level unhandled rejection',
        description:
          typeof message === 'string' ? message : 'onunhandledrejection'
      });
    };
    window.addEventListener('error', errorHandler);
    window.addEventListener('unhandledrejection', rejectionHandler);
    return new DisposableDelegate(() => {
      window.removeEventListener('error', errorHandler);
      window.removeEventListener('unhandledrejection', rejectionHandler);
    });
  }
}
