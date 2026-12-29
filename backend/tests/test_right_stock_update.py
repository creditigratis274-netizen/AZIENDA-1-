import asyncio
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import server


class NoopStockLock:
    def __init__(self, _ids):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None


def owner():
    return {
        "role": "owner",
        "email": "owner@example.com",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }


def test_pcs_out_get_route_has_no_required_user_query_parameter():
    routes = [
        route for route in server.app.routes
        if route.path == "/api/stock/pcs-out" and "GET" in route.methods
    ]

    assert len(routes) == 1
    assert [parameter.name for parameter in routes[0].dependant.query_params] == ["production_date"]


def test_right_stock_targets_match_the_supplied_line_items():
    totals = {}
    for product, _size, quantity in server.RIGHT_STOCK_UPDATE_ITEMS:
        if product != "White Drum":
            totals[product] = totals.get(product, 0) + quantity

    assert len(server.RIGHT_STOCK_UPDATE_ITEMS) == 63
    assert totals == {
        "Simple": 4749,
        "Ribbon Black": 240,
        "Ribbon Pink": 222,
        "Candy": 25,
        "Strong Boy": 15,
        "Uncovered": 0,
    }
    assert sum(totals.values()) == 5251


def test_update_right_stock_records_adjustments_and_preserves_history(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    stocks = [
        {
            "id": f"stock-{index}",
            "product": product,
            "size": size,
            "opening": quantity + (10 if index == 0 else 0),
        }
        for index, (product, size, quantity) in enumerate(server.RIGHT_STOCK_UPDATE_ITEMS[:-1])
    ]
    movements = []
    audits = []

    async def listall(collection, *_args, **_kwargs):
        assert collection == "stock"
        return stocks

    async def insert(collection, data, **_kwargs):
        assert collection == "stock"
        record = {"id": "new-stock", **data}
        stocks.append(record)
        return record

    async def movements_for_stock(stock_ids):
        return {stock_id: [] for stock_id in stock_ids}

    async def post_movement(stock, movement_type, quantity, _user, **kwargs):
        direction = 1 if movement_type == "adjustment_in" else -1
        stock["opening"] += direction * quantity
        movement = {
            "id": f"movement-{len(movements)}",
            "stock_id": stock["id"],
            "type": movement_type,
            "quantity": quantity,
            "direction": direction,
            **kwargs,
        }
        movements.append(movement)
        return movement

    async def log_audit(*args, **kwargs):
        audits.append((args, kwargs))

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "stock_movements_for_stock_ids", movements_for_stock)
    monkeypatch.setattr(server, "post_movement", post_movement)
    monkeypatch.setattr(server, "log_audit", log_audit)

    result = asyncio.run(server.update_right_stock({
        "role": "owner",
        "email": "owner@example.com",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }))

    assert result["updated_items"] == 63
    assert result["created_items"] == 1
    assert result["adjusted_items"] == 2
    assert result["net_mattress_stock"] == 5251
    assert [movement["type"] for movement in movements] == [
        "adjustment_out",
        "adjustment_out",
    ]
    assert movements[1]["quantity"] == 12
    assert movements[1]["allow_negative"] is True
    assert len(audits) == 2
    assert stocks[0]["opening"] == server.RIGHT_STOCK_UPDATE_ITEMS[0][2]
    assert stocks[-1]["opening"] == -12

    second_result = asyncio.run(server.update_right_stock({
        "role": "owner",
        "email": "owner@example.com",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }))

    assert second_result["adjusted_items"] == 0
    assert len(movements) == 2


def test_update_right_stock_rejects_non_global_owner_before_reading_stock(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    read_attempted = False

    async def listall(*_args, **_kwargs):
        nonlocal read_attempted
        read_attempted = True
        return []

    monkeypatch.setattr(server, "listall", listall)
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.update_right_stock({
            "role": "admin",
            "email": "admin@example.com",
            "company_id": server.DEFAULT_COMPANY_ID,
            "_active_company_id": server.DEFAULT_COMPANY_ID,
        }))

    assert error.value.status_code == 403
    assert read_attempted is False


