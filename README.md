# `notebook-metrics`

A JupyterLab/JupyterLite extension for Jupyter UI metrics.

If you are integrating the package for the first time, start with the
[onboarding guide](./ONBOARDING.md).

## Usage

This package contains four Jupyter extensions.

### Jupyter server extension

The Jupyter server extension, `notebook_metrics` registers event schemas for four types of metrics events:

1. `CommandExecuted` events (`anonymous`: `false`, `sensitivity`: `"high"`), which are emitted every time the command registry executes a command
2. `CurrentChanged` events (`anonymous`: `false`, `sensitivity`: `"high"`), which are emitted every time a non-`null` new value is emitted by the application shell's `currentChanged` signal
3. `NotebookKernelExecuted` events (`anonymous`: `false`, `sensitivity`: `"high"`), which are emitted when the kernel replies `ok` or `error` to a notebook code cell execution. Both outcomes include the notebook path, notebook metadata, cell ID, and cell metadata. Errors also include the exception name, value, and traceback.
4. `RuntimeError` events (`anonymous`: `false`, `sensitivity`: `"high"`), which are emitted every time an `error` or `unhandledpromiserejection` listener on the application `window` is invoked

### JupyterLab/JupyterLite dispatcher extension

The front-end dispatcher extension listens for registered events and dispatches them based on filter and user settings to a collector extension. It also provides a single API point of entry, a function called `register(...)`, which registers an event schema URL and an optional broadcast source that emits metrics events for dispatch. In cases where no broadcast is necessary (e.g., where a UI component automatically emits metrics events), the `source` argument can be omitted.

### JupyterLab/JupyterLite collector extension

The collector extension is the client that receives metrics emissions. The default implementation is a no-op and in production, the extension `notebook-metrics:collector` needs to be disabled and replaced with a custom extension that `provides` an `IMetrics.ICollector` for the dispatcher extension to use. The `interface` for a collector is minimal:

```ts
interface ICollector {
  collect: (schema: string, event: IMetrics.Event) => Promise<void>;
}
```

An extension that replaces the default no-op collector would have this shape:

```ts
const collector: JupyterFrontEndPlugin<IMetrics.ICollector> = {
  id: 'my-collector-extension',
  description: 'A collector for metrics emissions',
  provides: IMetrics.ICollector,
  activate: (): IMetrics.ICollector => ({
    collect: async (schema: string, event: IMetrics.Event) => {
      // Save emission here...
    }
  })
};
```

### JupyterLab/JupyterLite broadcasts extension

This frontend extension registers the four metrics event types that ship with this package.
In JupyterLab, each broadcast sends an event to Jupyter Server before the dispatcher applies its filters.
Notebook and cell metadata are sent in full on each execution. Their size and the number of cells run determine the traffic.

### Configuration

The dispatcher can limit forwarding to the frontend collector through the
JupyterLab user settings system or the JupyterLab `PageConfig` object.

There are several ways to populate `PageConfig`, (which is an object literal
loaded in the HTML page that hosts JupyterLab). As a convenience for JupyterLab
deployment, this package supports setting a path to a YAML file as an
environment variable, `NOTEBOOK_METRICS_OVERRIDE`.

The contents of an override file are the same keys that exist in the user
settings (`dispatcher.json`) and **if set, they always take precedence over user
settings**.

Here is an example override file for the most permissive emission settings:

```yml
anonymous: false
disabled: false
excluded:
  'https://schema.notebook.link/metrics/command-executed/v1': false
  'https://schema.notebook.link/metrics/current-changed/v1': false
  'https://schema.notebook.link/metrics/notebook-kernel-executed/v1': false
  'https://schema.notebook.link/metrics/runtime-error/v1': false
sensitivity: high
```

## Requirements

- Python >= 3.9
- JupyterLab >= 4.0.0,<5

## Install

```bash
python -m pip install notebook-metrics
```

## Uninstall

To remove the extension, execute:

```bash
python -m pip uninstall notebook-metrics
```

## Contributing

### Development install

Building from a checkout requires Python 3.10 or newer and Node.js 24.x.
`jupyter-builder` provides the build command and the `jlpm` Yarn wrapper.
On Apple silicon, `pixi run --locked jlpm build` uses the project's pinned tools.

```bash
# Clone the repo to your local environment
# Change directory to the metrics directory
# Install package in development mode
python -m pip install -e ".[test]" "jupyter-builder>=1.0.0" "jupyterlab>=4,<5"
# Link your development version of the extension with JupyterLab
jupyter labextension develop . --overwrite
# Rebuild extension Typescript source after making changes
jlpm build
```

You can watch the source directory and run JupyterLab at the same time in different terminals to watch for changes in the extension's source and automatically rebuild the extension.

```bash
# Watch the source directory in one terminal, automatically rebuilding when needed
jlpm watch
# Run JupyterLab in another terminal
jupyter lab
```

With the watch command running, every saved change will immediately be built locally and available in your running JupyterLab. Refresh JupyterLab to load the change in your browser (you may need to wait several seconds for the extension to be rebuilt).

By default, the `jlpm build` command generates the source maps for this extension to make it easier to debug using the browser dev tools. To also generate source maps for the JupyterLab core extensions, you can run the following command:

```bash
jupyter lab build --minimize=False
```

### Development uninstall

```bash
python -m pip uninstall notebook-metrics
```

In development mode, you will also need to remove the symlink created by `jupyter labextension develop`
command. To find its location, you can run `jupyter labextension list` to figure out where the `labextensions`
folder is located. Then you can remove the symlink named `notebook-metrics` within that folder.

### Testing the extension

#### Python tests

Install the editable package with test extras, then run:

```sh
python -m pip install -e ".[test]"
pytest -vv -r ap --cov notebook_metrics
```

On Apple silicon, you can run the same tests in the locked Pixi environment.

```sh
pixi run --locked -e test python -m pytest notebook_metrics/tests
```

#### Frontend tests

This extension is using [Jest](https://jestjs.io/) for JavaScript code testing.

To execute them, execute:

```sh
jlpm install
jlpm test
```

#### Integration tests

This extension uses [Playwright](https://playwright.dev/docs/intro) for the integration tests (aka user level tests).
More precisely, the JupyterLab helper [Galata](https://github.com/jupyterlab/jupyterlab/tree/master/galata) is used to handle testing the extension in JupyterLab.

More information are provided within the [ui-tests](./ui-tests/README.md) README.

The local flow that is currently validated in this repo is:

```sh
jlpm build:prod
cd ui-tests
jlpm install
jlpm playwright install
PLAYWRIGHT_HTML_OPEN=never jlpm playwright test
cd ..
```

### Packaging the extension

See [RELEASE](RELEASE.md)
