from __future__ import annotations

import base64
from unittest.mock import Mock

import pytest

from stepsales_agent import telemetry

ENV_KEYS = ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_BASE_URL")


def _clear_langfuse_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in ENV_KEYS:
        monkeypatch.delenv(key, raising=False)


@pytest.mark.parametrize("missing_key", ENV_KEYS)
def test_setup_langfuse_without_complete_configuration_returns_none(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    missing_key: str,
) -> None:
    values = {
        "LANGFUSE_PUBLIC_KEY": "pk-test",
        "LANGFUSE_SECRET_KEY": "sk-test",
        "LANGFUSE_BASE_URL": "https://langfuse.example",
    }
    _clear_langfuse_env(monkeypatch)
    for key, value in values.items():
        if key != missing_key:
            monkeypatch.setenv(key, value)
    set_provider = Mock()
    monkeypatch.setattr("livekit.agents.telemetry.set_tracer_provider", set_provider)
    caplog.set_level("WARNING", logger="stepsales.telemetry")

    assert telemetry.setup_langfuse({"langfuse.session.id": "call-TEST"}) is None
    set_provider.assert_not_called()
    assert "Langfuse nicht konfiguriert" in caplog.text


def test_setup_langfuse_configures_otlp_and_livekit_without_network(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk-test")
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-test")
    monkeypatch.setenv("LANGFUSE_BASE_URL", "https://langfuse.example/")
    exporter = Mock()
    exporter_class = Mock(return_value=exporter)
    processor = Mock()
    processor_class = Mock(return_value=processor)
    provider = Mock()
    provider_class = Mock(return_value=provider)
    set_provider = Mock()
    monkeypatch.setattr(telemetry, "TracerProvider", provider_class)
    monkeypatch.setattr(
        "opentelemetry.exporter.otlp.proto.http.trace_exporter.OTLPSpanExporter",
        exporter_class,
    )
    monkeypatch.setattr("opentelemetry.sdk.trace.export.BatchSpanProcessor", processor_class)
    monkeypatch.setattr("livekit.agents.telemetry.set_tracer_provider", set_provider)
    metadata = {"langfuse.session.id": "call-TEST", "stepsales.test": True}

    assert telemetry.setup_langfuse(metadata) is provider

    auth = base64.b64encode(b"pk-test:sk-test").decode()
    exporter_class.assert_called_once_with(
        endpoint="https://langfuse.example/api/public/otel/v1/traces",
        headers={
            "Authorization": f"Basic {auth}",
            "x-langfuse-ingestion-version": "4",
        },
    )
    processor_class.assert_called_once_with(exporter)
    provider.add_span_processor.assert_called_once_with(processor)
    set_provider.assert_called_once_with(provider, metadata=metadata, allow_pii=True)
