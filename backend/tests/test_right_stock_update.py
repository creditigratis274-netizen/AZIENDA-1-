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

    report_date = "2026-12-28"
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
        "date": "2026-12-30",
        "production_date": "2026-12-30",
        "quantity": 25,
        "record_type": "daily_aggregate",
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


def test_daily_aggregate_replaces_legacy_pcs_out_without_double_counting():
    values = server.pcs_out_daily_totals([
        {"date": "2026-12-28", "quantity": 9, "product": "Old item"},
        {"date": "2026-12-28", "quantity": 6, "product": "Another old item"},
        {"date": "2026-12-28", "quantity": 25, "record_type": "daily_aggregate"},
    ])
    assert values == {"2026-12-28": 25}


@pytest.mark.parametrize(
    ("line", "expected_stock"),
    [
        (
            {"product": "Simple 910 × 100", "category": "Standard", "size": "910 × 100"},
            {"id": "simple-910", "product": "Simple", "size": "910x100"},
        ),
        (
            {"product": "Unlisted product", "category": "Standard", "size": "760x100"},
            {"id": "simple-760", "product": "Simple", "size": "760x100"},
        ),
    ],
)
def test_outgoing_stock_matching_uses_size_and_invoice_category_aliases(line, expected_stock):
    matches, match_type = asyncio.run(server.match_outgoing_stock(line, [expected_stock]))

    assert matches == [expected_stock]
    assert match_type in ("text", "category")


def test_outgoing_stock_matching_ignores_placeholder_category_when_product_matches():
    stock = {"id": "simple-910", "product": "Simple", "size": "910x100"}
    matches, _ = asyncio.run(server.match_outgoing_stock(
        {"product": "Simple 910x100", "category": "—", "size": "910 × 100"},
        [stock],
    ))

    assert matches == [stock]


def test_outgoing_stock_matching_does_not_fallback_when_selected_stock_id_is_stale():
    stock = {"id": "simple-910", "product": "Simple", "size": "910x100"}
    matches, match_type = asyncio.run(server.match_outgoing_stock(
        {
            "stock_id": "deleted-stock-id",
            "product": "Simple 910x100",
            "category": "Standard",
            "size": "910x100",
        },
        [stock],
    ))

    assert matches == []
    assert match_type == "conflicting_product_data"


def test_outgoing_stock_preview_matches_standard_invoice_line_to_simple_stock(monkeypatch):
    stock = {
        "id": "simple-910",
        "product": "Simple",
        "size": "910x100",
        "opening": 10,
    }

    async def listall(collection, *_args, **_kwargs):
        if collection == "stock":
            return [stock]
        if collection == "stock_movements":
            return []
        raise AssertionError(f"Unexpected collection: {collection}")

    async def no_previous_deduction(*_args, **_kwargs):
        return None

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        stock_outgoing_deductions=SimpleNamespace(find_one=no_previous_deduction),
    ))

    preview = asyncio.run(server.preview_outgoing_deduction(
        server.StockOutgoingDeductionIn(
            report_date="2026-12-31",
            lines=[server.StockOutgoingDeductionLine(
                product="Unlisted invoice description",
                size="910 × 100",
                category="Standard",
                quantity=2,
            )],
        ),
        owner(),
    ))

    assert preview["manual_resolution_required"] is False
    assert preview["rows"][0]["match_status"] == "matched"
    assert preview["rows"][0]["stock_id"] == stock["id"]


def test_outgoing_stock_preview_requires_selection_when_product_and_category_conflict(monkeypatch):
    stocks = [
        {"id": "simple-910", "product": "Simple", "size": "910x100", "opening": 10},
        {"id": "candy-910", "product": "Candy", "size": "910x100", "opening": 10},
    ]

    async def listall(collection, *_args, **_kwargs):
        if collection == "stock":
            return stocks
        if collection == "stock_movements":
            return []
        raise AssertionError(f"Unexpected collection: {collection}")

    async def no_previous_deduction(*_args, **_kwargs):
        return None

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        stock_outgoing_deductions=SimpleNamespace(find_one=no_previous_deduction),
    ))

    preview = asyncio.run(server.preview_outgoing_deduction(
        server.StockOutgoingDeductionIn(
            report_date="2026-12-31",
            lines=[server.StockOutgoingDeductionLine(
                product="Candy 910x100",
                size="910 × 100",
                category="Standard",
                quantity=2,
            )],
        ),
        owner(),
    ))

    assert preview["manual_resolution_required"] is True
    assert preview["rows"][0]["stock_id"] is None
    assert {match["stock_id"] for match in preview["rows"][0]["matches"]} == {
        "simple-910", "candy-910",
    }


def test_outgoing_stock_confirm_refuses_conflicting_product_and_category(monkeypatch):
    stocks = [
        {"id": "simple-910", "product": "Simple", "size": "910x100", "opening": 10},
        {"id": "candy-910", "product": "Candy", "size": "910x100", "opening": 10},
    ]

    async def listall(collection, *_args, **_kwargs):
        assert collection == "stock"
        return stocks

    async def no_previous_deduction(*_args, **_kwargs):
        return None

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        stock_outgoing_deductions=SimpleNamespace(find_one=no_previous_deduction),
    ))

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.confirm_outgoing_deduction(
            server.StockOutgoingDeductionIn(
                report_date="2026-12-31",
                confirm=True,
                lines=[server.StockOutgoingDeductionLine(
                    product="Candy 910x100",
                    size="910 × 100",
                    category="Standard",
                    quantity=2,
                )],
            ),
            owner(),
        ))

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "MANUAL_PRODUCT_RESOLUTION_REQUIRED"


