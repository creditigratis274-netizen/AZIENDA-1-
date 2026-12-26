import asyncio
from io import BytesIO

from openpyxl import load_workbook
import pytest

from financial_excel import build_financial_intelligence_workbook
import server
from financial_excel import preview_financial_intelligence_workbook


def test_financial_workbook_exports_erp_summary_transactions_and_supplier_balances():
    content = build_financial_intelligence_workbook(
        {
            "company_id": "superiqfoam",
            "company_name": "SUPER IQ-FOAM",
            "start": "2026-12-01",
            "end": "2026-12-31",
            "generated_at": "2026-12-26T18:00:00+02:00",
            "summary": {
                "total_invoices": 1000,
                "actual_profit": 500,
                "owner_profit": 500,
                "profit_formula": "Owner-defined formula",
                "buying_transferred_to_grv_count": 1,
                "cogs": 250,
                "gross_profit": 750,
                "expenses": 100,
                "expenses_status": "available",
                "total_expenses": 275,
                "salaries": 150,
                "grv": 25,
            },
            "transactions": {
                "invoices": [
                    {
                        "id": "invoice-1",
                        "date": "2026-12-10",
                        "number": "INV-1",
                        "customer_name": '=HYPERLINK("https://example.com","click")',
                        "amount": 1000,
                        "source_record": {"private": "not an export column"},
                    }
                ],
                "grvs_manual_review": [
                    {
                        "id": "grv-1",
                        "received_date": "2026-12-12",
                        "grv_number": "GRV-1",
                        "manual_review_required": True,
                    }
                ],
            },
        },
        [{"name": "Supplier", "balance": 250, "balance_history": [{"id": "entry-1"}]}],
    )
    workbook = load_workbook(BytesIO(content), data_only=True)

    assert workbook.sheetnames == [
        "NEXUS Overview",
        "Summary",
        "Transactions",
        "Reconciliation",
        "Supplier Balances",
    ]
    assert workbook.active.title == "NEXUS Overview"
    assert workbook["NEXUS Overview"]["A1"].value == "NEXUS  |  FINANCIAL INTELLIGENCE"
    assert workbook["NEXUS Overview"]["A3"].value == (
        "SUPER IQ-FOAM   |   Reporting period: 2026-12-01  to  2026-12-31"
    )
    assert workbook["NEXUS Overview"]["A7"].value == 1000
    assert workbook["NEXUS Overview"]["D7"].value == 500
    assert workbook["NEXUS Overview"]["A16"].value == "TOTAL EXPENSES"
    assert workbook["NEXUS Overview"]["A17"].value == 100
    assert workbook["NEXUS Overview"]["D16"].value == "TOTAL GRV"
    assert workbook["NEXUS Overview"]["D17"].value == 25
    assert workbook["NEXUS Overview"]["G16"].value == "TOTAL SALARIES"
    assert workbook["NEXUS Overview"]["G17"].value == 150
    assert workbook["Summary"]["B2"].value == "SUPER IQ-FOAM"
    assert workbook["Summary"]["B9"].value == 1000
    assert workbook["Summary"]["B20"].value == 500
    assert workbook["Summary"]["A12"].value == "Total Expenses"
    assert workbook["Summary"]["B12"].value == 100
    assert workbook["Summary"]["A16"].value == "Total GRV"
    assert workbook["Summary"]["B16"].value == 25
    assert workbook["Summary"]["A14"].value == "Total Salaries"
    assert workbook["Summary"]["B14"].value == 150
    assert workbook["Summary"]["A17"].value == "OWNER PROFIT"
    assert workbook["Summary"]["B17"].value == 500
    assert workbook["Reconciliation"]["A6"].value == "Conventional operating profit"
    assert workbook["Transactions"]["A2"].value == "invoices"
    assert workbook["Transactions"]["C2"].value == "INV-1"
    assert workbook["Transactions"]["E2"].data_type == "s"
    assert workbook["Transactions"]["A3"].value == "grvs_manual_review"
    assert workbook["Transactions"]["I3"].value == "Manual review required"
    assert workbook["Supplier Balances"]["B2"].value == 250
    assert "private" not in [
        cell.value for row in workbook["Transactions"].iter_rows() for cell in row
    ]
    styled_workbook = load_workbook(BytesIO(content))
    assert styled_workbook.properties.creator == "NEXUS ERP"
    assert styled_workbook["Summary"]["A1"].fill.fgColor.rgb.endswith("1F3A2E")
    assert styled_workbook["Summary"]["A1"].font.bold
    assert styled_workbook["NEXUS Overview"]["A1"].font.name == "Georgia"
    assert styled_workbook["NEXUS Overview"]["A1"].fill.fgColor.rgb.endswith("1F3A2E")
    assert styled_workbook["Summary"].freeze_panes == "A2"
    assert styled_workbook["Summary"].oddHeader.center.text == "&BNEXUS | FINANCIAL INTELLIGENCE"
    assert styled_workbook["Summary"].page_setup.orientation == "landscape"
    assert styled_workbook["NEXUS Overview"].page_setup.fitToHeight == 1
    assert styled_workbook["NEXUS Overview"].print_area.endswith("$A$1:$I$25")
    assert styled_workbook["Transactions"]["H2"].number_format.startswith('"R"')
    assert styled_workbook["Supplier Balances"]["B2"].number_format.startswith('"R"')


