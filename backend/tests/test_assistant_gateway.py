import asyncio
import json
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import server


class GatewayResponse:
    status_code = 200

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def aread(self):
        return b""

    async def aiter_lines(self):
        yield 'data: {"choices":[{"delta":{"content":"Risposta"}}]}'
        yield "data: [DONE]"


class GatewayClient:
    def __init__(self, requests):
        self.requests = requests

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    def stream(self, method, url, *, headers, json):
        self.requests.append({
            "method": method,
            "url": url,
            "headers": headers,
            "body": json,
        })
        return GatewayResponse()


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, *_args):
        key, direction = _args
        self.rows.sort(key=lambda row: row.get(key), reverse=direction < 0)
        return self

    async def to_list(self, length):
        return self.rows[:length]


class Collection:
    def __init__(self):
        self.rows = []

    async def find_one(self, query, *_args):
        return next((
            row for row in self.rows
            if all(row.get(key) == value for key, value in query.items())
        ), None)

    def find(self, query, *_args):
        return Cursor([
            row for row in self.rows
            if all(row.get(key) == value for key, value in query.items())
        ])

    async def insert_one(self, row):
        self.rows.append(dict(row))

    async def update_one(self, query, update):
        row = await self.find_one(query)
        if row:
            row.update(update.get("$set", {}))
        return SimpleNamespace(matched_count=int(row is not None))

    async def delete_one(self, query):
        self.rows = [
            row for row in self.rows
            if not all(row.get(key) == value for key, value in query.items())
        ]

    async def delete_many(self, query):
        self.rows = [
            row for row in self.rows
            if not all(row.get(key) == value for key, value in query.items())
        ]


def configure_gateway(monkeypatch):
    monkeypatch.setenv("AI_GATEWAY_URL", "https://gateway.example/v1/chat/completions")
    monkeypatch.setenv("AI_GATEWAY_SECRET", "test-gateway-secret")


def test_assistant_api_rejects_company_admin_outside_ai_allowlist(monkeypatch):
    monkeypatch.setitem(
        server.app.dependency_overrides,
        server.get_current_user,
        lambda: {
            "id": "company-admin",
            "role": "admin",
            "company_id": "iqfoam-manufactoring",
            "_active_company_id": "iqfoam-manufactoring",
        },
    )

    response = TestClient(server.app).get("/api/assistant/sessions")

    assert response.status_code == 403
    assert response.json()["detail"] == "AI Chat is available only to the Global Owner and Junaid."


def test_assistant_profile_scope_rejects_mismatched_company_or_sku():
    user = {
        "id": "junaid",
        "is_global_worker": True,
        "worker_role": "Junaid",
        "company_id": "iqfoam-manufactoring",
        "_active_company_id": "iqfoam-manufactoring",
    }

    with pytest.raises(HTTPException) as company_error:
        server.require_assistant_profile_scope(user, "superiqfoam", "SFO")
    assert company_error.value.status_code == 403
    with pytest.raises(HTTPException) as sku_error:
        server.require_assistant_profile_scope(user, "iqfoam-manufactoring", "WHL")
    assert sku_error.value.status_code == 403


def test_assistant_sessions_endpoint_rejects_a_different_profile_scope(monkeypatch):
    monkeypatch.setitem(
        server.app.dependency_overrides,
        server.get_current_user,
        lambda: {
            "id": "junaid",
            "is_global_worker": True,
            "worker_role": "Junaid",
            "company_id": "iqfoam-manufactoring",
            "_active_company_id": "iqfoam-manufactoring",
        },
    )

    response = TestClient(server.app).get(
        "/api/assistant/sessions",
        params={"company_id": "superiqfoam", "profile_sku": "SFO"},
    )

    assert response.status_code == 403
    assert response.json()["detail"] == "AI Chat requests must match the active company profile."


@pytest.mark.parametrize("company_id", [profile["id"] for profile in server.COMPANY_PROFILES])
def test_assistant_access_allows_global_worker_in_each_profile(company_id):
    server.require_assistant_access({
        "id": "junaid",
        "role": "owner",
        "is_worker": True,
        "is_global_worker": True,
        "worker_role": "Junaid",
        "_active_company_id": company_id,
    })


def test_assistant_access_rejects_company_admin():
    with pytest.raises(HTTPException) as error:
        server.require_assistant_access({
            "id": "company-admin",
            "role": "admin",
            "_active_company_id": "iqfoam-manufactoring",
        })

    assert error.value.status_code == 403
    assert error.value.detail == "AI Chat is available only to the Global Owner and Junaid."


def test_assistant_access_rejects_non_junaid_global_worker():
    with pytest.raises(HTTPException) as error:
        server.require_assistant_access({
            "id": "other-global-worker",
            "is_global_worker": True,
            "worker_role": "Other Worker",
            "_active_company_id": "superiqfoam",
        })

    assert error.value.status_code == 403