def test_update_right_stock_zeroes_duplicates_without_deleting_stock(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    stocks = [{
        "id": f"stock-{index}",
        "product": product,
        "size": size,
        "opening": quantity,
    } for index, (product, size, quantity) in enumerate(server.RIGHT_STOCK_UPDATE_ITEMS)
        if (product, size) != ("Ribbon Black", "760x100") and product != "White Drum"]
    stocks.extend([
        {"id": "stock-duplicate-1", "product": "Ribbon Black", "size": "760x100", "opening": 10, "created_at": "2026-01-01"},
        {"id": "stock-duplicate-2", "product": "Ribbon Balck", "size": "760x100", "opening": 7, "created_at": "2026-02-01"},
    ])
    movements = []
    audits = []

    async def listall(collection, *_args, **_kwargs):
        assert collection == "stock"
        return stocks

    async def movements_for_stock(stock_ids):
        return {stock_id: [] for stock_id in stock_ids}

    async def insert(collection, data):
        assert collection == "stock"
        record = {"id": "new-stock", **data}
        stocks.append(record)
        return record

    async def post_movement(stock, movement_type, quantity, _user, **kwargs):
        direction = 1 if movement_type == "adjustment_in" else -1
        stock["opening"] += direction * quantity
        movement = {
            "id": f"movement-{len(movements)}",
            "stock_id": stock["id"],
            "type": movement_type,
            "quantity": quantity,
            "direction": direction,
            **kwargs,
        }
        movements.append(movement)
        return movement

    async def log_audit(*args, **kwargs):
        audits.append((args, kwargs))

    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "stock_movements_for_stock_ids", movements_for_stock)
    monkeypatch.setattr(server, "post_movement", post_movement)
    monkeypatch.setattr(server, "log_audit", log_audit)

    result = asyncio.run(server.update_right_stock({
        "role": "owner",
        "email": "owner@example.com",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }))

    assert result["duplicate_records_zeroed"] == 1
    assert len(stocks) == 64
    assert next(item for item in stocks if item["id"] == "stock-duplicate-1")["opening"] == 0
    assert next(item for item in stocks if item["id"] == "stock-duplicate-2")["opening"] == 25
    assert len(movements) == 3
    assert len(audits) == 3

    second_result = asyncio.run(server.update_right_stock({
        "role": "owner",
        "email": "owner@example.com",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }))

    assert second_result["adjusted_items"] == 0
    assert second_result["duplicate_records_zeroed"] == 1
    assert len(stocks) == 64
    assert len(movements) == 3


def test_daily_count_catalog_includes_all_sizes_and_extra_stock():
    specs = server.daily_stock_count_specs([
        {"id": "a", "product": "Ribbon Balck", "size": "760/100", "opening": 10},
        {"id": "b", "product": "Ribbon Black", "size": "760x100", "opening": 3},
        {"id": "c", "product": "Custom Item", "size": "Large", "opening": 1},
    ])
    keyed_specs = {server.daily_stock_identity_key(row["product"], row["size"]): row for row in specs}

    ribbon = keyed_specs[server.daily_stock_identity_key("Ribbon Black", "760x100")]
    assert ribbon["product"] == "Ribbon Black"
    assert {stock["id"] for stock in ribbon["records"]} == {"a", "b"}
    assert server.daily_stock_identity_key("White Drum", "1000L") in keyed_specs
    assert server.daily_stock_identity_key("Custom Item", "Large") in keyed_specs


def test_daily_count_input_rejects_duplicate_category_and_size():
    with pytest.raises(ValidationError, match="only be counted once"):
        server.DailyStockReconciliationIn(
            report_date=server.today_str(),
            counts=[
                {"product": "Ribbon Balck", "size": "760/100", "quantity": 3},
                {"product": "Ribbon Black", "size": "760x100", "quantity": 3},
            ],
        )


