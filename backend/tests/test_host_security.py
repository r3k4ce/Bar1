"""Regression tests for trusted Host allowlist and DNS rebinding protection."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from bar1_backend.main import _allowed_origins_for_request, app


def _make_request(headers: list[tuple[bytes, bytes]], scheme: str = "http") -> Request:
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": scheme,
        "path": "/api/chords/suggest",
        "raw_path": b"/api/chords/suggest",
        "query_string": b"",
        "headers": headers,
    }
    return Request(scope)


def test_dns_rebinding_rejected_on_post_and_get(api_client: TestClient) -> None:
    post_resp = api_client.post(
        "/api/chords/suggest",
        headers={
            "Host": "rebind.example:8000",
            "Origin": "http://rebind.example:8000",
            "Sec-Fetch-Site": "same-origin",
        },
        json={},
    )
    assert post_resp.status_code in {400, 403}

    get_resp = api_client.get(
        "/api/arrangements",
        headers={"Host": "rebind.example:8000"},
    )
    assert get_resp.status_code in {400, 403}

    head_resp = api_client.head(
        "/api/health",
        headers={"Host": "rebind.example:8000"},
    )
    assert head_resp.status_code in {400, 403}


def test_default_testserver_host_is_rejected() -> None:
    untrusted_client = TestClient(app)
    assert untrusted_client.get("/api/health").status_code == 400
    assert untrusted_client.post("/api/chords/suggest", json={}).status_code == 400


@pytest.mark.parametrize(
    "bad_host",
    [
        "",
        "   ",
        "rebind.example",
        "localhost.evil.example:8000",
        "localhost:abc",
        "localhost:99999",
        "localhost:0",
        "localhost:",
        "localhost/foo",
        "user@localhost:8000",
        "rebind.example@localhost:8000",
        "::1",
        "[localhost]:8000",
        "local host:8000",
    ],
)
def test_malformed_or_untrusted_host_rejected(api_client: TestClient, bad_host: str) -> None:
    get_resp = api_client.get("/api/arrangements", headers={"Host": bad_host})
    assert get_resp.status_code == 400

    post_resp = api_client.post(
        "/api/chords/suggest",
        headers={"Host": bad_host, "Sec-Fetch-Site": "same-origin"},
        json={},
    )
    assert post_resp.status_code == 400


@pytest.mark.parametrize(
    ("host_header", "origin_header"),
    [
        ("127.0.0.1:8000", "http://127.0.0.1:8000"),
        ("localhost:8000", "http://localhost:8000"),
        ("LOCALHOST:9001", "http://localhost:9001"),
        ("[::1]:8000", "http://[::1]:8000"),
        ("[::1]", "http://[::1]"),
        ("127.0.0.1", None),
        ("localhost:5173", "http://localhost:5173"),
    ],
)
def test_trusted_local_hosts_allowed(
    api_client: TestClient,
    host_header: str,
    origin_header: str | None,
) -> None:
    get_resp = api_client.get("/api/arrangements", headers={"Host": host_header})
    assert get_resp.status_code == 200

    post_headers: dict[str, str] = {"Host": host_header}
    if origin_header is not None:
        post_headers["Origin"] = origin_header
        post_headers["Sec-Fetch-Site"] = "same-origin"

    post_resp = api_client.post("/api/chords/suggest", headers=post_headers, json={})
    assert post_resp.status_code == 200


def test_custom_host_allowed_via_bar1_allowed_origins(
    monkeypatch: pytest.MonkeyPatch,
    api_client: TestClient,
) -> None:
    monkeypatch.setenv("BAR1_ALLOWED_ORIGINS", "https://bar1.local:8443")

    get_resp = api_client.get("/api/arrangements", headers={"Host": "bar1.local:8443"})
    assert get_resp.status_code == 200

    post_resp = api_client.post(
        "/api/chords/suggest",
        headers={
            "Host": "bar1.local:8443",
            "Origin": "https://bar1.local:8443",
            "Sec-Fetch-Site": "same-origin",
        },
        json={},
    )
    assert post_resp.status_code == 200

    other_resp = api_client.get("/api/arrangements", headers={"Host": "other.local:8443"})
    assert other_resp.status_code == 400


def test_custom_host_allowed_via_bar1_allowed_hosts(
    monkeypatch: pytest.MonkeyPatch,
    api_client: TestClient,
) -> None:
    monkeypatch.setenv("BAR1_ALLOWED_HOSTS", "bar1.local:8443, CUSTOM.LAN")

    assert (
        api_client.get("/api/arrangements", headers={"Host": "bar1.local:8443"}).status_code == 200
    )
    assert (
        api_client.get("/api/arrangements", headers={"Host": "custom.lan:9000"}).status_code == 200
    )

    post_resp = api_client.post(
        "/api/chords/suggest",
        headers={
            "Host": "bar1.local:8443",
            "Origin": "http://bar1.local:8443",
            "Sec-Fetch-Site": "same-origin",
        },
        json={},
    )
    assert post_resp.status_code == 200

    assert (
        api_client.get("/api/arrangements", headers={"Host": "rebind.example:8000"}).status_code
        == 400
    )


def test_allowed_origins_for_request_ignores_untrusted_and_duplicate_hosts() -> None:
    untrusted_req = _make_request([(b"host", b"rebind.example:8000")])
    assert "http://rebind.example:8000" not in _allowed_origins_for_request(untrusted_req)

    duplicate_req = _make_request([(b"host", b"localhost:9001"), (b"host", b"127.0.0.1:9002")])
    allowed_dup = _allowed_origins_for_request(duplicate_req)
    assert "http://localhost:9001" not in allowed_dup
    assert "http://127.0.0.1:9002" not in allowed_dup

    trusted_req = _make_request([(b"host", b"LOCALHOST:9000")])
    assert "http://localhost:9000" in _allowed_origins_for_request(trusted_req)

    ipv6_req = _make_request([(b"host", b"[::1]:9000")])
    assert "http://[::1]:9000" in _allowed_origins_for_request(ipv6_req)


def test_middleware_rejects_missing_and_duplicate_host_headers() -> None:
    import asyncio

    from starlette.responses import PlainTextResponse

    from bar1_backend.main import _enforce_origin_and_fetch_metadata

    async def _ok(_request: Request) -> PlainTextResponse:
        return PlainTextResponse("ok")

    missing_req = _make_request([])
    missing_resp = asyncio.run(_enforce_origin_and_fetch_metadata(missing_req, _ok))
    assert missing_resp.status_code == 400

    duplicate_req = _make_request([(b"host", b"localhost:8000"), (b"host", b"127.0.0.1:8000")])
    duplicate_resp = asyncio.run(_enforce_origin_and_fetch_metadata(duplicate_req, _ok))
    assert duplicate_resp.status_code == 400