@pytest.mark.parametrize("company_id", [profile["id"] for profile in server.COMPANY_PROFILES])
def test_assistant_orders_allow_global_worker_in_each_profile(company_id):
    server.require_assistant_order_access({
        "id": "junaid",
        "role": "owner",
        "is_global_worker": True,
        "worker_role": "Junaid",
        "_active_company_id": company_id,
    })


@pytest.mark.parametrize(
    ("url", "secret"),
    [
        ("", "configured-secret"),
        ("https://gateway.example/v1/chat/completions", ""),
        ("placeholder", "configured-secret"),
        ("https://gateway.example/v1/chat/completions", "placeholder"),
    ],
)
def test_gateway_rejects_missing_or_placeholder_configuration(monkeypatch, url, secret):
    monkeypatch.setenv("AI_GATEWAY_URL", url)
    monkeypatch.setenv("AI_GATEWAY_SECRET", secret)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)

    async def request():
        return await server.assistant_chat(server.AssistantIn(message="Ciao"), {"id": "owner-1"})

    with pytest.raises(HTTPException) as error:
        asyncio.run(request())

    assert error.value.status_code == 503
    assert "AI_GATEWAY_URL" in error.value.detail
    assert "AI_GATEWAY_SECRET" in error.value.detail
    assert "placeholder" not in error.value.detail


def test_gateway_stream_sends_plain_chat_without_tools(monkeypatch):
    configure_gateway(monkeypatch)
    requests = []
    monkeypatch.setattr(
        server.httpx,
        "AsyncClient",
        lambda **_kwargs: GatewayClient(requests),
    )

    async def stream():
        return [
            event async for event in server._assistant_gateway_chat_stream([
                {"role": "system", "content": "System rules"},
                {"role": "user", "content": "Ciao"},
            ])
        ]

    events = asyncio.run(stream())

    assert events == [{"type": "delta", "content": "Risposta"}]
    request = requests[0]
    assert request["method"] == "POST"
    assert request["url"] == "https://gateway.example/v1/chat/completions"
    assert request["headers"]["Authorization"] == "Bearer test-gateway-secret"
    assert request["body"]["messages"] == [
        {"role": "system", "content": "System rules"},
        {"role": "user", "content": "Ciao"},
    ]
    assert request["body"]["stream"] is True
    assert "tools" not in request["body"]
    assert "tool_choice" not in request["body"]


def test_assistant_stock_zero_requires_confirmation_and_can_be_cancelled(monkeypatch):
    operations = Collection()
    sessions = Collection()
    sessions.rows.append({"id": "chat-1", "user_id": "owner-1"})

    class FakeDB:
        assistant_stock_zero_operations = operations
        assistant_sessions = sessions

        def __getitem__(self, name):
            return getattr(self, name)

    monkeypatch.setattr(server, "require_stock_rebuild_admin", lambda _user: None)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "_assistant_stock_zero_state", lambda: asyncio.sleep(0, result={
        "stocks": [
            {"id": "stock-1", "product": "Simple", "size": "910x100", "current": 12},
            {"id": "stock-2", "product": "Ribbon", "size": "910x100", "current": 0},
        ],
        "fingerprint": "stock-fingerprint",
    }))
    monkeypatch.setattr(server, "_persist_assistant_chat_turn", lambda session_id, *_args: asyncio.sleep(0, result=session_id or "chat-1"))
    monkeypatch.setattr(server, "db", FakeDB())

    async def run():
        preview = await server.assistant_chat(
            server.AssistantIn(message="azzera lo stock"),
            {"id": "owner-1", "company_id": server.DEFAULT_COMPANY_ID, "role": "admin"},
        )
        cancel = await server.assistant_chat(
            server.AssistantIn(
                message="annulla azzeramento stock",
                session_id=preview["session_id"],
            ),
            {"id": "owner-1", "company_id": server.DEFAULT_COMPANY_ID, "role": "admin"},
        )
        return preview, cancel

    preview, cancel = asyncio.run(run())

    assert preview["session_id"] == "chat-1"
    assert "Ho trovato 2 prodotti" in preview["answer"]
    assert "1. Azzerare solo le giacenze negative" in preview["answer"]
    assert "2. Azzerare le quantità di tutti i prodotti" in preview["answer"]
    assert cancel["answer"] == "Anteprima annullata. Le giacenze non sono state modificate."
    assert operations.rows[0]["status"] == "cancelled"
    assert operations.rows[0]["stock_ids"] == ["stock-1", "stock-2"]
    assert operations.rows[0]["awaiting_option"] is True
    assert server.parse_assistant_stock_zero_intent("non azzerare tutto lo stock") is False
    assert server.parse_assistant_stock_zero_intent("azzerare tutto lo stock")
    assert server.parse_assistant_stock_zero_intent("azzera lo stock")
    assert server.parse_assistant_stock_zero_intent("azzera solo le giacenze")
    assert server.parse_assistant_stock_zero_intent("zero all stock")
    assert server.parse_assistant_stock_zero_intent("metti tutti i prodotti current stock a 0")
    assert server.parse_assistant_stock_zero_intent("azzera Simple 910x100 stock") is False
    assert server.parse_assistant_stock_zero_option("1") == "negative"
    assert server.parse_assistant_stock_zero_option("opzione 2") == "all"