def test_outgoing_stock_shortage_saves_pcs_out_without_conflicting_upsert(monkeypatch):
    class DeductionCollection:
        async def find_one(self, *_args, **_kwargs):
            return None

        async def find_one_and_update(self, _query, update, **_kwargs):
            set_fields = set(update.get("$set", {}))
            insert_fields = set(update.get("$setOnInsert", {}))
            assert not set_fields.intersection(insert_fields)
            assert update["$set"]["company_id"] == server.DEFAULT_COMPANY_ID
            assert update["$setOnInsert"]["id"]
            return {"ok": True}

    class EmptyCollection:
        async def find_one(self, *_args, **_kwargs):
            return None

    stock = {
        "id": "stock-1",
        "product": "Simple",
        "size": "760x50",
        "opening": 0,
    }
    pcs_out_records = []

    async def listall(collection, *_args, **_kwargs):
        if collection == "stock":
            return [stock]
        if collection == "stock_movements":
            return []
        raise AssertionError(f"Unexpected collection: {collection}")

    async def insert(collection, data, **_kwargs):
        assert collection == "stock_pcs_out"
        record = dict(data)
        pcs_out_records.append(record)
        return record

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        stock_outgoing_deductions=DeductionCollection(),
        stock_movements=EmptyCollection(),
        stock_pcs_out=EmptyCollection(),
    ))
    monkeypatch.setattr(server, "insert", insert)

    result = asyncio.run(server.confirm_outgoing_deduction(
        server.StockOutgoingDeductionIn(
            report_date="2026-12-31",
            confirm=True,
            lines=[server.StockOutgoingDeductionLine(
                product="Simple",
                size="760x50",
                category="Simple",
                quantity=5,
            )],
        ),
        owner(),
    ))

    assert result["ok"] is True
    assert result["movement_ids"] == []
    assert len(result["pcs_out_records"]) == 1
    assert result["pcs_out_records"][0]["quantity"] == 5
    assert result["pcs_out_records"][0]["record_type"] == "automatic_stock_shortage"
    assert len(pcs_out_records) == 1


def test_outgoing_stock_deduction_recovers_after_partial_write_without_transactions(monkeypatch):
    class Collection:
        def __init__(self, key):
            self.key = key
            self.documents = []
            self.fail_first_upsert = key == "id"

        async def find_one(self, query, *_args, **_kwargs):
            return next(
                (record for record in self.documents if all(
                    record.get(key) == value for key, value in query.items()
                )),
                None,
            )

        async def find_one_and_update(self, query, update, **_kwargs):
            if self.fail_first_upsert:
                self.fail_first_upsert = False
                raise RuntimeError("simulated failure after stock movement")
            record = await self.find_one(query)
            if record is None:
                record = dict(update.get("$setOnInsert", {}))
                self.documents.append(record)
            record.update(update.get("$set", {}))
            return dict(record)

    deductions = Collection("id")
    movements = Collection("dedupe_key")
    pcs_out = Collection("id")
    stock = {
        "id": "stock-1",
        "product": "Simple",
        "size": "760x50",
        "opening": 10,
    }

    async def listall(collection, *_args, **_kwargs):
        if collection == "stock":
            return [stock]
        if collection == "stock_movements":
            return movements.documents
        raise AssertionError(f"Unexpected collection: {collection}")

    async def insert(collection, data, **_kwargs):
        target = movements if collection == "stock_movements" else pcs_out
        record = {
            **data,
            "id": data.get("id") or f"{collection}-{len(target.documents) + 1}",
            "created_at": "2026-12-31T12:00:00+00:00",
        }
        target.documents.append(record)
        return record

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    monkeypatch.setattr(server, "db", SimpleNamespace(
        stock_outgoing_deductions=deductions,
        stock_movements=movements,
        stock_pcs_out=pcs_out,
    ))
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "emit_workflow_event", lambda *_args, **_kwargs: asyncio.sleep(0))
    body = server.StockOutgoingDeductionIn(
        report_date="2026-12-31",
        confirm=True,
        lines=[server.StockOutgoingDeductionLine(
            product="Simple",
            size="760x50",
            category="Simple",
            quantity=5,
        )],
    )

    with pytest.raises(RuntimeError, match="simulated failure"):
        asyncio.run(server.confirm_outgoing_deduction(
            body,
            owner(),
        ))

    result = asyncio.run(server.confirm_outgoing_deduction(body, owner()))
    retry = asyncio.run(server.confirm_outgoing_deduction(body, owner()))

    assert result["ok"] is True
    assert result["movement_ids"] == ["stock_movements-1"]
    assert retry["movement_ids"] == []
    assert len(movements.documents) == 1
    assert movements.documents[0]["quantity"] == 5
    assert deductions.documents[0]["cumulative_quantity"] == 5
    assert server.apply_stock_movements(stock, movements.documents)["current"] == 5


def test_pcs_out_is_saved_to_the_selected_company_without_stock_movement(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    selected_company = "imraan-plastics"
    inserted = []

    async def find_one(*_args, **_kwargs):
        return None

    async def insert(collection, data):
        assert collection == "stock_pcs_out"
        assert server.active_company_id.get() == selected_company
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
    assert len(inserted) == 1
    assert inserted[0]["company_id"] == selected_company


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
    stored = {}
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
            server.DailyStockReconciliationIn(report_date=server.today_str(), counts=counts),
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