def test_daily_count_sheet_shows_ledger_balance_and_today_movements(monkeypatch):
    today = server.today_str()
    stock = {
        "id": "stock-1",
        "product": "Simple",
        "size": "760x50",
        "opening": 10,
    }
    all_movements = [
        {
            "stock_id": "stock-1",
            "type": "invoice",
            "quantity": 2,
            "direction": -1,
            "date": today,
            "created_at": f"{today}T10:00:00+00:00",
        },
        {
            "stock_id": "stock-1",
            "type": "purchase",
            "quantity": 4,
            "direction": 1,
            "date": "2020-01-01",
            "created_at": "2020-01-01T10:00:00+00:00",
        },
        {
            "stock_id": "stock-1",
            "type": "purchase",
            "quantity": 1,
            "direction": 1,
            "date": today,
            "created_at": f"{today}T11:00:00+00:00",
        },
    ]

    async def listall(collection, filters=None, *_args, **_kwargs):
        if collection == "stock":
            return [stock]
        if collection == "stock_pcs_out":
            return []
        assert collection == "stock_movements"
        return [movement for movement in all_movements if movement["date"] == filters["date"]]

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(
        server,
        "stock_movements_for_stock_ids",
        lambda ids: asyncio.sleep(0, result={"stock-1": all_movements}),
    )
    monkeypatch.setattr(
        server,
        "db",
        SimpleNamespace(stock_daily_reconciliations=SimpleNamespace(
            find_one=lambda *_args, **_kwargs: asyncio.sleep(0, result=None),
        )),
    )

    report = asyncio.run(server.daily_stock_reconciliation_data(today))
    row = next(item for item in report["rows"] if item["product"] == "Simple" and item["size"] == "760x50")

    assert row["book_quantity"] == 13
    assert row["invoice_out"] == 2
    assert row["received_in"] == 1
    assert report["activity"]["invoice_out"] == 2
    assert report["activity"]["received_in"] == 1


def test_pcs_out_is_reported_without_creating_stock(monkeypatch):
    today = server.today_str()
    pcs_out_records = [{
        "id": "pcs-out-1",
        "company_id": server.DEFAULT_COMPANY_ID,
        "date": today,
        "product": "Rush Simple",
        "size": "760x50",
        "quantity": 7,
    }]
    calls = []

    async def listall(collection, filters=None, *_args, **_kwargs):
        calls.append((collection, filters))
        if collection == "stock":
            return []
        if collection == "stock_pcs_out":
            return pcs_out_records
        if collection == "stock_movements":
            return []
        raise AssertionError(f"Unexpected collection: {collection}")

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(
        server,
        "stock_movements_for_stock_ids",
        lambda ids: asyncio.sleep(0, result={stock_id: [] for stock_id in ids}),
    )
    monkeypatch.setattr(
        server,
        "db",
        SimpleNamespace(stock_daily_reconciliations=SimpleNamespace(
            find_one=lambda *_args, **_kwargs: asyncio.sleep(0, result=None),
        )),
    )

    report = asyncio.run(server.daily_stock_reconciliation_data(today))
    assert not any(item["product"] == "Rush Simple" for item in report["rows"])
    assert report["activity"]["pcs_out"] == 7
    assert report["activity"]["production_in"] == 0
    assert ("stock", None) in calls
    assert ("stock_movements", {"date": today}) in calls


def test_pcs_out_daily_quantity_is_updated_not_duplicated(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    saved_records = {}
    audits = []

    async def find_one(query, *_args, **_kwargs):
        return saved_records.get(query["id"])

    async def insert(collection, data):
        assert collection == "stock_pcs_out"
        record = dict(data)
        saved_records[record["id"]] = record
        return record

    async def update_doc(collection, record_id, data):
        assert collection == "stock_pcs_out"
        saved_records[record_id].update({
            key: value for key, value in data.items()
            if key not in {"id", "created_at"}
        })
        return saved_records[record_id]

    async def log_audit(*args, **kwargs):
        audits.append((args, kwargs))

    monkeypatch.setattr(server, "db", SimpleNamespace(stock_pcs_out=SimpleNamespace(find_one=find_one)))
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "update_doc", update_doc)
    monkeypatch.setattr(server, "log_audit", log_audit)

    report_date = (date.fromisoformat(server.today_str()) - timedelta(days=1)).isoformat()
    first_record = asyncio.run(server.add_pcs_out(
        server.PcsOutIn(production_date=report_date, quantity=25),
        owner(),
    ))
    first_record = dict(first_record)
    updated_record = asyncio.run(server.add_pcs_out(
        server.PcsOutIn(production_date=report_date, quantity=30),
        owner(),
    ))

    assert first_record["quantity"] == 25
    assert updated_record["quantity"] == 30
    assert updated_record["company_id"] == server.DEFAULT_COMPANY_ID
    assert updated_record["date"] == report_date
    assert updated_record["production_date"] == report_date
    assert updated_record["record_type"] == "daily_aggregate"
    assert "size" not in updated_record
    assert "category" not in updated_record
    assert list(saved_records) == [f"pcs-out-daily:{report_date}"]
    assert [audit[0][:3] for audit in audits] == [
        ("stock_pcs_out", f"pcs-out-daily:{report_date}", "created"),
        ("stock_pcs_out", f"pcs-out-daily:{report_date}", "updated"),
    ]

    async def listall(collection, filters=None, **_kwargs):
        assert collection == "stock_pcs_out"
        return [record for record in saved_records.values() if record["date"] == filters["date"]]

    monkeypatch.setattr(server, "listall", listall)
    loaded = asyncio.run(server.get_pcs_out(owner(), report_date))
    assert loaded == {"production_date": report_date, "quantity": 30}