@pytest.mark.parametrize(
    ("selection", "expected_movements", "expected_answer"),
    [
        (
            "1",
            [("stock-2", "adjustment_in", 4.0, 1)],
            "Completato: ho azzerato le giacenze negative di 1 prodotti.",
        ),
        (
            "2",
            [
                ("stock-1", "adjustment_out", 12.0, -1),
                ("stock-2", "adjustment_in", 4.0, 1),
            ],
            "Completato: ho azzerato le quantità di 2 prodotti",
        ),
    ],
)
def test_assistant_stock_zero_option_posts_scoped_adjustments(
    monkeypatch, selection, expected_movements, expected_answer,
):
    operation = {
        "id": "zero-op-1",
        "user_id": "owner-1",
        "session_id": "chat-1",
        "status": "preview",
        "awaiting_option": True,
        "fingerprint": "stock-fingerprint",
        "stock_ids": ["stock-1", "stock-2", "stock-3"],
        "expires_at": "2099-01-01T00:00:00+00:00",
    }

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        def start_transaction(self):
            return self

    class AsyncCollection(Collection):
        async def find_one(self, query, *_args, **_kwargs):
            return await super().find_one(query)

        async def update_one(self, query, update, **_kwargs):
            return await super().update_one(query, update)

        async def insert_one(self, row, **_kwargs):
            await super().insert_one(row)

    class FakeDB:
        assistant_sessions = Collection()
        assistant_stock_zero_operations = AsyncCollection()
        audit_log = AsyncCollection()

        def __getitem__(self, name):
            return getattr(self, name)

    fake_db = FakeDB()
    fake_db.assistant_sessions.rows.append({"id": "chat-1", "user_id": "owner-1"})
    fake_db.assistant_stock_zero_operations.rows.append(operation)
    monkeypatch.setattr(server, "db", fake_db)
    monkeypatch.setattr(server, "require_stock_rebuild_admin", lambda _user: None)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "_require_stock_rebuild_transactions", lambda: asyncio.sleep(0))
    locked_stock_ids = []

    def stock_lock(stock_ids):
        locked_stock_ids.extend(stock_ids)
        return Session()

    monkeypatch.setattr(server, "StockLock", stock_lock)
    monkeypatch.setattr(server, "client", SimpleNamespace(start_session=lambda: asyncio.sleep(0, result=Session())))
    monkeypatch.setattr(server, "_assistant_stock_zero_state", lambda **_kwargs: asyncio.sleep(0, result={
        "stocks": [
            {"id": "stock-1", "product": "Simple", "size": "910x100", "current": 12},
            {"id": "stock-2", "product": "Other", "size": "A", "current": -4},
            {"id": "stock-3", "product": "Other", "size": "B", "current": 0},
        ],
        "fingerprint": "stock-fingerprint",
    }))
    monkeypatch.setattr(server, "_persist_assistant_chat_turn", lambda session_id, *_args: asyncio.sleep(0, result=session_id))
    posted = []

    async def post_movement(stock, movement_type, quantity, user, **kwargs):
        posted.append((stock["id"], movement_type, quantity, kwargs["direction"], kwargs["reason"]))
        return {"id": f"movement-{stock['id']}"}

    monkeypatch.setattr(server, "post_movement", post_movement)

    async def confirm():
        not_confirmed = await server.assistant_chat(
            server.AssistantIn(message="non ho scelto", session_id="chat-1"),
            {"id": "owner-1", "company_id": server.DEFAULT_COMPANY_ID, "role": "admin"},
        )
        posts_before_confirmation = len(posted)
        confirmed = await server.assistant_chat(
            server.AssistantIn(
                message=selection,
                session_id="chat-1",
            ),
            {"id": "owner-1", "company_id": server.DEFAULT_COMPANY_ID, "role": "admin"},
        )
        return not_confirmed, posts_before_confirmation, confirmed

    not_confirmed, posts_before_confirmation, result = asyncio.run(confirm())

    assert "Scegli l'operazione rispondendo 1 o 2" in not_confirmed["answer"]
    assert posts_before_confirmation == 0
    assert result["answer"].startswith(expected_answer)
    assert locked_stock_ids == ["stock-1", "stock-2", "stock-3"]
    assert [
        movement[:4] for movement in posted
    ] == expected_movements
    assert fake_db.assistant_stock_zero_operations.rows[0]["status"] == "completed"
    assert fake_db.assistant_stock_zero_operations.rows[0]["selected_option"] == (
        "negative" if selection == "1" else "all"
    )
    assert fake_db.assistant_stock_zero_operations.rows[0]["movement_ids"] == [
        f"movement-{movement[0]}" for movement in expected_movements
    ]


