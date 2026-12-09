import json

import pytest


def complete(client, auth, text, model="mock-1", rid="req-12345", extra=None):
    msgs = [{"role": "system", "content": "s"}, {"role": "user", "content": text}] + (extra or [])
    return client.post("/v1/complete", json={"requestId": rid, "messages": msgs, "model": model}, headers=auth)


def test_requires_service_token(client):
    assert client.post("/v1/complete", json={}).status_code == 401


def test_first_step_is_a_search_tool_call(client, auth):
    r = complete(client, auth, "refund policy?")
    assert r.status_code == 200
    out = json.loads(r.json()["text"])
    assert out["action"] == "tool" and out["tool"] == "search_knowledge"
    assert r.json()["promptTokens"] > 0 and r.json()["fellBack"] is False


def test_final_answer_uses_tool_data(client, auth):
    tool = {"role": "tool", "content": '<data>{"passages":[{"source":"Refund policy","text":"30 days"}]}</data>'}
    r = complete(client, auth, "refund?", rid="req-final-1", extra=[tool])
    assert json.loads(r.json()["text"])["action"] == "final"


def test_fallback_when_primary_is_down(client, auth):
    r = complete(client, auth, "hi", model="fail-primary", rid="req-fb-1")
    assert r.status_code == 200 and r.json()["fellBack"] is True


def test_all_providers_down_is_503(client, auth):
    assert complete(client, auth, "hi", model="fail-all", rid="req-down-1").status_code == 503


def test_same_request_id_is_not_run_twice(client, auth):
    a = complete(client, auth, "one", rid="req-idem-1").json()
    b = complete(client, auth, "totally different", rid="req-idem-1").json()
    assert a == b


def test_stream_emits_tokens_then_done(client, auth):
    r = client.post("/v1/complete/stream", json={"requestId": "req-stream-1", "messages": [{"role": "user", "content": "hello"}]}, headers=auth)
    assert "event: token" in r.text and "event: done" in r.text


@pytest.mark.parametrize("mime,content,code", [("application/pdf", "x", "UNSUPPORTED_TYPE"), ("text/plain", "a\x00b", "BINARY_CONTENT"), ("text/plain", "   ", "EMPTY"), ("application/json", "{bad", "INVALID_JSON")])
def test_ingest_rejects_bad_files(client, auth, mime, content, code):
    r = client.post("/v1/ingest", json={"name": "f", "mimeType": mime, "content": content}, headers=auth)
    assert r.status_code == 422 and r.json()["error"]["code"] == code


def test_ingest_is_deterministic_and_chunks(client, auth):
    body = {"name": "policy", "mimeType": "text/plain", "content": "\n".join(f"Line {i} about refunds and returns." * 5 for i in range(30))}
    a = client.post("/v1/ingest", json=body, headers=auth).json()
    b = client.post("/v1/ingest", json=body, headers=auth).json()
    assert a == b and len(a["chunks"]) > 1 and len(a["chunks"][0]["embedding"]) == 256


def test_csv_is_extracted_as_rows(client, auth):
    r = client.post("/v1/ingest", json={"name": "t", "mimeType": "text/csv", "content": "plan,price\npro,49\n"}, headers=auth).json()
    assert "plan: pro" in r["chunks"][0]["text"]
