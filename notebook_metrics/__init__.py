import json
from jupyter_events import yaml
from os import environ
from pathlib import Path
import warnings

js_package = "notebook-metrics"
py_package = "notebook_metrics"
schemas = [
    "command-executed",
    "current-changed",
    "notebook-kernel-executed",
    "runtime-error"
]

# Fallback when using the package in dev mode without installing in editable
# mode with pip. It is highly recommended to install the package from a stable
# release or in editable mode:
# https://pip.pypa.io/en/stable/topics/local-project-installs/#editable-installs
try:
    from ._version import __version__
except ImportError:
    warnings.warn(f"Importing '{py_package}' outside a proper installation.")
    __version__ = "dev"

def _jupyter_labextension_paths():
    return [{ "src": "labextension", "dest": js_package }]

def _jupyter_server_extension_points():
    return [{ "module": py_package }]

def _load_jupyter_server_extension(app):
    app.log.info(f"{py_package} {__version__} registering event schemas")
    for schema in schemas:
        schema_path = Path(__file__).parent / "emissions" / f"{schema}.yml"
        app.event_logger.register_event_schema(schema_path)
    override_path = environ.get(f"{py_package.upper()}_OVERRIDE")
    if override_path:
        try:
            with Path(override_path).open(encoding="utf-8") as override_file:
                override = yaml.loads(override_file)
            if override is None:
                override = {}
            if not isinstance(override, dict):
                raise ValueError("Expected a mapping of dispatcher settings")
            page_config = app.web_app.settings.setdefault("page_config_data", {})
            page_config[py_package] = json.dumps(override)
        except Exception:
            app.log.warning(f"{py_package} failed to load: {override_path}")