def test_stock_rebuild_parser_reads_card_rows_and_date():
    parsed = server._assistant_stock_rebuild_parse_counts(
        "CONTO FISICO 2026-12-29\nSIMPLE 760 X 50 = 12\nBLACK 910x100 = 3",
    )

    assert parsed["date"] == "2026-12-29"
    assert parsed["errors"] == []
    assert parsed["counts"] == {
        server.daily_stock_identity_key("Simple", "760x50"): 12,
        server.daily_stock_identity_key("Ribbon Black", "910x100"): 3,
    }


def test_stock_rebuild_preview_adds_production_and_subtracts_recorded_outflows(monkeypatch):
    first_identity = server.daily_stock_identity_key("Simple", "760x50")
    physical_counts = {
        server.daily_stock_identity_key(product, size): 0
        for product, size in server._assistant_stock_rebuild_expected_rows()
    }
    physical_counts[first_identity] = 5
    rebuild_session = {
        "id": "rebuild-1",
        "session_id": "chat-1",
        "baseline_date": "2026-12-28",
        "physical_counts": physical_counts,
        "production_days": [{
            "date": "2026-12-30",
            "counts": {first_identity: 4},
        }],
    }
    inserted = {}
    state = {
        "stocks_by_identity": {
            first_identity: [{"id": "stock-1", "current": 50}],
        },
        "stock_ids": ["stock-1"],
        "fingerprint": "stable-stock",
        "movements": [
            {
                "id": "invoice-out",
                "stock_id": "stock-1",
                "type": "invoice",
                "date": "2026-12-29",
                "quantity": 2,
                "direction": -1,
            },
            {
                "id": "dispatch-out",
                "stock_id": "stock-1",
                "type": "dispatch",
                "date": "2026-12-30",
                "quantity": 1,
                "direction": -1,
            },
            {
                "id": "before-count",
                "stock_id": "stock-1",
                "type": "invoice",
                "date": "2026-12-28",
                "quantity": 8,
                "direction": -1,
            },
        ],
    }
    monkeypatch.setattr(
        server,
        "_assistant_stock_rebuild_inventory_state",
        lambda: asyncio.sleep(0, result=state),
    )

    async def insert_preview(_collection, document):
        inserted.update({"id": "preview-1", **document})
        return inserted

    monkeypatch.setattr(server, "insert", insert_preview)
    preview = asyncio.run(server._assistant_stock_rebuild_create_preview(
        rebuild_session,
        {"id": "owner-1"},
    ))

    first_row = next(
        row for row in preview["rows"]
        if row["product"] == "Simple" and row["size"] == "760x50"
    )
    assert first_row["physical_quantity"] == 5
    assert first_row["production_quantity"] == 4
    assert first_row["outflow_quantity"] == 3
    assert first_row["target_quantity"] == 6
    assert preview["end_date"] == "2026-12-30"
    assert not preview["blockers"]


def test_submit_stock_rebuild_replaces_quantities_with_preview_targets(monkeypatch):
    expected_rows = server._assistant_stock_rebuild_expected_rows()
    first_product, first_size = expected_rows[0]
    first_identity = server.daily_stock_identity_key(first_product, first_size)
    target_rows = [{
        "product": product,
        "size": size,
        "target_quantity": 5 if (product, size) == (first_product, first_size) else 0,
    } for product, size in expected_rows]
    preview = {
        "id": "preview-1",
        "user_id": "owner-1",
        "rebuild_session_id": "rebuild-1",
        "status": "preview",
        "baseline_date": "2026-12-28",
        "end_date": "2026-12-30",
        "fingerprint": "stable-stock",
        "stock_ids": ["stock-1"],
        "rows": target_rows,
        "blockers": [],
    }

    class AsyncCollection(Collection):
        async def find_one(self, query, *_args, **_kwargs):
            return await super().find_one(query)

        async def update_one(self, query, update, **_kwargs):
            return await super().update_one(query, update)

        async def insert_one(self, row, **_kwargs):
            await super().insert_one(row)

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        def start_transaction(self):
            return self

    class FakeDB:
        assistant_stock_rebuild_previews = AsyncCollection()
        assistant_stock_rebuild_sessions = AsyncCollection()
        audit_log = AsyncCollection()

        def __getitem__(self, name):
            return getattr(self, name)

    fake_db = FakeDB()
    fake_db.assistant_stock_rebuild_previews.rows.append(preview)
    fake_db.assistant_stock_rebuild_sessions.rows.append({
        "id": "rebuild-1",
        "user_id": "owner-1",
        "session_id": "chat-1",
        "status": "preview",
    })
    current_quantity = {"value": 2}
    inventory_call_count = {"value": 0}

    async def inventory_state(**_kwargs):
        inventory_call_count["value"] += 1
        quantity = 5 if inventory_call_count["value"] >= 3 else current_quantity["value"]
        return {
            "stocks_by_identity": {
                first_identity: [{
                    "id": "stock-1",
                    "product": first_product,
                    "size": first_size,
                    "current": quantity,
                }],
            },
            "stock_ids": ["stock-1"],
            "fingerprint": "stable-stock",
            "movements": [],
        }

    async def post_movement(_stock, movement_type, quantity, _user, **kwargs):
        assert movement_type == "adjustment_in"
        assert quantity == 3
        assert kwargs["direction"] == 1
        current_quantity["value"] += quantity
        return {"id": "adjustment-1"}

    monkeypatch.setattr(server, "db", fake_db)
    monkeypatch.setattr(server, "require_stock_rebuild_admin", lambda _user: None)
    monkeypatch.setattr(server, "_require_stock_rebuild_transactions", lambda: asyncio.sleep(0))
    monkeypatch.setattr(server, "_assistant_stock_rebuild_inventory_state", inventory_state)
    monkeypatch.setattr(server, "StockLock", lambda _ids: Session())
    monkeypatch.setattr(server, "client", SimpleNamespace(start_session=lambda: asyncio.sleep(0, result=Session())))
    monkeypatch.setattr(server, "post_movement", post_movement)

    result = asyncio.run(server.assistant_stock_rebuild_submit(
        server.AssistantStockRebuildSubmitIn(preview_id="preview-1"),
        {"id": "owner-1", "company_id": server.DEFAULT_COMPANY_ID, "role": "admin"},
    ))

    assert result["status"] == "submitted"
    assert result["movement_count"] == 1
    assert fake_db.assistant_stock_rebuild_previews.rows[0]["status"] == "submitted"
    assert fake_db.assistant_stock_rebuild_previews.rows[0]["movement_ids"] == ["adjustment-1"]
    assert fake_db.assistant_stock_rebuild_sessions.rows[0]["status"] == "submitted"