def test_daily_weekly_and_monthly_piece_production_uses_selected_production_date(monkeypatch):
    stock_reports = [{
        "report_date": "2026-12-28",
        "counts": [{"made_today": 70}],
    }, {
        "report_date": "2026-12-29",
        "counts": [{"made_today": 100}],
    }]
    pcs_out_records = [{
        "date": "2026-12-28",
        "quantity": 30,
        "record_type": "daily_aggregate",
    }, {
        "date": "2026-12-28",
        "quantity": 99,
        "record_type": "automatic_stock_shortage",
        "automatic": True,
    }, {
        "date": "2026-12-29",
        "quantity": 15,
        "record_type": "automatic_stock_shortage",
        "automatic": True,
    }, {
        "date": "2026-12-30",
        "production_date": "2026-12-30",
        "quantity": 25,
        "record_type": "daily_aggregate",
    }, {
        "date": "2026-12-30",
        "quantity": 5,
        "record_type": "automatic_stock_shortage",
        "automatic": True,
    }]

    async def listall(collection, *_args, **_kwargs):
        if collection == "stock_daily_reconciliations":
            return stock_reports
        if collection == "stock_pcs_out":
            return pcs_out_records
        raise AssertionError(f"Unexpected collection: {collection}")

    monkeypatch.setattr(server, "listall", listall)
    report = asyncio.run(server.production_pieces_report("2026-12-28", "2026-12-31"))
    rows = {row["date"]: row for row in report["rows"]}

    assert rows["2026-12-28"] == {
        "date": "2026-12-28",
        "stock_received": 70,
        "pcs_out": 30,
        "total_production": 100,
    }
    assert rows["2026-12-29"] == {
        "date": "2026-12-29",
        "stock_received": 100,
        "pcs_out": 0,
        "total_production": 100,
    }
    assert rows["2026-12-30"] == {
        "date": "2026-12-30",
        "stock_received": 0,
        "pcs_out": 25,
        "total_production": 25,
    }
    assert report["totals"] == {
        "stock_received": 170,
        "pcs_out": 55,
        "total_production": 225,
    }
    assert server.production_piece_totals(report["rows"], "2026-12-28", "2026-12-28")["total_production"] == 100
    assert server.production_piece_totals(report["rows"], "2026-12-28", "2026-12-30")["total_production"] == 225


def test_daily_production_report_exposes_piece_totals_separately_from_blocks(monkeypatch):
    today = server.today_str()

    async def listall(collection, *_args, **_kwargs):
        if collection == "production_daily":
            return [{
                "id": "block-production",
                "date": today,
                "blocks": [{"block": "White", "quantity": 2}],
            }]
        if collection == "monthly_chemical_sheets":
            return []
        if collection == "stock_daily_reconciliations":
            return [{
                "report_date": today,
                "counts": [{"made_today": 70}],
            }]
        if collection == "stock_pcs_out":
            return [{
                "date": today,
                "production_date": today,
                "quantity": 30,
                "record_type": "daily_aggregate",
            }]
        raise AssertionError(f"Unexpected collection: {collection}")

    monkeypatch.setattr(server, "listall", listall)
    report = asyncio.run(server.get_daily_prod(page=None, page_size=50, user=owner()))

    expected = {
        "stock_received": 70,
        "pcs_out": 30,
        "total_production": 100,
    }
    assert report["pieces"]["today"] == expected
    assert report["pieces"]["week"] == expected
    assert report["pieces"]["month"] == expected
    assert report["pieces"]["overall"] == expected
    assert report["rows"][0]["total_blocks"] == 2
    assert report["rows"][0]["stock_received_pcs"] == 70
    assert report["rows"][0]["pcs_out"] == 30
    assert report["rows"][0]["total_production_pcs"] == 100


