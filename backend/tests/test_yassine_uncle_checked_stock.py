import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import server


class NoopStockLock:
    def __init__(self, _ids):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None


class CheckedUpdateCollection:
    def __init__(self):
        self.reports = {}

    async def find_one(self, query, _projection=None):
        if "idempotency_key" in query:
            return self.reports.get(query["idempotency_key"])
        if "id" in query:
            return next((report for report in self.reports.values()
                         if report.get("id") == query["id"]), None)
        return None

    async def delete_one(self, query):
        report_id = query.get("id")
        report = next((report for report in self.reports.values()
                       if report.get("id") == report_id), None)
        if not report:
            return SimpleNamespace(deleted_count=0)
        key = report["idempotency_key"]
        del self.reports[key]
        return SimpleNamespace(deleted_count=1)


def global_owner():
    return {
        "id": "owner-1",
        "role": "owner",
        "email": "owner@example.com",
        "name": "Global Owner",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
        "_active_role": "owner",
    }


def authorized_admin():
    return {
        "id": "admin-1",
        "role": "admin",
        "email": "admin@example.com",
        "name": "Authorized Admin",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
        "_active_role": "admin",
        "yassine_uncle_checked_stock_authorized": True,
    }


def monkeypatch_checked_stock(monkeypatch, stocks):
    collection = CheckedUpdateCollection()
    movements = {}
    movement_counter = [0]

    async def listall(collection_name, *_args, **_kwargs):
        if collection_name == "stock":
            return [dict(stock) for stock in stocks]
        if collection_name == "stock_checked_updates":
            return list(collection.reports.values())
        return []

    async def stock_movements_for_stock_ids(stock_ids):
        return {stock_id: movements.get(stock_id, []) for stock_id in stock_ids}

    async def post_movement(stock, movement_type, quantity, _user, **kwargs):
        movement_counter[0] += 1
        sign = 1 if movement_type == "adjustment_in" else -1
        movement = {
            "id": f"movement-{movement_counter[0]}",
            "stock_id": stock["id"],
            "type": movement_type,
            "quantity": quantity,
            "direction": sign,
            "reason": kwargs.get("reason", ""),
            "dedupe_key": kwargs.get("dedupe_key"),
            "created_at": "2026-12-28T20:00:00+00:00",
        }
        movements.setdefault(stock["id"], []).append(movement)
        return movement

    async def insert(collection_name, data, **_kwargs):
        record = dict(data)
        if collection_name == "stock_checked_updates":
            collection.reports[data["idempotency_key"]] = record
        return record

    async def log_audit(*_args, **_kwargs):
        return None

    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    stock_movements = SimpleNamespace(
        delete_many=lambda *_args, **_kwargs: asyncio.sleep(0, result=SimpleNamespace(deleted_count=0)),
    )
    audit_log = SimpleNamespace(
        delete_many=lambda *_args, **_kwargs: asyncio.sleep(0, result=SimpleNamespace(deleted_count=0)),
    )
    monkeypatch.setattr(
        server,
        "db",
        SimpleNamespace(
            stock_checked_updates=collection,
            stock_movements=stock_movements,
            audit_log=audit_log,
        ),
    )
    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "stock_movements_for_stock_ids", stock_movements_for_stock_ids)
    monkeypatch.setattr(server, "post_movement", post_movement)
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "log_audit", log_audit)
    return collection, movements