def test_chat_saves_responses_and_sends_only_conversation_history(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(
        server,
        "_assistant_stock_zero_pending",
        lambda *_args: asyncio.sleep(0, result=None),
    )
    sessions = Collection()
    messages = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
    ))
    captured = []

    async def stream(request_messages):
        captured.append(request_messages)
        yield {"type": "delta", "content": "Ciao! "}
        yield {"type": "delta", "content": "Come posso aiutarti?"}

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        first = await server.assistant_chat(server.AssistantIn(message="  Ciao  "), {"id": "owner-1"})
        second = await server.assistant_chat(
            server.AssistantIn(message="Aiutami", session_id=first["session_id"]),
            {"id": "owner-1"},
        )
        return first, second

    first, second = asyncio.run(request())

    assert first["answer"] == "Ciao! Come posso aiutarti?"
    assert second == {"session_id": first["session_id"], "answer": "Ciao! Come posso aiutarti?"}
    assert len(sessions.rows) == 1
    assert [message["role"] for message in messages.rows] == ["user", "assistant", "user", "assistant"]
    assert messages.rows[0]["content"] == "Ciao"
    assert captured[1][-3:] == [
        {"role": "user", "content": "Ciao"},
        {"role": "assistant", "content": "Ciao! Come posso aiutarti?"},
        {"role": "user", "content": "Aiutami"},
    ]
    assert all("tools" not in str(request_messages) for request_messages in captured)
    assert "Do not invent company figures" in captured[0][0]["content"]


def test_chat_streams_deltas_and_persists_the_completed_turn(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    sessions = Collection()
    messages = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
    ))

    async def stream(_request_messages):
        yield {"type": "delta", "content": "Ciao "}
        yield {"type": "delta", "content": "mondo!"}

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)
    response = asyncio.run(server.assistant_chat(
        server.AssistantIn(message="Ciao", stream=True),
        {"id": "owner-1"},
    ))

    async def consume():
        chunks = []
        async for chunk in response.body_iterator:
            chunks.append(chunk.decode() if isinstance(chunk, bytes) else chunk)
        return "".join(chunks)

    events = [
        json.loads(line.removeprefix("data: "))
        for line in asyncio.run(consume()).splitlines()
        if line.startswith("data: ")
    ]

    assert events[0] == {"type": "delta", "content": "Ciao "}
    assert events[1] == {"type": "delta", "content": "mondo!"}
    assert events[2]["type"] == "done"
    assert len(sessions.rows) == 1
    assert [message["content"] for message in messages.rows] == ["Ciao", "Ciao mondo!"]


def test_chat_does_not_run_price_simulation_or_read_erp(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    sessions = Collection()
    messages = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
    ))
    erp_reads = []

    async def listall(*_args, **_kwargs):
        erp_reads.append(True)
        raise AssertionError("price simulation must not access ERP data")

    async def stream(_request_messages):
        yield {"type": "delta", "content": "I cannot access live ERP prices."}

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_chat(
            server.AssistantIn(message="Simulate an increase for Simple 910x100 by 3 ZAR.", stream=False),
            {"id": "owner-1", "role": "owner", "_active_company_id": "superiqfoam"},
        )

    response = asyncio.run(request())

    assert response["answer"] == "I cannot access live ERP prices."
    assert erp_reads == []
    assert len(sessions.rows) == 1


