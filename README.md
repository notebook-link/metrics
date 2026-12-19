# `notebook-metrics`

A JupyterLab/JupyterLite extension for Jupyter UI metrics.

If you are integrating the package for the first time, start with the
[onboarding guide](./ONBOARDING.md).

## Usage

**Built-in broadcasts are off by default.** In JupyterLab, enabling a broadcast
lets the browser send that event to Jupyter Server, even when the frontend
collector does nothing. Review the [event schemas](./notebook_metrics/emissions/)
before enabling collection. All four events are marked non-anonymous and highly
sensitive.

| Event                    | Trigger                                             | Data to consider                                                           |
| ------------------------ | --------------------------------------------------- | -------------------------------------------------------------------------- |
| `CommandExecuted`        | A command runs                                      | Command ID, label and arguments                                            |
| `CurrentChanged`         | The shell switches to a widget                      | Widget label or caption, which can include a filename                      |
| `NotebookKernelExecuted` | A code cell gets an `ok` or `error` reply           | Notebook path, notebook and cell metadata, and any exception and traceback |
| `RuntimeError`           | The window receives `error` or `unhandledrejection` | Error message                                                              |

The dispatcher checks the policy before sending a broadcast to Jupyter Events.
It checks incoming events again before passing them to the frontend collector.
Use `register(schema, source)` to get both checks. If a component posts directly
to Jupyter Events, `register(schema)` only controls frontend collection.

The default collector discards events. The [onboarding guide](./ONBOARDING.md)
shows how to test a single event with a custom frontend collector in JupyterLab
or JupyterLite, or with a server listener in JupyterLab.

### Configuration

To enable **all four broadcasts** by default, add this entry to
[`settings/overrides.json`](https://jupyterlab.readthedocs.io/en/stable/user/directories.html#overrides-json)
in the JupyterLab application directory reported by `jupyter lab path`.

```json
{
  "notebook-metrics:dispatcher": {
    "disabled": false,
    "anonymous": false,
    "sensitivity": "high"
  }
}
```

Users can change these defaults in JupyterLab settings. To give a setting
precedence over user choices, set `NOTEBOOK_METRICS_OVERRIDE` to the path of
a YAML file before starting Jupyter Server. For example, this file blocks
notebook execution events while leaving other choices alone.

```yaml
excluded:
  'https://schema.notebook.link/metrics/notebook-kernel-executed/v1': true
```

The browser reads these values from `PageConfig`. Each full schema URL in
`excluded` follows the same order as the other settings, from application
defaults to user settings to `PageConfig`. An empty file supplies no overrides.
If the configured file cannot be read or the policy fails validation, the
dispatcher disables broadcasts and frontend collection.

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
# From the repository root, install the package in development mode
python -m pip install -e ".[test]" "jupyter-builder>=1.0.0" "jupyterlab>=4,<5"
# Link your development version of the extension with JupyterLab
jupyter labextension develop . --overwrite
# Rebuild extension TypeScript source after making changes
jlpm build
```

Run these commands in separate terminals. After a change finishes building,
refresh JupyterLab to load it.

```bash
jlpm watch
jupyter lab
```

`jlpm build` generates source maps for this extension. To generate them for
JupyterLab core extensions as well, run `jupyter lab build --minimize=False`.

### Development uninstall

Run `python -m pip uninstall notebook-metrics`. Then use
`jupyter labextension list` to locate the `labextensions` directory and remove
the `notebook-metrics` symlink created by `jupyter labextension develop`.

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

Run the [Jest](https://jestjs.io/) suite from the repository root.

```sh
jlpm install
jlpm test
```

#### Integration tests

The [browser tests](./ui-tests/README.md) use Playwright and Galata to
trigger actions in JupyterLab and verify what reaches Jupyter Server.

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