def test_daily_production_report_includes_pcs_out_only_dates(monkeypatch):
    today = server.today_str()

    async def listall(collection, *_args, **_kwargs):
        if collection in {"production_daily", "stock_daily_reconciliations", "monthly_chemical_sheets"}:
            return []
        if collection == "stock_pcs_out":
            return [{
                "id": f"pcs-out-daily:{today}",
                "date": today,
                "production_date": today,
                "record_type": "daily_aggregate",
                "quantity": 25,
            }]
        raise AssertionError(f"Unexpected collection: {collection}")

    monkeypatch.setattr(server, "listall", listall)
    report = asyncio.run(server.get_daily_prod(page=None, page_size=50, user=owner()))

    assert report["total"] == 1
    assert report["rows"] == [{
        "id": f"piece-production:{today}",
        "date": today,
        "blocks": [],
        "total_blocks": 0,
        "notes": "",
        "source": "piece_production",
        "stock_received_pcs": 0,
        "pcs_out": 25,
        "total_production_pcs": 25,
    }]
    assert report["pieces"]["today"] == {
        "stock_received": 0,
        "pcs_out": 25,
        "total_production": 25,
    }


def test_daily_aggregate_replaces_legacy_pcs_out_without_double_counting():
    values = server.pcs_out_daily_totals([
        {"date": "2026-12-28", "quantity": 9, "product": "Old item"},
        {"date": "2026-12-28", "quantity": 6, "product": "Another old item"},
        {"date": "2026-12-28", "quantity": 25, "record_type": "daily_aggregate"},
        {"date": "2026-12-28", "quantity": 100, "record_type": "automatic_stock_shortage", "automatic": True},
        {"date": "2026-12-29", "quantity": 10, "record_type": "automatic_stock_shortage", "automatic": True},
        {"date": "2026-12-30", "quantity": 8, "product": "Legacy manual"},
        {"date": "2026-12-30", "quantity": 5, "record_type": "automatic_stock_shortage", "automatic": True},
    ])
    assert values == {"2026-12-28": 25, "2026-12-30": 8}


def test_pcs_out_is_saved_to_the_selected_company_without_stock_movement(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    selected_company = "imraan-plastics"
    inserted = []

    async def find_one(*_args, **_kwargs):
        return None

    async def insert(collection, data):
        assert collection == "stock_pcs_out"
        assert server.active_company_id.get() == data["company_id"]
        inserted.append(dict(data))
        return dict(data)

    async def post_movement(*_args, **_kwargs):
        pytest.fail("PCS OUT must not create a stock movement")

    monkeypatch.setattr(server, "db", SimpleNamespace(stock_pcs_out=SimpleNamespace(find_one=find_one)))
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "post_movement", post_movement)
    monkeypatch.setattr(server, "log_audit", lambda *_args, **_kwargs: asyncio.sleep(0))
    selected_owner = {
        **owner(),
        "company_id": selected_company,
        "_active_company_id": selected_company,
    }

    record = asyncio.run(server.add_pcs_out(
        server.PcsOutIn(production_date=server.today_str(), quantity=25),
        selected_owner,
    ))

    assert record["company_id"] == selected_company
    assert record["_id"] == f"pcs-out-daily:{selected_company}:{server.today_str()}"
    assert len(inserted) == 1
    assert inserted[0]["company_id"] == selected_company
    assert inserted[0]["quantity"] == 25

    default_company_record = asyncio.run(server.add_pcs_out(
        server.PcsOutIn(production_date=server.today_str(), quantity=30),
        owner(),
    ))
    assert default_company_record["company_id"] == server.DEFAULT_COMPANY_ID
    assert default_company_record["_id"] == f"pcs-out-daily:{server.DEFAULT_COMPANY_ID}:{server.today_str()}"
    assert len(inserted) == 2
    assert {item["company_id"] for item in inserted} == {selected_company, server.DEFAULT_COMPANY_ID}

    async def listall(collection, filters=None, **_kwargs):
        assert collection == "stock_pcs_out"
        company_id = server.active_company_id.get()
        return [
            item for item in inserted
            if item["company_id"] == company_id and item["date"] == filters["date"]
        ]

    monkeypatch.setattr(server, "listall", listall)
    selected_company_pcs_out = asyncio.run(server.get_pcs_out(selected_owner, server.today_str()))
    default_company_pcs_out = asyncio.run(server.get_pcs_out(owner(), server.today_str()))
    assert selected_company_pcs_out["quantity"] == 25
    assert default_company_pcs_out["quantity"] == 30


