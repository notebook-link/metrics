import json
import warnings
from os import environ
from pathlib import Path

from jupyter_events import yaml

js_package = "notebook-metrics"
py_package = "notebook_metrics"
schemas = [
    "command-executed",
    "current-changed",
    "notebook-kernel-executed",
    "runtime-error",
]

try:
    from ._version import __version__
except ImportError:
    warnings.warn(f"Importing '{py_package}' outside a proper installation.")
    __version__ = "dev"


def _jupyter_labextension_paths():
    return [{"src": "labextension", "dest": js_package}]


def _jupyter_server_extension_points():
    return [{"module": py_package}]


def _read_override(path):
    """Serialize dispatcher settings for the browser without exposing unrelated keys."""
    override = yaml.loads(Path(path).read_text(encoding="utf-8"))
    if override is None:
        return "{}"
    if not isinstance(override, dict) or override.keys() - {
        "anonymous", "disabled", "excluded", "sensitivity"
    }:
        raise ValueError("Expected a mapping of dispatcher settings")
    return json.dumps(override, allow_nan=False)


def _load_jupyter_server_extension(app):
    app.log.info(f"{py_package} {__version__} registering event schemas")
    for schema in schemas:
        schema_path = Path(__file__).parent / "emissions" / f"{schema}.yml"
        app.event_logger.register_event_schema(schema_path)

    override_path = environ.get("NOTEBOOK_METRICS_OVERRIDE")
    if not override_path:
        return

    try:
        override = _read_override(override_path)
    except Exception as error:
        # YAML parsing errors can contain the original file contents.
        app.log.warning(
            "Cannot load NOTEBOOK_METRICS_OVERRIDE (%s). Metrics disabled.",
            type(error).__name__,
        )
        override = json.dumps({"disabled": True})

    page_config = app.web_app.settings.setdefault("page_config_data", {})
    page_config[py_package] = override
