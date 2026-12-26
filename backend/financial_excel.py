from io import BytesIO
from zipfile import BadZipFile, ZipFile
from xml.etree.ElementTree import ParseError

from openpyxl import Workbook, load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

HEADERS = {
    "summary": ("Measure", "Value", "Status"),
    "transactions": (
        "Type",
        "Date",
        "Reference",
        "Description",
        "Customer",
        "Supplier",
        "Category",
        "Amount",
        "Status",
    ),
    "reconciliation": ("Check", "Value", "Status", "Notes"),
    "suppliers": ("Supplier", "ERP Balance", "Balance History Entries"),
}
SHEET_HEADERS = {
    "Summary": HEADERS["summary"],
    "Transactions": HEADERS["transactions"],
    "Reconciliation": HEADERS["reconciliation"],
    "Supplier Balances": HEADERS["suppliers"],
}
PREVIEW_ROW_LIMIT = 20
MAX_UNCOMPRESSED_WORKBOOK_BYTES = 50 * 1024 * 1024
FOREST = "1F3A2E"
GOLD = "B59A62"
PAPER = "F7F4EC"
IVORY = "FFFDF8"
GRID = "E4DDCE"
INK = "303A32"
MUTED = "777768"
MONEY_FORMAT = '"R" #,##0.00;("R" #,##0.00);"-"'
PERCENT_FORMAT = '0.0"%"'


def _style_sheet(
    sheet,
    *,
    tab_color,
    money_columns=(),
    status_column=None,
    summary=False,
):
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    sheet.sheet_properties.tabColor = tab_color
    sheet.sheet_view.showGridLines = False
    sheet.sheet_view.zoomScale = 90
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.print_title_rows = "1:1"
    sheet.oddHeader.center.text = "&BNEXUS | FINANCIAL INTELLIGENCE"
    sheet.oddHeader.center.size = 12
    sheet.oddHeader.center.font = "Georgia,Bold"
    sheet.oddHeader.center.color = FOREST
    sheet.oddFooter.left.text = "NEXUS ERP | Internal financial report"
    sheet.oddFooter.right.text = "Page &[Page] of &[Pages]"
    sheet.oddFooter.left.color = MUTED
    sheet.oddFooter.right.color = MUTED
    sheet.page_margins.left = 0.3
    sheet.page_margins.right = 0.3
    sheet.page_margins.top = 0.55
    sheet.page_margins.bottom = 0.55
    sheet.row_dimensions[1].height = 28
    header_border = Border(bottom=Side(style="thin", color=GOLD))
    body_border = Border(bottom=Side(style="hair", color=GRID))
    wrap_columns = {
        "Summary": {1, 3},
        "Transactions": {1, 4, 5, 6, 7, 9},
        "Reconciliation": {1, 3, 4},
        "Supplier Balances": {1},
    }.get(sheet.title, {1})
    for cell in sheet[1]:
        cell.fill = PatternFill("solid", fgColor=FOREST)
        cell.font = Font(name="Aptos", color="FFFFFF", bold=True, size=10)
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        cell.border = header_border
    for row_index in range(2, sheet.max_row + 1):
        sheet.row_dimensions[row_index].height = (
            34 if sheet.title == "Transactions"
            else 40 if sheet.title == "Reconciliation"
            else 24
        )
        for cell in sheet[row_index]:
            cell.fill = PatternFill(
                "solid", fgColor=PAPER if row_index % 2 == 0 else IVORY,
            )
            cell.font = Font(name="Aptos", color=INK, size=10)
            cell.alignment = Alignment(
                vertical="center",
                wrap_text=cell.column in wrap_columns,
            )
            cell.border = body_border
        for column in money_columns:
            cell = sheet.cell(row=row_index, column=column)
            if isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool):
                cell.number_format = MONEY_FORMAT
                cell.alignment = Alignment(horizontal="right", vertical="center")
        if status_column:
            cell = sheet.cell(row=row_index, column=status_column)
            status = str(cell.value or "").casefold()
            if any(word in status for word in ("complete", "available", "applied", "erp source")):
                cell.fill = PatternFill("solid", fgColor="E8EEE7")
                cell.font = Font(name="Aptos", color="3E5B45", bold=True, size=9)
            elif any(word in status for word in ("review", "incomplete", "unavailable", "not tracked")):
                cell.fill = PatternFill("solid", fgColor="F2EBDD")
                cell.font = Font(name="Aptos", color="806A3F", bold=True, size=9)
    if summary:
        for row in range(2, sheet.max_row + 1):
            label = str(sheet.cell(row, 1).value or "")
            value = sheet.cell(row, 2)
            sheet.cell(row, 1).font = Font(name="Aptos", color=FOREST, bold=True, size=10)
            if label == "OWNER PROFIT Margin (%)" and isinstance(value.value, (int, float)):
                value.number_format = PERCENT_FORMAT
                value.alignment = Alignment(horizontal="right", vertical="center")
            if label == "OWNER PROFIT":
                for cell in sheet[row]:
                    cell.fill = PatternFill("solid", fgColor="E8EEE7")
                    cell.font = Font(name="Aptos", color="3E5B45", bold=True, size=10)
                if isinstance(value.value, (int, float)):
                    value.number_format = MONEY_FORMAT
    for index, cells in enumerate(sheet.columns, start=1):
        width = min(
            max(max((len(str(cell.value or "")) for cell in cells), default=0) + 2, 12),
            48,
        )
        sheet.column_dimensions[get_column_letter(index)].width = width
    if summary:
        sheet.column_dimensions["A"].width = 34
        sheet.column_dimensions["B"].width = 23
        sheet.column_dimensions["C"].width = 43
    elif sheet.title == "Transactions":
        for column, width in {
            "A": 24, "B": 14, "C": 20, "D": 38, "E": 28,
            "F": 28, "G": 22, "H": 18, "I": 26,
        }.items():
            sheet.column_dimensions[column].width = width
    elif sheet.title == "Reconciliation":
        sheet.column_dimensions["A"].width = 34
        sheet.column_dimensions["B"].width = 22
        sheet.column_dimensions["C"].width = 23
        sheet.column_dimensions["D"].width = 72
    if sheet.title == "Transactions" and sheet.max_row > 1:
        sheet.auto_filter.ref = f"A1:I{sheet.max_row}"