def test_pcs_out_quantity_validation_and_future_dates(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    with pytest.raises(ValidationError):
        server.PcsOutIn(production_date=server.today_str(), quantity=0)
    with pytest.raises(ValidationError):
        server.PcsOutIn(production_date=server.today_str(), quantity=1.5)
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.add_pcs_out(
            server.PcsOutIn(
                production_date=(date.fromisoformat(server.today_str()) + timedelta(days=1)).isoformat(),
                quantity=1,
            ),
            owner(),
        ))
    assert error.value.status_code == 400


def test_daily_count_requires_a_complete_catalog(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    rows = [
        {
            "key": server.daily_stock_identity_key(spec["product"], spec["size"]),
            "product": spec["product"],
            "size": spec["size"],
        }
        for spec in server.daily_stock_count_specs([])
    ]
    monkeypatch.setattr(
        server,
        "daily_stock_reconciliation_data",
        lambda _date: asyncio.sleep(0, result={"rows": rows}),
    )
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.update_daily_stock_reconciliation(
            server.DailyStockReconciliationIn(
                report_date=server.today_str(),
                counts=[{"product": rows[0]["product"], "size": rows[0]["size"], "quantity": 0}],
            ),
            owner(),
        ))

    assert error.value.status_code == 422
    assert error.value.detail["missing_count"] == len(rows) - 1


