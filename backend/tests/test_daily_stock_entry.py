import asyncio

import server


def test_daily_stock_entry_includes_printed_rows_and_current_stock():
    current_stock = {"id": "custom-stock", "product": "Custom Mattress", "size": "XL"}
    specs = server.daily_stock_count_specs([current_stock])
    by_identity = {
        server.daily_stock_identity_key(spec["product"], spec["size"]): spec
        for spec in specs
    }

    for product, size in (
        ("Simple", "760x50"),
        ("Ribbon Pink", "910x125"),
        ("Strong Boy", "1070x125"),
        ("Ribbon Black", "1070x150"),
        ("White Drum", "1000L"),
        ("Custom Mattress", "XL"),
    ):
        assert server.daily_stock_identity_key(product, size) in by_identity

    custom_spec = by_identity[server.daily_stock_identity_key("Custom Mattress", "XL")]
    assert custom_spec["records"] == [current_stock]


def test_daily_stock_entry_retains_separate_compile_and_manual_quantities():
    line = server.DailyStockCountLine(
        product="Simple",
        size="760x50",
        made_today=None,
        quantity=12,
    )
    assert line.made_today is None


def test_daily_stock_reconciliation_can_load_a_past_date(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "owner@example.com")
    requested_dates = []

    async def fake_reconciliation_data(report_date):
        requested_dates.append(report_date)
        return {"report_date": report_date, "rows": []}

    monkeypatch.setattr(server, "daily_stock_reconciliation_data", fake_reconciliation_data)
    owner = {
        "id": "owner-1",
        "email": "owner@example.com",
        "role": "owner",
        "_active_role": "owner",
        "company_id": server.DEFAULT_COMPANY_ID,
        "_active_company_id": server.DEFAULT_COMPANY_ID,
    }

    result = asyncio.run(
        server.get_daily_stock_reconciliation(owner, report_date="2026-12-29")
    )

    assert result == {"report_date": "2026-12-29", "rows": []}
    assert requested_dates == ["2026-12-29"]
