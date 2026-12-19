# Working on notebook-metrics

This package lets Jupyter applications describe UI activity as versioned events.
Deployments decide how to collect them. Start with [README.md](README.md) for
development and [ONBOARDING.md](ONBOARDING.md) for the two collection paths.
On a shared branch, read the working diff before editing so you can build on
work already in progress.

## Follow one event

A command execution is a small example of the whole system.

1. In `src/emissions/command-executed.ts`, `broadcast` connects to the command
   registry, builds a typed event, and passes it to the supplied emitter. Its
   disposable disconnects the same listener.
2. In `src/plugins.ts`, the broadcasts plugin registers the schema and source
   with `IMetrics.IDispatcher`. Registration is idempotent per schema URL. A
   caller can also register a schema alone when another component already emits it.
3. The dispatcher reads the Jupyter event stream, checks registration and the
   effective filter, then awaits `collector.collect(schema, event)`. A rejected
   collection must leave the dispatcher able to process the next event.
4. In JupyterLab, the Python extension registers the YAML schema with Jupyter
   Server. A listener on `app.event_logger` can receive that event independently
   of the frontend collector. JupyterLite integrations use the frontend path.

Keep those responsibilities small. Use functions and typed payloads in emission
modules, Lumino disposables for subscriptions, and the public tokens in
`src/metrics.ts` for integration. A deployment should be able to supply its
own `IMetrics.ICollector` without editing a broadcast or the dispatcher.

## Respect the collection policy

The defaults in `schema/dispatcher.json` disable broadcasts and forwarding, allow only
anonymous events, and set a low sensitivity ceiling. Built-in broadcasts mark
their payloads non-anonymous and high sensitivity. The dispatcher checks the
policy before calling `events.emit`, which sends data to Jupyter Server in
JupyterLab. It also checks incoming events before calling the frontend collector.

Preserve the precedence of schema defaults, then user settings, then deployment
overrides from `PageConfig`. On Jupyter Server, `NOTEBOOK_METRICS_OVERRIDE`
points to the YAML file that supplies those overrides. Merge `excluded` by full
schema URL so an override for one event preserves choices for the others.
When adding a payload field, consider what command arguments, notebook metadata,
paths, or error text could reveal before assigning its event level.

## Change an event across its consumers

Keep the TypeScript payload and the corresponding YAML in
`notebook_metrics/emissions/` in agreement. The emission carries a schema URL
and a string version alongside `data`. The data contains `level`, `metrics`,
and an ISO timestamp. Match the URL and version to the YAML's `$id` and
`version`. Collectors, exclusions, and server listeners all use the full URL.

For a new built-in event, expose its type through `IMetrics.Event`, register its
broadcast in `src/plugins.ts`, add its schema name to
`notebook_metrics/__init__.py`, and include its URL in the dispatcher settings.
Use the command event as a reference on both sides of the language boundary.

## Verify the path you changed

- **Broadcast or dispatcher** — Run `jlpm test` from the repository root. Jest
  exercises payloads, listener disposal, filtering, and collector failures.
- **Server schema or listener** — Run `pytest notebook_metrics/tests` with the
  Python test extras installed. These tests register the packaged schemas with
  a real Jupyter Server event logger.
- **Browser-to-server delivery** — Run `jlpm build:prod` from the root, then
  `jlpm playwright test` from `ui-tests/`. Galata triggers a UI action and reads
  back the captured server event. See the [UI test setup](ui-tests/README.md)
  for first-time installation.
