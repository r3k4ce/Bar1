from fastapi.testclient import TestClient

from bar1_backend import project_name
from bar1_backend.catalog import DEFAULT_JEV_MODEL, DEFAULT_MODEL
from bar1_backend.main import app, health


def test_health() -> None:
    assert project_name() == "bar1"
    assert app.title == "Bar1"
    assert health() == {"status": "ok", "project": "bar1"}


def test_config_endpoint(monkeypatch) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("OPENROUTER_DEFAULT_MODEL", raising=False)
    client = TestClient(app)
    res = client.get("/api/config")
    assert res.status_code == 200
    data = res.json()
    assert len(data["instruments"]) == 14
    assert len(data["models"]) == 1
    assert DEFAULT_MODEL == "minimax/minimax-m3.1-flash"
    assert data["models"][0]["id"] == "minimax/minimax-m3.1-flash"
    assert data["default_model"] == DEFAULT_MODEL
    assert data["jev_model"] == DEFAULT_JEV_MODEL
    assert data["jev_enabled"] is True
    assert len(data["key_roots"]) == 12
    assert len(data["key_modes"]) == 8
    assert "dorian" in data["key_modes"]
    assert len(data["genres"]) == 13
    for genre in data["genres"]:
        assert isinstance(genre["default_bpm"], int)
        lo, hi = genre["bpm_range"]
        assert lo <= genre["default_bpm"] <= hi
    assert any(
        genre["id"] == "classic_trance"
        and genre["label"] == "Classic Trance (Dutch)"
        and genre["default_bpm"] == 138
        for genre in data["genres"]
    )
    assert len(data["references"]) >= 52
    assert data["api_key_configured"] is False


def test_config_endpoint_detects_key(monkeypatch) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-test")
    monkeypatch.setenv("OPENROUTER_JEV_ENABLED", "false")
    client = TestClient(app)
    res = client.get("/api/config")
    assert res.status_code == 200
    data = res.json()
    assert data["api_key_configured"] is True
    assert data["jev_enabled"] is False
    assert "sk-or-test" not in res.text