def test_daily_count_records_audited_adjustments_and_preserves_history(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    stocks = [{
        "id": "stock-1",
        "product": "Simple",
        "size": "760x50",
        "opening": 5,
    }]
    specs = server.daily_stock_count_specs(stocks)
    counts = [
        {
            "product": spec["product"],
            "size": spec["size"],
            "made_today": 3 if spec["product"] == "Simple" and spec["size"] == "760x50" else 0,
            "quantity": 8 if spec["product"] == "Simple" and spec["size"] == "760x50" else None,
        }
        for spec in specs
    ]
    reconciliation_rows = [
        {
            "key": server.daily_stock_identity_key(spec["product"], spec["size"]),
            "product": spec["product"],
            "size": spec["size"],
            "book_quantity": 5 if spec["product"] == "Simple" and spec["size"] == "760x50" else 0,
        }
        for spec in specs
    ]
    monkeypatch.setattr(
        server,
        "daily_stock_reconciliation_data",
        lambda _date: asyncio.sleep(0, result={"rows": reconciliation_rows}),
    )
    monkeypatch.setattr(server, "listall", lambda collection, *_args, **_kwargs: asyncio.sleep(
        0, result=stocks if collection == "stock" else [],
    ))
    monkeypatch.setattr(
        server,
        "stock_movements_for_stock_ids",
        lambda stock_ids: asyncio.sleep(0, result={stock_id: [] for stock_id in stock_ids}),
    )
    movements = []
    audits = []

    async def post_movement(stock, movement_type, quantity, _user, **kwargs):
        movement = {
            "id": f"movement-{len(movements)}",
            "stock_id": stock["id"],
            "type": movement_type,
            "quantity": quantity,
            "created_at": server.now_iso(),
            **kwargs,
        }
        movements.append(movement)
        return movement

    async def log_audit(*args, **kwargs):
        audits.append((args, kwargs))

    async def save_record(collection, data):
        assert collection == "stock_daily_reconciliations"
        return {"id": data["id"], **data}

    monkeypatch.setattr(server, "post_movement", post_movement)
    monkeypatch.setattr(server, "log_audit", log_audit)
    monkeypatch.setattr(server, "insert", save_record)
    monkeypatch.setattr(
        server,
        "db",
        SimpleNamespace(stock_daily_reconciliations=SimpleNamespace(
            find_one=lambda *_args, **_kwargs: asyncio.sleep(0, result=None),
        )),
    )

    result = asyncio.run(server.update_daily_stock_reconciliation(
        server.DailyStockReconciliationIn(report_date=server.today_str(), counts=counts),
        owner(),
    ))

    assert result["rows"] == reconciliation_rows
    assert len(movements) == 1
    assert movements[0]["type"] == "production"
    assert movements[0]["quantity"] == 3
    assert movements[0]["direction"] == 1
    assert movements[0]["reference"] == server.today_str()
    assert len(audits) == 2
    assert any(args[0] == "stock_daily_reconciliation" for args, _ in audits)


def test_daily_production_update_is_idempotent_when_compiled_again(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    stocks = [{
        "id": "stock-1",
        "product": "Simple",
        "size": "760x50",
        "opening": 0,
    }]
    specs = server.daily_stock_count_specs(stocks)
    rows = [
        {
            "key": server.daily_stock_identity_key(spec["product"], spec["size"]),
            "product": spec["product"],
            "size": spec["size"],
        }
        for spec in specs
    ]
    report_date = (date.fromisoformat(server.today_str()) - timedelta(days=1)).isoformat()
    stored = {
        "id": f"daily-stock-reconciliation:{report_date}",
        "report_date": report_date,
        "counts": [{
            "product": "Simple",
            "size": "760x50",
            "made_today": 0,
            "compile_made_today": 0,
            "daily_entry_quantity": 0,
            "quantity": 7,
        }],
    }
    movements = []

    async def listall(collection, *_args, **_kwargs):
        return stocks if collection == "stock" else []

    async def movements_for_stock(stock_ids):
        grouped = {stock_id: [] for stock_id in stock_ids}
        grouped["stock-1"] = list(movements)
        return grouped

    async def post_movement(stock, movement_type, quantity, _user, **kwargs):
        movement = {
            "id": f"movement-{len(movements)}",
            "stock_id": stock["id"],
            "type": movement_type,
            "quantity": quantity,
            "created_at": server.now_iso(),
            **kwargs,
        }
        movements.append(movement)
        return movement

    async def insert(collection, data):
        assert collection == "stock_daily_reconciliations"
        stored.update({"id": data["id"], **data})
        return dict(stored)

    async def update_doc(collection, _record_id, data):
        assert collection == "stock_daily_reconciliations"
        stored.update(data)
        return dict(stored)

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "stock_movements_for_stock_ids", movements_for_stock)
    monkeypatch.setattr(server, "post_movement", post_movement)
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "update_doc", update_doc)
    monkeypatch.setattr(server, "log_audit", lambda *_args, **_kwargs: asyncio.sleep(0))
    monkeypatch.setattr(
        server,
        "daily_stock_reconciliation_data",
        lambda _date: asyncio.sleep(0, result={"rows": rows}),
    )
    monkeypatch.setattr(
        server,
        "db",
        SimpleNamespace(stock_daily_reconciliations=SimpleNamespace(
            find_one=lambda *_args, **_kwargs: asyncio.sleep(0, result=dict(stored) if stored else None),
        )),
    )

    def submit(made_today):
        counts = [
            {
                "product": spec["product"],
                "size": spec["size"],
                "made_today": made_today if spec["product"] == "Simple" and spec["size"] == "760x50" else 0,
            }
            for spec in specs
        ]
        return asyncio.run(server.update_daily_stock_reconciliation(
            server.DailyStockReconciliationIn(report_date=report_date, counts=counts),
            owner(),
        ))

    submit(3)
    submit(5)
    submit(5)

    assert [(movement["quantity"], movement["direction"]) for movement in movements] == [
        (3, 1),
        (2, 1),
    ]
    saved_line = next(line for line in stored["counts"] if line["product"] == "Simple" and line["size"] == "760x50")
    assert saved_line["made_today"] == 5
    assert saved_line["quantity"] == 7


def test_daily_reconciliation_rejects_non_global_owner_before_reading_stock(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    read_attempted = False

    async def listall(*_args, **_kwargs):
        nonlocal read_attempted
        read_attempted = True
        return []

    monkeypatch.setattr(server, "listall", listall)
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.get_daily_stock_reconciliation({
            **owner(),
            "role": "admin",
            "email": "admin@example.com",
        }))

    assert error.value.status_code == 403
    assert read_attempted is False