def test_pdf_draft_endpoint_is_not_registered():
    response = TestClient(server.app).post("/api/assistant/pdf-draft", json={})

    assert response.status_code == 404


def test_assistant_order_category_corrects_only_unambiguous_typo():
    assert server._assistant_order_resolve_category("Simpple", ["Simple"]) == "Simple"
    assert server._assistant_order_resolve_category(
        "Foam Bloe",
        ["Foam Blue", "Foam Bluo"],
    ) == "Foam Bloe"


def test_assistant_order_customer_resolution_handles_typo_without_guessing():
    assert server._assistant_order_resolve_customer(
        "Mario Rosii",
        [{"id": "customer-1", "name": "Mario Rossi"}],
    ) == {"id": "customer-1", "name": "Mario Rossi"}
    assert server._assistant_order_resolve_customer(
        "Mario",
        [
            {"id": "customer-1", "name": "Mario Rossi"},
            {"id": "customer-2", "name": "Mario Bianchi"},
        ],
    ) is None


def test_chat_rejects_empty_messages_and_unknown_sessions(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    sessions = Collection()
    messages = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
    ))

    async def empty_request():
        return await server.assistant_chat(server.AssistantIn(message="   "), {"id": "owner-1"})

    with pytest.raises(HTTPException) as empty_error:
        asyncio.run(empty_request())
    assert empty_error.value.status_code == 400

    async def unknown_session_request():
        return await server.assistant_chat(
            server.AssistantIn(message="Ciao", session_id="missing"),
            {"id": "owner-1"},
        )

    with pytest.raises(HTTPException) as session_error:
        asyncio.run(unknown_session_request())
    assert session_error.value.status_code == 404


def test_gateway_error_response_does_not_expose_secret(monkeypatch):
    configure_gateway(monkeypatch)

    class FailedResponse(GatewayResponse):
        status_code = 401

    class FailedClient(GatewayClient):
        def stream(self, method, url, *, headers, json):
            return FailedResponse()

    monkeypatch.setattr(
        server.httpx,
        "AsyncClient",
        lambda **_kwargs: FailedClient([]),
    )

    async def stream():
        return [
            event async for event in server._assistant_gateway_chat_stream([
                {"role": "user", "content": "Ciao"},
            ])
        ]

    with pytest.raises(server.AssistantGatewayError) as error:
        asyncio.run(stream())
    assert "test-gateway-secret" not in str(error.value)


def test_order_draft_previews_order_without_creating_it(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    sessions = Collection()
    messages = Collection()
    orders = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
        orders=orders,
    ))

    async def catalog():
        return (
            [{"id": "customer-1", "name": "Mario Rossi", "city": "Milano"}],
            ["Simple"],
        )

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)

    async def stream(request_messages):
        payload = json.loads(request_messages[1]["content"])
        assert payload["customer_options"] == ["Mario Rossi"]
        assert payload["product_options"] == ["Simple"]
        yield {
            "type": "delta",
            "content": '{"customer_name":"Mario Rossi","items":[{"category":"Simple","size":"910x100","qty":3}]}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_order_draft(
            server.AssistantOrderDraftIn(message="Mario Rossi, 3 Simple 910x100"),
            {"id": "owner-1"},
        )

    result = asyncio.run(request())

    assert result["draft"] == {
        "customer_id": "customer-1",
        "customer_name": "Mario Rossi",
        "destination": "Milano",
        "items": [{
            "category": "Simple",
            "size": "910x100",
            "qty": 3.0,
            "product_valid": True,
        }],
    }
    assert result["missing_fields"] == []
    assert result["session_id"] is None
    assert orders.rows == []
    assert sessions.rows == []
    assert messages.rows == []


def test_order_draft_edits_requested_item_and_preserves_other_rows(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=Collection(),
        assistant_messages=Collection(),
    ))

    async def catalog():
        return (
            [{"id": "customer-1", "name": "Mario Rossi", "city": "Milano"}],
            ["Simple", "Ribbon Pink"],
        )

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)

    async def stream(request_messages):
        payload = json.loads(request_messages[1]["content"])
        assert payload["current_draft"]["items"] == [
            {"category": "Simple", "size": "910x100", "qty": 3.0},
            {"category": "Ribbon Pink", "size": "1000x100", "qty": 5.0},
        ]
        assert "complete final items list" in request_messages[0]["content"]
        yield {
            "type": "delta",
            "content": json.dumps({
                "customer_name": "Mario Rossi",
                "destination": "Milano",
                "items": [
                    {"category": "Simple", "size": "910x100", "qty": 3},
                    {"category": "Ribbon Pink", "size": "1000x100", "qty": 8},
                ],
            }),
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_order_draft(
            server.AssistantOrderDraftIn(
                message="Cambia la quantità della riga 2 a 8",
                current_draft={
                    "customer_id": "customer-1",
                    "customer_name": "Mario Rossi",
                    "destination": "Milano",
                    "items": [
                        {"category": "Simple", "size": "910x100", "qty": 3, "product_valid": True},
                        {"category": "Ribbon Pink", "size": "1000x100", "qty": 5, "product_valid": True},
                    ],
                },
            ),
            {"id": "owner-1"},
        )

    result = asyncio.run(request())

    assert result["draft"]["items"] == [
        {"category": "Simple", "size": "910x100", "qty": 3.0, "product_valid": True},
        {"category": "Ribbon Pink", "size": "1000x100", "qty": 8.0, "product_valid": True},
    ]


def test_order_draft_can_remove_last_item_from_preview(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=Collection(),
        assistant_messages=Collection(),
    ))

    async def catalog():
        return (
            [{"id": "customer-1", "name": "Mario Rossi", "city": "Milano"}],
            ["Simple"],
        )

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)

    async def stream(_request_messages):
        yield {
            "type": "delta",
            "content": '{"customer_name":null,"destination":null,"items":[]}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_order_draft(
            server.AssistantOrderDraftIn(
                message="Rimuovi l’unica riga dalla preview",
                current_draft={
                    "customer_id": "customer-1",
                    "customer_name": "Mario Rossi",
                    "destination": "Milano",
                    "items": [
                        {"category": "Simple", "size": "910x100", "qty": 3, "product_valid": True},
                    ],
                },
            ),
            {"id": "owner-1"},
        )

    result = asyncio.run(request())

    assert result["draft"]["items"] == []
    assert result["missing_fields"] == ["almeno un prodotto con la quantità"]


