import type {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { PageConfig } from '@jupyterlab/coreutils';
import type { Event as JupyterEvent } from '@jupyterlab/services';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import type { ReadonlyJSONObject } from '@lumino/coreutils';
import { DisposableSet, IDisposable } from '@lumino/disposable';
import { IMetrics } from './metrics';

export const broadcasts: JupyterFrontEndPlugin<void> = {
  id: 'notebook-metrics:broadcasts',
  description: 'Register the built-in metrics sources',
  autoStart: true,
  requires: [IMetrics.IDispatcher],
  activate: ({ commands, shell }, { register }: IMetrics.IDispatcher) => {
    const {
      CommandExecuted,
      CurrentChanged,
      NotebookKernelExecuted,
      RuntimeError
    } = IMetrics.Event;
    register(CommandExecuted.SCHEMA, emitter =>
      CommandExecuted.broadcast(emitter, commands)
    );
    register(CurrentChanged.SCHEMA, emitter =>
      CurrentChanged.broadcast(emitter, shell)
    );
    register(NotebookKernelExecuted.SCHEMA, NotebookKernelExecuted.broadcast);
    register(RuntimeError.SCHEMA, RuntimeError.broadcast);
  }
};

export const collector: JupyterFrontEndPlugin<IMetrics.ICollector> = {
  id: IMetrics.COLLECTOR,
  description: 'A no-op collector for metrics emissions',
  provides: IMetrics.ICollector,
  activate: () => ({ collect: async () => undefined })
};

const subscriptions = new WeakMap<JupyterFrontEnd, IDisposable>();

export const dispatcher: JupyterFrontEndPlugin<IMetrics.IDispatcher> = {
  id: IMetrics.DISPATCHER,
  description: 'Filter metrics before broadcast and collection',
  autoStart: true,
  requires: [IMetrics.ICollector, ISettingRegistry],
  provides: IMetrics.IDispatcher,
  activate: async (
    app,
    collector: IMetrics.ICollector,
    registry: ISettingRegistry
  ) => {
    const { events } = app.serviceManager;
    const settings = await registry.load(IMetrics.DISPATCHER);
    const allows = Private.createFilter(settings);
    const schemas = new Set<string>();
    const sources = new DisposableSet();
    sources.add(settings);
    subscriptions.set(app, sources);

    // The stream also carries events from other producers.
    void Private.forward({
      stream: events.stream,
      collector,
      schemas,
      allows,
      sources
    });

    const register: IMetrics.IDispatcher['register'] = (schema, source) => {
      if (sources.isDisposed || schemas.has(schema)) {
        return;
      }

      async function emit(event: JupyterEvent.Request) {
        // In JupyterLab, emit posts the request to the server.
        if (
          sources.isDisposed ||
          event.schema_id !== schema ||
          !allows(schema, event.data)
        ) {
          return;
        }
        await events.emit(event).catch(() => undefined);
      }

      if (source) {
        sources.add(source({ emit }));
      }
      schemas.add(schema);
    };

    return { register };
  },
  deactivate: app => {
    subscriptions.get(app)?.dispose();
    subscriptions.delete(app);
  }
};

namespace Private {
  type Policy = Partial<IMetrics.Filter>;
  type Settings = ISettingRegistry.ISettings<Policy>;
  type Filter = (schema: string, data: ReadonlyJSONObject) => boolean;
  const sensitivityRank = { low: 1, moderate: 2, high: 3 };

  function readOverride(settings: Settings): Policy {
    const raw = PageConfig.getOption('notebook_metrics');
    if (!raw) {
      return {};
    }
    try {
      const override = JSON.parse(raw);
      if (settings.validate(raw) === null) {
        return override;
      }
    } catch {
      // A configured but unreadable policy must not enable collection.
    }
    console.warn('Invalid notebook-metrics override. Metrics disabled.');
    return { disabled: true };
  }

  export function createFilter(settings: Settings): Filter {
    const override = readOverride(settings);
    // JupyterLab replaces the whole object when a user sets any exclusion.
    // Read the overrides.json defaults separately so unrelated URLs survive.
    const defaults = settings.schema.properties?.excluded
      ?.default as Policy['excluded'];

    return (schema, data) => {
      const { disabled, anonymous, sensitivity, excluded } = settings.composite;
      if (override.disabled ?? disabled ?? true) {
        return false;
      }
      const blocked =
        override.excluded?.[schema] ??
        settings.user.excluded?.[schema] ??
        defaults?.[schema] ??
        excluded?.[schema];
      if (blocked) {
        return false;
      }

      const level = data.level as IMetrics.Event.Level | undefined;
      const anonymousOnly = override.anonymous ?? anonymous ?? true;
      const ceiling = override.sensitivity ?? sensitivity ?? 'low';
      return (
        typeof level?.anonymous === 'boolean' &&
        (level.anonymous || !anonymousOnly) &&
        typeof level.sensitivity === 'string' &&
        sensitivityRank[level.sensitivity] <= sensitivityRank[ceiling]
      );
    };
  }

  export async function forward(options: {
    stream: JupyterEvent.Stream;
    collector: IMetrics.ICollector;
    schemas: ReadonlySet<string>;
    allows: Filter;
    sources: IDisposable;
  }): Promise<void> {
    const { stream, collector, schemas, allows, sources } = options;
    for await (const event of stream) {
      if (sources.isDisposed) {
        return;
      }
      const { schema_id: schema } = event;
      if (!schemas.has(schema) || !allows(schema, event)) {
        continue;
      }
      try {
        await collector.collect(
          schema,
          event as unknown as IMetrics.Event<unknown>
        );
      } catch {
        // Collector errors may include the payload.
        console.warn('Metrics collector failed.');
      }
    }
  }
}