def test_checked_stock_permissions_and_company_isolation(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    require_owner = global_owner()
    require_owner["role"] = "owner"
    assert server.require_yassine_uncle_stock_access(require_owner) is None
    assert server.require_yassine_uncle_stock_access(authorized_admin()) is None

    unauthorized = authorized_admin()
    unauthorized["yassine_uncle_checked_stock_authorized"] = False
    with pytest.raises(HTTPException) as unauthorized_error:
        server.require_yassine_uncle_stock_access(unauthorized)
    assert unauthorized_error.value.status_code == 403

    worker = authorized_admin()
    worker["is_worker"] = True
    with pytest.raises(HTTPException) as worker_error:
        server.require_yassine_uncle_stock_access(worker)
    assert worker_error.value.status_code == 403

    other_company = authorized_admin()
    other_company["_active_company_id"] = "iqfoam-manufactoring"
    with pytest.raises(HTTPException) as company_error:
        server.require_yassine_uncle_stock_access(other_company)
    assert company_error.value.status_code == 403


def test_checked_stock_single_multiple_zero_and_unlisted_sizes(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    stocks = [
        {"id": "simple-100", "product": "Simple", "size": "760x100", "opening": 20, "created_at": "2026-01-01"},
        {"id": "simple-120", "product": "Simple", "size": "760x120", "opening": 35, "created_at": "2026-01-01"},
        {"id": "pink-100", "product": "Ribbon Pink", "size": "760x100", "opening": 12, "created_at": "2026-01-01"},
    ]
    collection, movements = monkeypatch_checked_stock(monkeypatch, stocks)

    body = server.YassineUncleStockUpdateIn(
        idempotency_key="checked-update-001",
        items=[
            server.YassineUncleStockLineIn(product="Simple", size="760x100", verified_quantity=7),
            server.YassineUncleStockLineIn(product="Simple", size="760x120", verified_quantity=0),
        ],
    )
    result = asyncio.run(server.update_yassine_uncle_checked_stock(body, authorized_admin()))

    assert result["already_applied"] is False
    assert result["items"][0]["previous_quantity"] == 20
    assert result["items"][0]["verified_quantity"] == 7
    assert result["items"][1]["previous_quantity"] == 35
    assert result["items"][1]["verified_quantity"] == 0
    assert len(collection.reports) == 1
    assert movements["simple-100"][0]["direction"] == -1
    assert movements["simple-120"][0]["direction"] == -1
    pink_quantity = next(
        item["quantity"]
        for item in result["resulting_stock"]
        if item["product"] == "Ribbon Pink"
    )
    assert pink_quantity == 12


def test_checked_stock_double_send_creates_one_report(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    stocks = [
        {"id": "simple-100", "product": "Simple", "size": "760x100", "opening": 20, "created_at": "2026-01-01"},
    ]
    collection, movements = monkeypatch_checked_stock(monkeypatch, stocks)
    body = server.YassineUncleStockUpdateIn(
        idempotency_key="checked-update-double",
        items=[server.YassineUncleStockLineIn(product="Simple", size="760x100", verified_quantity=9)],
    )

    first = asyncio.run(server.update_yassine_uncle_checked_stock(body, global_owner()))
    second = asyncio.run(server.update_yassine_uncle_checked_stock(body, global_owner()))

    assert len(collection.reports) == 1
    assert first["already_applied"] is False
    assert second["already_applied"] is True
    assert len(movements["simple-100"]) == 1


def test_checked_stock_history_delete(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    stocks = [
        {"id": "simple-100", "product": "Simple", "size": "760x100", "opening": 20, "created_at": "2026-01-01"},
    ]
    collection, _movements = monkeypatch_checked_stock(monkeypatch, stocks)
    owner = global_owner()

    report = asyncio.run(server.update_yassine_uncle_checked_stock(
        server.YassineUncleStockUpdateIn(
            idempotency_key="checked-update-delete",
            items=[server.YassineUncleStockLineIn(product="Simple", size="760x100", verified_quantity=8)],
        ),
        owner,
    ))

    deleted = asyncio.run(server.delete_yassine_uncle_checked_stock_report(report["id"], owner))
    history = asyncio.run(server.get_yassine_uncle_checked_stock_history(None, owner))

    assert deleted["deleted"] is True
    assert len(collection.reports) == 0
    assert history["reports"] == []


def test_checked_stock_history_open_and_consecutive_reports(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    stocks = [
        {"id": "simple-100", "product": "Simple", "size": "760x100", "opening": 20, "created_at": "2026-01-01"},
    ]
    collection, _movements = monkeypatch_checked_stock(monkeypatch, stocks)
    owner = global_owner()

    first = server.YassineUncleStockUpdateIn(
        idempotency_key="checked-update-one",
        items=[server.YassineUncleStockLineIn(product="Simple", size="760x100", verified_quantity=8)],
    )
    second = server.YassineUncleStockUpdateIn(
        idempotency_key="checked-update-two",
        items=[server.YassineUncleStockLineIn(product="Simple", size="760x100", verified_quantity=3)],
    )
    first_report = asyncio.run(server.update_yassine_uncle_checked_stock(first, owner))
    second_report = asyncio.run(server.update_yassine_uncle_checked_stock(second, owner))

    history = asyncio.run(server.get_yassine_uncle_checked_stock_history(None, owner))
    opened = asyncio.run(server.get_yassine_uncle_checked_stock_report(first_report["id"], owner))

    assert len(collection.reports) == 2
    assert len(history["reports"]) == 2
    assert opened["id"] == first_report["id"]
    assert second_report["items"][0]["previous_quantity"] == 8
    assert all("difference" not in str(report).lower() for report in collection.reports.values())


def test_checked_stock_creates_missing_stock_row(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    stocks = []
    collection, movements = monkeypatch_checked_stock(monkeypatch, stocks)

    original_insert = server.insert
    async def insert_stock_or_report(collection_name, data, **kwargs):
        if collection_name == "stock":
            record = {
                "id": "simple-760-50",
                "created_at": "2026-12-28T20:00:00+00:00",
                **data,
            }
            stocks.append(record)
            return record
        return await original_insert(collection_name, data, **kwargs)

    monkeypatch.setattr(server, "insert", insert_stock_or_report)
    body = server.YassineUncleStockUpdateIn(
        idempotency_key="checked-update-missing",
        items=[server.YassineUncleStockLineIn(
            product="Simple",
            size="760 X 50",
            verified_quantity=11,
        )],
    )

    result = asyncio.run(server.update_yassine_uncle_checked_stock(body, global_owner()))

    assert len(stocks) == 1
    assert stocks[0]["product"] == "Simple"
    assert stocks[0]["size"] == "760 X 50"
    assert result["items"][0]["previous_quantity"] == 0
    assert result["items"][0]["verified_quantity"] == 11
    assert movements["simple-760-50"][0]["direction"] == 1


def test_checked_stock_pcs_out_and_daily_routes_remain_present():
    routes = {(route.path, tuple(route.methods)) for route in server.app.routes}
    assert any(path == "/api/stock/pcs-out" for path, _methods in routes)
    assert any(path == "/api/stock/daily-reconciliation" for path, _methods in routes)
