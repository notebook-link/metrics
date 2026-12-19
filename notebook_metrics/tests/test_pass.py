import asyncio
import json
from datetime import datetime, timezone
from unittest.mock import Mock

import pytest
from jsonschema import Draft7Validator, ValidationError

from notebook_metrics import _load_jupyter_server_extension, schemas


COMMAND_EXECUTED = "https://schema.notebook.link/metrics/command-executed/v1"
NOTEBOOK_KERNEL_EXECUTED = "https://schema.notebook.link/metrics/notebook-kernel-executed/v1"


async def test_registers_metric_schemas(jp_serverapp):
    expected = {
        f"https://schema.notebook.link/metrics/{schema}/v1"
        for schema in schemas
    }

    assert expected.issubset(set(jp_serverapp.event_logger.schemas.schema_ids))


@pytest.mark.parametrize("name", schemas)
def test_requires_both_privacy_labels(jp_serverapp, name):
    schema = jp_serverapp.event_logger.schemas.get(
        f"https://schema.notebook.link/metrics/{name}/v1"
    )
    level = Draft7Validator(schema.properties["level"])
    level.validate({"anonymous": False, "sensitivity": "high"})
    with pytest.raises(ValidationError, match="anonymous"):
        level.validate({"sensitivity": "high"})
    with pytest.raises(ValidationError, match="sensitivity"):
        level.validate({"anonymous": False})


@pytest.mark.parametrize(
    "settings, contents, expected",
    [
        ({}, "disabled: true\n", {"disabled": True}),
        ({}, "", {}),
        ({"page_config_data": {"other": "keep"}}, "# No overrides\n", {}),
    ],
)
def test_loads_dispatcher_override(tmp_path, monkeypatch, settings, contents, expected):
    path = tmp_path / "override.yml"
    path.write_text(contents, encoding="utf-8")
    monkeypatch.setenv("NOTEBOOK_METRICS_OVERRIDE", str(path))
    app = Mock()
    app.web_app.settings = settings
    original = dict(settings.get("page_config_data", {}))

    _load_jupyter_server_extension(app)

    assert settings["page_config_data"] == {
        **original,
        "notebook_metrics": json.dumps(expected),
    }
    app.log.warning.assert_not_called()


@pytest.mark.parametrize(
    "contents",
    [None, "disabled: [", "- invalid", "unrelated: private", "disabled: 2026-01-01"],
)
def test_invalid_override_disables_metrics(tmp_path, monkeypatch, contents):
    path = tmp_path / "override.yml"
    if contents is not None:
        path.write_text(contents, encoding="utf-8")
    monkeypatch.setenv("NOTEBOOK_METRICS_OVERRIDE", str(path))
    app = Mock()
    app.web_app.settings = {}

    _load_jupyter_server_extension(app)

    config = app.web_app.settings["page_config_data"]
    assert json.loads(config["notebook_metrics"]) == {"disabled": True}
    app.log.warning.assert_called_once()
    assert "private" not in str(app.log.warning.call_args)


@pytest.mark.parametrize(
    "outcome", [{"success": False}, {"success": True, "output_type": "error"}]
)
def test_rejects_inconsistent_execution_outcomes(jp_serverapp, outcome):
    schema = jp_serverapp.event_logger.schemas.get(NOTEBOOK_KERNEL_EXECUTED)
    with pytest.raises(ValidationError):
        schema.validate(
            {
                "level": {"anonymous": False, "sensitivity": "high"},
                "metrics": {
                    **outcome,
                    "cell": {"id": "32", "metadata": {}},
                    "notebook": {
                        "id": "345",
                        "filename": "a.ipynb",
                        "filepath": "a.ipynb",
                        "metadata": {},
                    },
                },
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )


async def test_backend_listeners_can_collect_metrics(jp_serverapp):
    captured = asyncio.get_running_loop().create_future()

    async def listener(logger, schema_id, data):
        captured.set_result((schema_id, data))

    payload = {
        "level": {"anonymous": False, "sensitivity": "high"},
        "metrics": {"command": "metrics:test", "label": "Metrics Test"},
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }

    jp_serverapp.event_logger.add_listener(
        listener=listener,
        schema_id=COMMAND_EXECUTED,
    )

    capsule = jp_serverapp.event_logger.emit(
        schema_id=COMMAND_EXECUTED,
        data=payload,
    )

    assert capsule is not None
    schema_id, data = await asyncio.wait_for(captured, timeout=1)
    assert schema_id == COMMAND_EXECUTED
    assert data["metrics"]["command"] == "metrics:test"
