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


def test_assistant_api_rejects_global_owner_outside_superiqfoam(monkeypatch):
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
    monkeypatch.setitem(
        server.app.dependency_overrides,
        server.get_current_user,
        lambda: {
            "id": "global-owner",
            "company_id": "iqfoam-manufactoring",
            "_active_company_id": "iqfoam-manufactoring",
        },
    )

    response = TestClient(server.app).get("/api/assistant/sessions")

    assert response.status_code == 403
    assert response.json()["detail"] == "AI Chat is only available in the SUPERIQFOAM profile."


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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)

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


def test_chat_saves_responses_and_sends_only_conversation_history(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    assert "verified, read-only OWNER PROFIT" in captured[0][0]["content"]
    assert "Verified OWNER PROFIT report data" not in captured[0][0]["content"]


def test_profit_chat_includes_verified_current_month_values(monkeypatch):
    configure_gateway(monkeypatch)
    monkeypatch.setattr(server, "require_assistant_access", lambda _user: None)
    monkeypatch.setattr(server, "today_str", lambda: "2026-12-29")
    sessions = Collection()
    messages = Collection()
    monkeypatch.setattr(server, "db", SimpleNamespace(
        assistant_sessions=sessions,
        assistant_messages=messages,
    ))
    report_request = {}

    async def financial_report(**kwargs):
        report_request.update(kwargs)
        return {
            "start": "2026-12-01",
            "end": "2026-12-29",
            "summary": {
                "profit_formula": "OWNER PROFIT = OUTSTANDING + PAYMENTS + STOCK - SALES - EXPENSES - GRV - SALARIES",
                "pending_payments": 1200,
                "payments_received": 800,
                "stock_value_zone2": 5000,
                "total_invoices": 2000,
                "expenses": 300,
                "grv": 400,
                "salaries": 250,
                "owner_profit": 4050,
                "owner_profit_margin": 202.5,
                "profit_status": "available",
                "sales_status": "available",
                "payments_received_status": "available",
                "historical_outstanding_status": "available",
                "stock_value_zone2_status": "available",
                "stock_value_zone2_unpriced_count": 0,
                "grv_manual_review_count": 0,
            },
        }

    monkeypatch.setattr(server, "get_financial_report", financial_report)
    captured = []

    async def stream(request_messages):
        captured.append(request_messages)
        yield {"type": "delta", "content": "OWNER PROFIT is R 4,050.00."}

    monkeypatch.setattr(server, "_assistant_gateway_chat_stream", stream)

    result = asyncio.run(server.assistant_chat(
        server.AssistantIn(message="Spiegami l'OWNER PROFIT e i valori usati"),
        {"id": "owner-1"},
    ))

    assert result["answer"] == "OWNER PROFIT is R 4,050.00."
    assert report_request == {
        "period": "custom",
        "start_date": "2026-12-01",
        "end_date": "2026-12-29",
        "mode": "expenses_only",
        "user": {"id": "owner-1"},
    }
    system_context = captured[0][0]["content"]
    assert "current month-to-date" in system_context
    assert '"outstanding_balances": 1200' in system_context
    assert '"payments_received": 800' in system_context
    assert '"zone_2_stock_value_at_current_selling_prices": 5000' in system_context
    assert '"sales": 2000' in system_context
    assert '"owner_profit": 4050' in system_context
    assert "show the formula and result" in system_context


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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)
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