def test_financial_export_uses_selected_company_for_supplier_balances(monkeypatch):
    async def fake_report(**kwargs):
        assert kwargs["company_id"] == "superiqfoam"
        return {
            "company_id": "superiqfoam",
            "company_name": "SUPER IQ-FOAM",
            "start": "2026-12-01",
            "end": "2026-12-31",
            "summary": {},
            "transactions": {},
        }

    async def fake_listall(collection, **kwargs):
        assert collection == "suppliers"
        assert server.active_company_id.get() == "superiqfoam"
        assert kwargs == {"sort": ("name", 1), "limit": None}
        return [{"name": "Selected company supplier", "balance": 100}]

    monkeypatch.setattr(server, "get_financial_report", fake_report)
    monkeypatch.setattr(server, "listall", fake_listall)
    response = asyncio.run(
        server.export_financial_report(
            period="monthly",
            value="2026-12",
            company_id="superiqfoam",
            user={},
        )
    )

    async def response_bytes():
        return b"".join([chunk async for chunk in response.body_iterator])

    content = asyncio.run(response_bytes())
    workbook = load_workbook(BytesIO(content), data_only=True)

    assert response.media_type == (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert response.headers["content-disposition"].endswith(
        'filename="financial-intelligence-2026-12-01-2026-12-31.xlsx"'
    )
    assert workbook["Supplier Balances"]["A2"].value == "Selected company supplier"


def test_incomplete_outstanding_balance_exports_known_subtotal_without_claiming_total():
    content = build_financial_intelligence_workbook(
        {
            "company_name": "SUPER IQ-FOAM",
            "summary": {
                "pending_payments": None,
                "pending_payments_known_subtotal": 725,
                "historical_outstanding_status": "incomplete",
                "historical_outstanding_unverified_count": 2,
            },
            "transactions": {},
        }
    )
    workbook = load_workbook(BytesIO(content), data_only=True)
    overview = workbook["NEXUS Overview"]

    assert overview["A11"].value == "KNOWN OUTSTANDING SUBTOTAL"
    assert overview["A12"].value == 725
    assert "2 Records Await Verification" in overview["A14"].value
    assert workbook["Reconciliation"]["B3"].value is None
    assert "Known subtotal: R 725.00" in workbook["Reconciliation"]["D3"].value


def test_financial_import_preview_validates_company_and_never_writes_to_erp(
    monkeypatch,
):
    content = build_financial_intelligence_workbook(
        {
            "company_id": "superiqfoam",
            "company_name": "SUPER IQ-FOAM",
            "start": "2026-12-01",
            "end": "2026-12-31",
            "summary": {},
            "transactions": {},
        }
    )
    monkeypatch.setattr(
        server, "financial_report_company", lambda user, company_id: company_id
    )

    preview = asyncio.run(
        server.preview_financial_report(
            file=server.UploadFile(filename="finance.xlsx", file=BytesIO(content)),
            company_id="superiqfoam",
            user={},
        )
    )

    assert preview["company_id"] == "superiqfoam"
    assert preview["write_mode"] == "preview_only"
    assert [sheet["name"] for sheet in preview["sheets"]] == [
        "Summary",
        "Transactions",
        "Reconciliation",
        "Supplier Balances",
    ]
    assert (
        preview_financial_intelligence_workbook(content)["period_start"] == "2026-12-01"
    )


def test_financial_import_preview_rejects_workbooks_for_another_company(monkeypatch):
    content = build_financial_intelligence_workbook(
        {
            "company_id": "another-company",
            "company_name": "Another Company",
            "summary": {},
            "transactions": {},
        }
    )
    monkeypatch.setattr(
        server,
        "financial_report_company",
        lambda user, company_id: "superiqfoam",
    )

    with pytest.raises(server.HTTPException) as error:
        asyncio.run(
            server.preview_financial_report(
                file=server.UploadFile(
                    filename="finance.xlsx",
                    file=BytesIO(content),
                ),
                company_id="superiqfoam",
                user={},
            )
        )

    assert error.value.status_code == 409