@pytest.mark.parametrize(
    ("extracted_category", "extracted_size", "message", "expected_category"),
    [
        (None, "910x100", "Mario Rossi 910x100 5", "Simple"),
        ("910x100", None, "Mario Rossi 910x100 5", "Simple"),
        ("Simpple", "910x100", "Mario Rossi Simpple 910x100 5", "Simple"),
        ("mix", "910x100", "Mario Rossi mix 910x100 5", "Simple"),
        ("mix color", "910x100", "Mario Rossi mix color 910x100 5", "Simple"),
        ("ribbon", "910x100", "Mario Rossi ribbon 910x100 5", "Ribbon Pink"),
        ("pink", "910x100", "Mario Rossi 910x100 pink 5", "Ribbon Pink"),
        ("pink 910x100", None, "Mario Rossi pink 910x100 5", "Ribbon Pink"),
        ("black", "910x100", "Mario Rossi 910x100 black 5", "Ribbon Black"),
        ("pink black", "910x100", "Mario Rossi pink black 910x100 5", "Ribbon Black"),
        ("blue", "910x100", "Mario Rossi blue 910x100 5", "Uncovered"),
        ("unc.", "910x100", "Mario Rossi unc. 910x100 5", "Uncovered"),
        ("st.", "910x125", "Mario Rossi st. 910x125 5", "Strong Boy"),
        ("st.boy", "910x125", "Mario Rossi st.boy 910x125 5", "Strong Boy"),
        ("Simple", "910x100", "Mario Rossi 910x100 pink 5", "Ribbon Pink"),
        ("Simple", "910x100", "Mario Rossi 910x100 black 5", "Ribbon Black"),
    ],
)
def test_order_draft_infers_simple_and_ribbon_variants(
    monkeypatch,
    extracted_category,
    extracted_size,
    message,
    expected_category,
):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    sessions = Collection()
    messages = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
    ))

    async def catalog():
        return (
            [{"id": "customer-1", "name": "Mario Rossi", "city": "Milano"}],
            ["Simple", "Ribbon", "Ribbon Pink", "Ribbon Black", "Uncovered", "Strong Boy"],
        )

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)

    async def stream(_request_messages):
        yield {
            "type": "delta",
            "content": json.dumps({
                "customer_name": "Mario Rossi",
                "items": [{"category": extracted_category, "size": extracted_size, "qty": 5}],
            }),
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    async def request():
        return await server.assistant_order_draft(
            server.AssistantOrderDraftIn(message=message),
            {"id": "owner-1"},
        )

    result = asyncio.run(request())

    assert result["draft"]["items"] == [{
        "category": expected_category,
        "size": extracted_size or "910x100",
        "qty": 5.0,
        "product_valid": True,
    }]


def test_order_draft_normalizes_star_size_and_separate_black_row(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=Collection(),
        assistant_messages=Collection(),
    ))

    async def catalog():
        return (
            [{"id": "customer-1", "name": "China Pick n Pay", "city": "Johannesburg"}],
            ["Simple", "Ribbon Pink", "Ribbon Black"],
        )

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)

    async def stream(_request_messages):
        yield {
            "type": "delta",
            "content": json.dumps({
                "customer_name": "China Pick n Pay",
                "items": [
                    {"category": None, "size": "910*100", "qty": 5},
                    {"category": "black", "size": "910*100", "qty": 5},
                ],
            }),
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    result = asyncio.run(server.assistant_order_draft(
        server.AssistantOrderDraftIn(
            message="910*100..5\n910*100.. black 5\nChina Pick n Pay",
        ),
        {"id": "owner-1"},
    ))

    assert result["draft"]["customer_name"] == "China Pick n Pay"
    assert result["draft"]["destination"] == "Johannesburg"
    assert result["draft"]["items"] == [
        {"category": "Simple", "size": "910x100", "qty": 5.0, "product_valid": True},
        {"category": "Ribbon Black", "size": "910x100", "qty": 5.0, "product_valid": True},
    ]
    assert result["missing_fields"] == []


def test_order_draft_accepts_unregistered_customer_name(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=Collection(),
        assistant_messages=Collection(),
    ))

    async def catalog():
        return (
            [{"id": "customer-1", "name": "Mario Rossi", "city": "Milano"}],
            ["Simple"],
        )

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)

    async def stream(_request_messages):
        yield {
            "type": "delta",
            "content": '{"customer_name":"Nuovo Cliente","destination":"Roma","items":[{"category":"Simple","size":"910x100","qty":2}]}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    result = asyncio.run(server.assistant_order_draft(
        server.AssistantOrderDraftIn(message="Nuovo Cliente Roma 2 Simple 910x100"),
        {"id": "owner-1"},
    ))

    assert result["draft"]["customer_id"] is None
    assert result["draft"]["customer_name"] == "Nuovo Cliente"
    assert result["missing_fields"] == []