def _append_row(sheet, values):
    sheet.append(values)
    for cell in sheet[sheet.max_row]:
        if isinstance(cell.value, str):
            cell.data_type = "s"


def _merge_report_cell(sheet, cell_range, value, *, fill, font, alignment, border):
    cells = sheet[cell_range]
    min_col, min_row = cells[0][0].column, cells[0][0].row
    max_col, max_row = cells[-1][-1].column, cells[-1][-1].row
    for row in sheet.iter_rows(
        min_row=min_row, max_row=max_row, min_col=min_col, max_col=max_col,
    ):
        for cell in row:
            cell.fill = PatternFill("solid", fgColor=fill)
            cell.border = border
    sheet.merge_cells(cell_range)
    cell = sheet.cell(min_row, min_col)
    cell.value = value
    if isinstance(value, str):
        cell.data_type = "s"
    cell.font = font
    cell.alignment = alignment
    return cell


def _create_overview_sheet(workbook, report, summary, conventional_operating_profit):
    sheet = workbook.create_sheet("NEXUS Overview", 0)
    sheet.sheet_properties.tabColor = FOREST
    sheet.sheet_view.showGridLines = False
    sheet.sheet_view.zoomScale = 85
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 1
    sheet.page_margins.left = 0.3
    sheet.page_margins.right = 0.3
    sheet.page_margins.top = 0.45
    sheet.page_margins.bottom = 0.45
    sheet.oddFooter.left.text = "NEXUS ERP | Internal financial report"
    sheet.oddFooter.right.text = "Page &[Page] of &[Pages]"
    for column in range(1, 10):
        sheet.column_dimensions[get_column_letter(column)].width = 14

    white = IVORY
    border = Side(style="thin", color="DED5C2")
    sheet.row_dimensions[1].height = 25
    sheet.row_dimensions[2].height = 25
    _merge_report_cell(
        sheet,
        "A1:I2",
        "NEXUS  |  FINANCIAL INTELLIGENCE",
        fill=FOREST,
        font=Font(name="Georgia", size=22, color=white),
        alignment=Alignment(horizontal="left", vertical="center", indent=1),
        border=Border(bottom=Side(style="thin", color=GOLD)),
    )
    company = report.get("company_name") or report.get("company_id") or "Company"
    period = f"{report.get('start') or 'Period unavailable'}  to  {report.get('end') or 'Period unavailable'}"
    _merge_report_cell(
        sheet,
        "A3:I3",
        f"{company}   |   Reporting period: {period}",
        fill="EEE9DC",
        font=Font(name="Aptos", size=11, bold=True, color=FOREST),
        alignment=Alignment(horizontal="left", vertical="center", indent=1),
        border=Border(bottom=Side(style="thin", color="DED5C2")),
    )
    sheet.row_dimensions[3].height = 27
    generated_at = report.get("generated_at")
    _merge_report_cell(
        sheet,
        "A4:I4",
        f"Generated {generated_at or 'date unavailable'}  |  Currency: {report.get('currency') or 'ZAR'}",
        fill=white,
        font=Font(name="Aptos", size=9, color=MUTED),
        alignment=Alignment(horizontal="left", vertical="center", indent=1),
        border=Border(bottom=Side(style="hair", color="DED5C2")),
    )
    sheet.row_dimensions[4].height = 22

    outstanding_value = summary.get("pending_payments")
    outstanding_status = summary.get("historical_outstanding_status")
    outstanding_subtotal = summary.get("pending_payments_known_subtotal")
    if (
        outstanding_value is None
        and outstanding_status != "available"
        and outstanding_subtotal is not None
    ):
        unverified_count = summary.get("historical_outstanding_unverified_count")
        outstanding_card = (
            "KNOWN OUTSTANDING SUBTOTAL",
            outstanding_subtotal,
            (
                f"Incomplete - {unverified_count} records await verification"
                if unverified_count
                else "Incomplete - historical balance requires verification"
            ),
            "95794D",
            MONEY_FORMAT,
        )
    else:
        outstanding_card = (
            "OUTSTANDING BALANCES",
            outstanding_value,
            outstanding_status,
            "95794D",
            MONEY_FORMAT,
        )
    cards = (
        ("TOTAL SALES", summary.get("total_invoices"), summary.get("sales_status"), GOLD, MONEY_FORMAT),
        ("OWNER PROFIT", summary.get("owner_profit") if summary.get("owner_profit") is not None else summary.get("actual_profit", summary.get("owner_actual_profit", summary.get("final_profit"))), summary.get("profit_status"), "42614C", MONEY_FORMAT),
        ("OWNER PROFIT MARGIN", summary.get("owner_profit_margin"), "Official owner formula", "817044", PERCENT_FORMAT),
        outstanding_card,
        ("STOCK VALUE", summary.get("stock_value_zone2"), summary.get("stock_value_zone2_status"), "607661", MONEY_FORMAT),
        ("PAYMENTS RECEIVED", summary.get("payments_received"), summary.get("payments_received_status"), "77654D", MONEY_FORMAT),
        ("TOTAL EXPENSES", summary.get("expenses"), summary.get("expenses_status"), "95794D", MONEY_FORMAT),
        ("TOTAL GRV", summary.get("grv"), "ERP source", "77654D", MONEY_FORMAT),
        ("TOTAL SALARIES", summary.get("salaries"), "ERP calculation", "607661", MONEY_FORMAT),
    )
    card_columns = ((1, 3), (4, 6), (7, 9))
    card_rows = (6, 11, 16)
    for index, (label, value, status, accent, number_format) in enumerate(cards):
        top_row = card_rows[index // 3]
        first_col, last_col = card_columns[index % 3]
        card_border = Border(
            left=border,
            right=border,
            top=Side(style="thin", color=accent),
            bottom=border,
        )
        for row in range(top_row, top_row + 4):
            for col in range(first_col, last_col + 1):
                cell = sheet.cell(row, col)
                cell.fill = PatternFill("solid", fgColor=white)
                cell.border = card_border
        label_range = f"{get_column_letter(first_col)}{top_row}:{get_column_letter(last_col)}{top_row}"
        value_range = f"{get_column_letter(first_col)}{top_row + 1}:{get_column_letter(last_col)}{top_row + 2}"
        status_range = f"{get_column_letter(first_col)}{top_row + 3}:{get_column_letter(last_col)}{top_row + 3}"
        _merge_report_cell(
            sheet,
            label_range,
            label,
            fill=PAPER,
            font=Font(name="Aptos", size=9, bold=True, color="77694A"),
            alignment=Alignment(horizontal="left", vertical="center", indent=1),
            border=card_border,
        )
        value_cell = _merge_report_cell(
            sheet,
            value_range,
            value if value is not None else "Unavailable",
            fill=white,
            font=Font(name="Georgia", size=20, bold=True, color=accent),
            alignment=Alignment(horizontal="left", vertical="center", indent=1),
            border=card_border,
        )
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            value_cell.number_format = number_format
        _merge_report_cell(
            sheet,
            status_range,
            str(status or "Status unavailable").replace("_", " ").title(),
            fill=white,
            font=Font(name="Aptos", size=8, color=MUTED),
            alignment=Alignment(horizontal="left", vertical="center", indent=1),
            border=card_border,
        )
        sheet.row_dimensions[top_row].height = 21
        sheet.row_dimensions[top_row + 1].height = 22
        sheet.row_dimensions[top_row + 2].height = 22
        sheet.row_dimensions[top_row + 3].height = 18

    _merge_report_cell(
        sheet,
        "A21:I21",
        "REPORTING NOTES",
        fill=FOREST,
        font=Font(name="Georgia", size=11, color=white),
        alignment=Alignment(horizontal="left", vertical="center", indent=1),
        border=Border(bottom=Side(style="thin", color=GOLD)),
    )
    notes = (
        (
            "OWNER PROFIT",
            summary.get("profit_formula")
            or "OUTSTANDING BALANCES + PAYMENTS RECEIVED + STOCK VALUE - SALES - EXPENSES - GRV - SALARIES",
        ),
        (
            "Conventional operating profit",
            (
                f'R {conventional_operating_profit:,.2f}'
                if conventional_operating_profit is not None
                else "Unavailable: required historical cost inputs are incomplete."
            )
            + " | Sales - verified COGS - operating expenses - salaries.",
        ),
        (
            "Stock valuation",
            "Current confirmed selling-price basis; historical cost-basis inventory is not available.",
        ),
        (
            "Detailed schedules",
            "Use the Summary, Transactions, Reconciliation and Supplier Balances tabs for the supporting data.",
        ),
    )
    for row_index, (label, detail) in enumerate(notes, start=22):
        sheet.row_dimensions[row_index].height = 27
        _merge_report_cell(
            sheet,
            f"A{row_index}:C{row_index}",
            label,
            fill=PAPER if row_index % 2 else white,
            font=Font(name="Aptos", size=9, bold=True, color=FOREST),
            alignment=Alignment(vertical="center", indent=1),
            border=Border(bottom=Side(style="hair", color=GRID)),
        )
        _merge_report_cell(
            sheet,
            f"D{row_index}:I{row_index}",
            detail,
            fill=PAPER if row_index % 2 else white,
            font=Font(name="Aptos", size=9, color=INK),
            alignment=Alignment(vertical="center", wrap_text=True, indent=1),
            border=Border(bottom=Side(style="hair", color=GRID)),
        )
    sheet.print_area = "A1:I25"
    return sheet


def preview_financial_intelligence_workbook(content):
    try:
        with ZipFile(BytesIO(content)) as archive:
            uncompressed_size = sum(item.file_size for item in archive.infolist())
    except (BadZipFile, OSError) as error:
        raise ValueError("The file is not a readable .xlsx workbook.") from error
    if uncompressed_size > MAX_UNCOMPRESSED_WORKBOOK_BYTES:
        raise ValueError("Workbook expands beyond the 50 MB preview limit.")

    try:
        workbook = load_workbook(
            BytesIO(content),
            read_only=True,
            data_only=True,
            keep_links=False,
        )
    except (BadZipFile, InvalidFileException, OSError, ParseError, ValueError) as error:
        raise ValueError("The file is not a readable .xlsx workbook.") from error

    try:
        missing_sheets = set(SHEET_HEADERS) - set(workbook.sheetnames)
        if missing_sheets:
            raise ValueError(
                "Workbook is missing required sheets: "
                + ", ".join(sorted(missing_sheets))
            )
        sheets = []
        summary_values = {}
        for name, expected_headers in SHEET_HEADERS.items():
            worksheet = workbook[name]
            rows = worksheet.iter_rows(values_only=True)
            headers = next(rows, ())
            if tuple(headers) != expected_headers:
                raise ValueError(
                    f"The {name} sheet does not match the Financial Intelligence template."
                )
            preview_rows = []
            truncated = False
            for row in rows:
                if not any(value is not None for value in row):
                    continue
                if len(preview_rows) == PREVIEW_ROW_LIMIT:
                    truncated = True
                    break
                normalized_row = list(row[: len(expected_headers)])
                preview_rows.append(normalized_row)
            if name == "Summary":
                summary_values = {
                    row[0]: row[1]
                    for row in preview_rows
                    if len(row) >= 2 and isinstance(row[0], str)
                }
            sheets.append(
                {
                    "name": name,
                    "columns": list(expected_headers),
                    "preview_rows": preview_rows,
                    "rows_previewed": len(preview_rows),
                    "truncated": truncated,
                }
            )
        company_id = summary_values.get("Company ID")
        if not isinstance(company_id, str) or not company_id:
            raise ValueError("The Summary sheet must include a Company ID.")
        return {
            "company_id": company_id,
            "company_name": summary_values.get("Company"),
            "period_start": summary_values.get("Period Start"),
            "period_end": summary_values.get("Period End"),
            "sheets": sheets,
            "write_mode": "preview_only",
        }
    finally:
        workbook.close()


def build_financial_intelligence_workbook(report, suppliers=()):
    summary = report.get("summary") or {}
    operating_inputs = (
        summary.get("total_invoices"),
        summary.get("cogs"),
        summary.get("expenses"),
        summary.get("salaries"),
    )
    conventional_operating_profit = (
        round(
            float(operating_inputs[0])
            - float(operating_inputs[1])
            - float(operating_inputs[2])
            - float(operating_inputs[3]),
            2,
        )
        if all(
            isinstance(value, (int, float)) and not isinstance(value, bool)
            for value in operating_inputs
        )
        else None
    )
    workbook = Workbook()
    company_name = report.get("company_name") or report.get("company_id") or "Company"
    period_start = report.get("start") or ""
    period_end = report.get("end") or ""
    workbook.properties.creator = "NEXUS ERP"
    workbook.properties.title = f"Financial Intelligence | {company_name}"
    workbook.properties.subject = f"Financial report {period_start} to {period_end}"
    workbook.properties.description = (
        "ERP financial report with transaction details and reconciliation checks."
    )
    summary_sheet = workbook.active
    summary_sheet.title = "Summary"
    _append_row(summary_sheet, HEADERS["summary"])
    summary_values = [
        (
            "Company",
            report.get("company_name") or report.get("company_id"),
            "ERP source",
        ),
        ("Company ID", report.get("company_id"), "ERP source"),
        ("Period Start", report.get("start"), "ERP source"),
        ("Period End", report.get("end"), "ERP source"),
        ("Generated At", report.get("generated_at"), "ERP source"),
        ("Currency", report.get("currency") or "ZAR", "ERP source"),
        (
            "Stock Value at Selling Price",
            summary.get("stock_value_zone2"),
            summary.get("stock_value_zone2_status"),
        ),
        ("Total Sales", summary.get("total_invoices"), summary.get("sales_status")),
        (
            "Outstanding Balances",
            summary.get("pending_payments"),
            summary.get("historical_outstanding_status"),
        ),
        (
            "Payments Received",
            summary.get("payments_received"),
            summary.get("payments_received_status"),
        ),
        ("Total Expenses", summary.get("expenses"), summary.get("expenses_status")),
        ("Combined Deductions (Expenses + GRV + Salaries)", summary.get("total_expenses"), "ERP calculation"),
        ("Total Salaries", summary.get("salaries"), "ERP calculation"),
        ("Buyings not transferred to GRV", summary.get("buyings"), "ERP source"),
        ("Total GRV", summary.get("grv"), "ERP source"),
        ("OWNER PROFIT", summary.get("owner_profit") if summary.get("owner_profit") is not None else summary.get("actual_profit", summary.get("owner_actual_profit", summary.get("final_profit"))), summary.get("profit_status")),
        ("OWNER PROFIT Margin (%)", summary.get("owner_profit_margin"), "Official owner formula"),
        (
            "Gross Profit (Sales - COGS)",
            summary.get("gross_profit"),
            "Unavailable if historical costs are incomplete",
        ),
        (
            "Conventional Operating Profit",
            conventional_operating_profit,
            "Sales - COGS - Operating Expenses - Salaries",
        ),
        (
            "Verified COGS",
            summary.get("cogs"),
            "Unavailable if historical costs are incomplete",
        ),
    ]
    for row in summary_values:
        _append_row(summary_sheet, row)
    summary_money_measures = {
        "Stock Value at Selling Price",
        "Total Sales",
        "Outstanding Balances",
        "Payments Received",
        "Total Expenses",
        "Combined Deductions (Expenses + GRV + Salaries)",
        "Total Salaries",
        "Buyings not transferred to GRV",
        "Total GRV",
        "OWNER PROFIT",
        "Gross Profit (Sales - COGS)",
        "Conventional Operating Profit",
        "Verified COGS",
    }
    for row_index in range(2, summary_sheet.max_row + 1):
        measure = summary_sheet.cell(row=row_index, column=1).value
        if measure in summary_money_measures:
            value_cell = summary_sheet.cell(row=row_index, column=2)
            if isinstance(value_cell.value, (int, float)) and not isinstance(value_cell.value, bool):
                value_cell.number_format = MONEY_FORMAT
    _style_sheet(
        summary_sheet,
        tab_color="526D58",
        status_column=3,
        summary=True,
    )

    transactions_sheet = workbook.create_sheet("Transactions")
    _append_row(transactions_sheet, HEADERS["transactions"])
    for kind, records in (report.get("transactions") or {}).items():
        if not isinstance(records, list):
            continue
        for record in records:
            _append_row(
                transactions_sheet,
                (
                    kind,
                    record.get("date") or record.get("received_date"),
                    record.get("number")
                    or record.get("grv_number")
                    or record.get("reference"),
                    record.get("description") or record.get("notes"),
                    record.get("customer_name"),
                    record.get("supplier") or record.get("supplier_name"),
                    record.get("category") or kind,
                    record.get("amount"),
                    record.get("status")
                    or (
                        "Manual review required"
                        if record.get("manual_review_required")
                        else ""
                    ),
                ),
            )
    _style_sheet(
        transactions_sheet,
        tab_color="87916F",
        money_columns=(8,),
        status_column=9,
    )

    reconciliation_sheet = workbook.create_sheet("Reconciliation")
    _append_row(reconciliation_sheet, HEADERS["reconciliation"])
    for check, value, status, notes in (
        (
            "OWNER PROFIT formula",
            summary.get("owner_profit") if summary.get("owner_profit") is not None else summary.get("actual_profit", summary.get("owner_actual_profit", summary.get("final_profit"))),
            summary.get("sales_status"),
            summary.get("profit_formula"),
        ),
        (
            "Outstanding balance history",
            summary.get("pending_payments"),
            summary.get("historical_outstanding_status"),
            (
                f"Known subtotal: R {summary['pending_payments_known_subtotal']:,.2f}. "
                f"{summary.get('historical_outstanding_unverified_count', 0)} "
                f"record(s) require verification. "
                f"{summary.get('overlap_note') or ''}"
                if summary.get("historical_outstanding_status") != "available"
                and summary.get("pending_payments_known_subtotal") is not None
                else summary.get("overlap_note")
            ),
        ),
        (
            "Current stock valuation",
            summary.get("stock_value_zone2"),
            summary.get("stock_value_zone2_status"),
            "Current confirmed selling-price basis; historical cost basis is not reported.",
        ),
        (
            "Historical COGS",
            summary.get("cogs"),
            "complete" if summary.get("cogs") is not None else "incomplete",
            "COGS is not deducted a second time in owner-defined profit.",
        ),
        (
            "Conventional operating profit",
            conventional_operating_profit,
            "complete" if conventional_operating_profit is not None else "incomplete",
            "Sales - verified COGS - operating expenses - salaries.",
        ),
        (
            "GRV manual review count",
            summary.get("grv_manual_review_count"),
            "review required" if summary.get("grv_manual_review_count") else "complete",
            "Confirmed GRVs without a valid official total require review.",
        ),
        (
            "Buying/GRV duplicate prevention",
            summary.get("buying_transferred_to_grv_count"),
            "applied",
            "Buyings linked to confirmed GRVs are excluded from Buying totals.",
        ),
        (
            "Supplier payment ledger",
            None,
            "not tracked",
            "Supplier balance adjustments are not treated as payment records.",
        ),
    ):
        _append_row(reconciliation_sheet, (check, value, status, notes))
    _style_sheet(
        reconciliation_sheet,
        tab_color=GOLD,
        status_column=3,
    )

    suppliers_sheet = workbook.create_sheet("Supplier Balances")
    _append_row(suppliers_sheet, HEADERS["suppliers"])
    for supplier in suppliers:
        _append_row(
            suppliers_sheet,
            (
                supplier.get("name"),
                supplier.get("balance", 0),
                len(supplier.get("balance_history") or []),
            ),
        )
    _style_sheet(
        suppliers_sheet,
        tab_color="77654D",
        money_columns=(2,),
    )
    _create_overview_sheet(
        workbook, report, summary, conventional_operating_profit,
    )

    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()
