# Test collection with a theme change

Use a clean test profile with no sensitive data. This walkthrough enables
command events and checks for `apputils:change-theme` without printing command
arguments. **Every command can send its arguments while this setting is on.**
The example consumers select the theme command after delivery.

In JupyterLab, install the extension with `python -m pip install notebook-metrics`.
The Python extension registers the [event schemas](./notebook_metrics/emissions/)
with Jupyter Server. JupyterLite uses the frontend collector only.

## Choose where to observe the event

In JupyterLab, allowed events reach Jupyter Server even with the default
no-op frontend collector. Either example below is enough to verify delivery.

### Jupyter Server listener

Save this as an importable module named `acme_metrics_listener.py` in the
server environment.

```python
COMMAND_EXECUTED = "https://schema.notebook.link/metrics/command-executed/v1"


def _jupyter_server_extension_points():
    return [{"module": "acme_metrics_listener"}]


def _load_jupyter_server_extension(app):
    async def listener(logger, schema_id, data):
        if data["metrics"]["command"] == "apputils:change-theme":
            app.log.info("Received a theme change")

    app.event_logger.add_listener(listener=listener, schema_id=COMMAND_EXECUTED)
```

Enable the listener with `jupyter server extension enable acme_metrics_listener`
and restart JupyterLab. Leave the default frontend collector in place.

### Frontend collector for JupyterLab or JupyterLite

Provide [`IMetrics.ICollector`](./src/metrics.ts) in your frontend extension.

```ts
import type { JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IMetrics } from 'notebook-metrics';

const collector: JupyterFrontEndPlugin<IMetrics.ICollector> = {
  id: 'acme-metrics:collector',
  provides: IMetrics.ICollector,
  activate: () => ({
    collect: async (schema, event) => {
      if (
        schema === IMetrics.Event.CommandExecuted.SCHEMA &&
        event.metrics.command === 'apputils:change-theme'
      ) {
        console.info('Received a theme change');
      }
    }
  })
};

export default collector;
```

Disable the built-in collector so only one plugin provides the token. In
JupyterLab, run `jupyter labextension disable notebook-metrics:collector`.
You can also specify the replacement in your extension's `package.json`.

```json
{
  "jupyterlab": {
    "extension": true,
    "disabledExtensions": {
      "notebook-metrics:collector": true
    }
  }
}
```

## Enable command events

In the settings editor, save these user settings for `notebook-metrics:dispatcher`.
The three exclusions block the other built-in events. Check for any
[deployment overrides](./README.md#configuration) before testing.

```json
{
  "disabled": false,
  "anonymous": false,
  "sensitivity": "high",
  "excluded": {
    "https://schema.notebook.link/metrics/current-changed/v1": true,
    "https://schema.notebook.link/metrics/notebook-kernel-executed/v1": true,
    "https://schema.notebook.link/metrics/runtime-error/v1": true
  }
}
```

All built-in events carry `anonymous: false` and `sensitivity: "high"`.
The [dispatcher settings](./schema/dispatcher.json) select which labels to
allow. Changing the settings does not redact or anonymize any payload.

## Verify both directions

1. Change the theme. Look for `Received a theme change` in the server log or
   browser console, depending on your consumer.
2. Set `disabled` to `true` and change the theme back. The message should
   stop. In JupyterLab, you can also check the browser's Network panel for
   command events posted to `/api/events`.
3. Restore your original settings and remove the test consumer.

If you see no message, check the [effective policy](./README.md#configuration)
and confirm that the chosen extension is enabled. For working tests, see
[frontend dispatch](./src/__tests__/notebook_metrics.spec.ts),
[server listeners](./notebook_metrics/tests/test_pass.py), and
[browser-to-server delivery](./ui-tests/tests/notebook_metrics.spec.ts).