def test_order_draft_resolves_unique_partial_customer_name(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=Collection(),
        assistant_messages=Collection(),
    ))

    async def catalog():
        return (
            [
                {"id": "customer-1", "name": "Mario Rossi", "city": "Milano"},
                {"id": "customer-2", "name": "Giulia Bianchi", "city": "Roma"},
            ],
            ["Simple"],
        )

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)

    async def stream(request_messages):
        assert "Italian" in request_messages[0]["content"]
        assert "minor spelling mistakes" in request_messages[0]["content"]
        yield {
            "type": "delta",
            "content": '{"customer_name":"Mario","items":[{"category":"Simple","size":"910x100","qty":3}]}',
        }

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)
    result = asyncio.run(server.assistant_order_draft(
        server.AssistantOrderDraftIn(message="Per Mario tre Simple 910x100, consegna Milano"),
        {"id": "owner-1"},
    ))

    assert result["draft"]["customer_id"] == "customer-1"
    assert result["draft"]["customer_name"] == "Mario Rossi"
    assert result["draft"]["destination"] == "Milano"
    assert result["missing_fields"] == []


def test_order_draft_does_not_guess_ambiguous_partial_customer_name():
    customers = [
        {"id": "customer-1", "name": "Mario Rossi"},
        {"id": "customer-2", "name": "Mario Bianchi"},
    ]

    assert server._assistant_order_resolve_customer("Mario", customers) is None


def test_assistant_order_submit_validates_before_creating(monkeypatch):
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    sessions = Collection()
    sessions.rows.append({"id": "session-1", "user_id": "owner-1"})
    messages = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
    ))

    async def catalog():
        return ([{"id": "customer-1", "name": "Mario Rossi"}], ["Simple"])

    monkeypatch.setattr(server, "_assistant_order_catalog", catalog)
    created = []

    async def add_order(body, user):
        created.append((body, user))
        return {"reference": "ORD-2026-0001"}

    monkeypatch.setattr(server, "add_order", add_order)

    async def invalid_request():
        return await server.assistant_submit_order(
            server.AssistantOrderSubmitIn(
                session_id="session-1",
                customer_id="customer-1",
                destination="Milano",
                items=[{"category": "Not in catalog", "qty": 3}],
            ),
            {"id": "owner-1"},
        )

    with pytest.raises(HTTPException) as error:
        asyncio.run(invalid_request())
    assert error.value.status_code == 422
    assert created == []

    async def valid_request():
        return await server.assistant_submit_order(
            server.AssistantOrderSubmitIn(
                session_id="session-1",
                customer_id="customer-1",
                destination="Milano",
                items=[{"category": "Simple", "size": "910x100", "qty": 3}],
            ),
            {"id": "owner-1"},
        )

    result = asyncio.run(valid_request())

    assert result["order"]["reference"] == "ORD-2026-0001"
    assert result["answer"] == "Order ORD-2026-0001 created."
    assert created[0][0].items == [{
        "qty": 3.0,
        "category": "Simple",
        "size": "910x100",
    }]
    assert created[0][0].products == "3 x Simple 910x100"

    async def unregistered_request():
        return await server.assistant_submit_order(
            server.AssistantOrderSubmitIn(
                session_id="session-1",
                customer_name="Nuovo Cliente",
                destination="Roma",
                items=[{"category": "Simple", "size": "910x100", "qty": 2}],
            ),
            {"id": "owner-1"},
        )

    unregistered_result = asyncio.run(unregistered_request())

    assert unregistered_result["order"]["reference"] == "ORD-2026-0001"
    assert created[1][0].customer_id == ""
    assert created[1][0].customer_name == "Nuovo Cliente"
    assert created[1][0].products == "2 x Simple 910x100"
    assert messages.rows == []
