import asyncio
import pytest
from performance_report import (
    DEFAULT_OWNER_PROFIT_FORMULA_ID,
    OWNER_PROFIT_FORMULAS,
    REFERENCE_UNIT_COSTS,
    build_performance_report,
)
from types import SimpleNamespace

import server


def _report_inputs():
    financial = {
        "summary": {
            "total_invoices": 2590433,
            "sales_status": "available",
            "payments_received": 1994000,
            "payments_received_status": "available",
            "pending_payments": 2100000,
            "historical_outstanding_status": "available",
            "grv": 1846206,
            "grv_manual_review_count": 0,
            "stock_value_zone2": 1031567,
            "stock_value_zone2_status": "available",
            "expenses": 182803,
            "salaries": 105000,
        },
        "transactions": {
            "grvs": [
                {
                    "source_record": {
                        "is_chemical": False,
                        "items": [
                            {"product": "Fabric Roll Black", "accepted_quantity": 8},
                            {"product": "Fabric Roll Pink", "accepted_quantity": 10},
                            {"product": "Fabric Roll Simple", "accepted_quantity": 65},
                        ],
                    },
                },
                {
                    "source_record": {
                        "is_chemical": True,
                        "items": [
                            {
                                "product": "PPG", "unit": "KGR",
                                "accepted_quantity": 80, "container_count": 80,
                                "container_capacity": 210, "total_quantity": 16800,
                            },
                            {
                                "product": "TDI", "unit": "KGR",
                                "accepted_quantity": 250, "container_count": 250,
                                "container_capacity": 40, "total_quantity": 10000,
                            },
                            {"product": "MCL", "accepted_quantity": 270},
                            {"product": "AMINE", "accepted_quantity": 3224},
                            {"product": "SILICONE", "accepted_quantity": 150},
                            {"product": "BLUE PIGMENT", "accepted_quantity": 40},
                            {"product": "T9", "accepted_quantity": 120},
                        ],
                    },
                },
            ],
            "expenses": [
                {"category": "Home Expenses", "amount": 37087},
                {"category": "Factory", "amount": 57106},
                {"category": "Diesel", "amount": 80610},
                {"category": "Truck Repairs", "amount": 8000},
            ],
            "salaries": [{"amount": 105000}],
        },
    }
    company_items = [
        {"name": "Fabric Roll Black", "category": "Fabric", "total": 1},
        {"name": "Fabric Roll Pink", "category": "Fabric", "total": 7},
        {"name": "Fabric Roll Simple", "category": "Fabric", "total": 18},
        {"name": "Plastic", "category": "Plastic Roll", "unit": "Roll", "total": 0},
        {"name": "Glue", "category": "Glue", "unit": "kg", "total": 200},
    ]
    chemical_items = [
        {"chemical": "PPG", "available_quantity": 12720},
        {"chemical": "TDI", "available_quantity": 4250},
        {"chemical": "MCL", "available_quantity": 2267},
        {"chemical": "AMINE", "available_quantity": 50},
        {"chemical": "SILICONE", "available_quantity": 0},
        {"chemical": "BLUE PIGMENT", "available_quantity": 0},
        {"chemical": "T9", "available_quantity": 60},
        {"chemical": "GLUE", "available_quantity": 9999},
    ]
    return financial, company_items, chemical_items


def _arithmetic_audit_inputs():
    financial = {
        "summary": {
            "total_invoices": 10337.00,
            "sales_status": "available",
            "payments_received": 31642.00,
            "payments_received_status": "available",
            "pending_payments": 395405.00,
            "historical_outstanding_status": "available",
            "grv": 0,
            "grv_manual_review_count": 0,
            "stock_value_zone2": 886556.00,
            "stock_value_zone2_status": "available",
            "expenses": 1000.00,
            "salaries": 2408.35,
        },
        "transactions": {
            "grvs": [],
            "expenses": [{"category": "Other", "amount": 1000.00}],
            "salaries": [{"amount": 2408.35}],
        },
    }
    company_items = [
        {"name": "Fabric Roll Black", "category": "Fabric", "total": 1},
        {"name": "Fabric Roll Pink", "category": "Fabric", "total": 1},
        {"name": "Fabric Roll Simple", "category": "Fabric", "total": 1},
        {"name": "Plastic", "category": "Plastic Roll", "unit": "Roll", "total": 1},
        {"name": "Glue", "category": "Glue", "unit": "kg", "total": 0},
    ]
    chemical_items = [
        {"chemical": "PPG", "available_quantity": 0},
        {"chemical": "TDI", "available_quantity": 0},
        {"chemical": "MCL", "available_quantity": 0},
        {"chemical": "AMINE", "available_quantity": 5761.8},
        {"chemical": "T9", "available_quantity": 0},
        {"chemical": "GLUE", "available_quantity": 9999},
    ]
    return financial, company_items, chemical_items


def test_performance_report_matches_reference_calculations_and_fixed_costs():
    financial, company_items, chemical_items = _report_inputs()

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )

    assert report["reference_unit_costs"]["version"] == "reference-2026-12-30-v1"
    assert report["reference_unit_costs"]["unit_basis"] == {
        "fabric_per_roll": "roll",
        "chemicals_per_kg": "kg",
    }
    assert report["kpis"] == {
        "invoiced": 2590433.0,
        "payments_received": 1994000.0,
        "customer_outstanding": 2100000.0,
        "grv_value": 1846206.0,
        "stock_ready_to_sell": 1031567.0,
        "stock_ready_pcs": 5342.0,
        "remaining_chemical": 722535.3,
        "remaining_material": 52900.0,
        "company_inventory": 52900.0,
        "company_capital": 1807002.3,
    }
    assert report["expenses"]["total"] == 287803.0
    assert report["fabric"]["rows"][-1] == {
        "name": "Total Fabric",
        "received_rolls": 83.0,
        "available_rolls": 26.0,
        "received_value": 169250.0,
        "available_value": 52900.0,
        "unit_cost": None,
    }
    assert report["plastic"]["available_rolls"] == 0
    assert report["plastic"]["available_value"] == 0
    assert report["reconciliation"] == {
        "status": "pass",
        "live_fabric_value": 52900.0,
        "snapshot_fabric_value": 52900.0,
        "difference": 0.0,
    }
    assert report["chemicals"]["total_received_kg"] == 30604.0
    assert report["chemicals"]["total_received_value"] == 1216831.0
    assert report["chemicals"]["total_available_kg"] == 19547.0
    assert report["chemicals"]["total_available_value"] == 722535.3
    assert report["material_status"] == "available"
    assert report["kpis"]["remaining_material"] == 52900
    assert report["kpis"]["company_inventory"] == 52900
    assert report["kpis"]["company_capital"] == 1807002.3
    glue = next(row for row in report["chemicals"]["available"] if row["name"] == "GLUE")
    assert glue["unit_basis"] == "kg"
    assert glue["unit_cost"] == 40
    assert glue["value"] == 8000
    assert "R 40,00 per kg" in glue["unit_cost_note"]
    assert "R 1.000,00 per 25 kg unit" in glue["unit_cost_note"]
    assert report["profit"] == {
        "invoiced": 456424.0,
        "collected": -140009.0,
        "comprehensive_invoiced": 4397435.3,
        "comprehensive_collected": 1666993.3,
        "owner_profit": 4397435.3,
        "owner_expenses_excluding_wages": 182803.0,
        "owner_wages": 105000.0,
    }
    owner_components = report["owner_profit_formula"]["components"]
    assert next(item for item in owner_components if item["label"] == "TOTAL SALE") == {
        "label": "TOTAL SALE",
        "sign": "+",
        "value": 2590433.0,
    }
    assert next(item for item in owner_components if item["label"] == "REMAINING CHEMICAL") == {
        "label": "REMAINING CHEMICAL",
        "sign": "+",
        "value": 722535.3,
    }
    owner_check = next(
        check for check in report["audit"]["checks"]
        if check["label"].endswith("applies its selected formula")
    )
    assert owner_check["status"] == "pass"
    assert all(check["status"] == "pass" for check in report["audit"]["checks"])
    assert any("R 37.087,00" in note and "R 31.487,00" in note
               for note in report["notes"])
    assert any("R 40,00 per kg" in note and "R 1.000,00" in note for note in report["notes"])
    assert REFERENCE_UNIT_COSTS[0]["chemicals_per_kg"]["GLUE"] == 40


def test_performance_report_reconciles_requested_arithmetic_and_input_coverage():
    financial, company_items, chemical_items = _arithmetic_audit_inputs()

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 4368,
    )

    assert sum(
        report["reference_unit_costs"]["fabric_per_roll"][name]
        for name in ("Black", "Pink", "Simple")
    ) == 6050
    assert report["fabric"]["rows"][-1]["available_value"] == 6050
    assert report["chemicals"]["total_available_value"] == 144045
    assert report["plastic"]["available_value"] == 35
    assert report["kpis"]["remaining_material"] == 6085
    assert report["kpis"]["company_inventory"] == 6085
    assert report["kpis"]["company_capital"] == 1036686
    assert report["expenses"]["total"] == 3408.35
    expense_rows = {row["name"]: row["amount"] for row in report["expenses"]["rows"]}
    assert expense_rows["Wages"] == 2408.35
    assert expense_rows["Other Operating Expenses"] == 1000
    assert all(
        expense_rows[name] == 0
        for name in ("Home Expenses", "Factory", "Diesel", "Truck Repairs")
    )
    assert report["profit"]["invoiced"] == 6928.65
    assert report["profit"]["collected"] == 28233.65
    assert report["profit"]["comprehensive_invoiced"] == 1047023.0
    assert report["profit"]["comprehensive_collected"] == 1064919.65
    assert report["profit"]["owner_profit"] == 1047023.0

    selected_formula_values = {
        formula["id"]: formula["value"]
        for formula in (
            build_performance_report(
                financial, company_items, chemical_items,
                "2026-12-01", "2026-12-30", 4368,
                owner_profit_formula_id=formula_id,
            )["owner_profit_formula"]
            for formula_id in (
                "cash_basis_owner_profit",
                "zuny_1",
                "comprehensive_profit_2_invoiced",
            )
        )
    }
    assert selected_formula_values == {
        "cash_basis_owner_profit": 28233.65,
        "zuny_1": 6928.65,
        "comprehensive_profit_2_invoiced": 1047023.0,
    }

    chemicals = {
        row["name"]: row for row in report["chemicals"]["available"]
    }
    assert chemicals["AMINE"]["value"] == 144045
    assert chemicals["T9"]["value"] == 0
    assert chemicals["GLUE"]["value"] == 0
    warnings = "\n".join(report["audit"]["warnings"])
    assert "No current Chemicals inventory record" not in warnings
    assert "No current Company Inventory record was found for GLUE" not in warnings
    assert "GRV VALUE is R 0,00 for 2026-12-01 to 2026-12-30" in warnings
    assert "Chemicals Received is R 0,00 for 2026-12-01 to 2026-12-30" in warnings
    for category in ("Home Expenses", "Factory", "Diesel", "Truck Repairs"):
        assert f"{category} is R 0,00" in warnings
    assert any(
        check["label"] == (
            "Company Capital (Net / Reconciled) = Stock + Remaining Material + Remaining Chemical"
        )
        and check["status"] == "pass"
        for check in report["audit"]["checks"]
    )
    checks_by_label = {check["label"]: check for check in report["audit"]["checks"]}
    for label in (
        "Remaining Material = Non-chemical Company Inventory",
        "Company Capital (Net / Reconciled) = Stock + Remaining Material + Remaining Chemical",
        "Profit 1 = Invoiced Sales - GRV - Expenses",
        "Profit 1B = Payments - GRV - Expenses",
        "Profit 2 = Total Sale + Remaining Chemical + Company Inventory + Stock Value",
        "Profit 2B = Profit 1B + Stock + Remaining Chemical + Company Inventory",
        "Operating expense details match ERP expense total",
        "Calculated wage details match ERP salary total",
    ):
        assert checks_by_label[label]["status"] == "pass"
        assert checks_by_label[label]["difference"] == 0
    assert any(
        check["label"] == "Live fabric inventory vs. base report snapshot"
        and check["status"] == "warning"
        and check["difference"] == -46850
        for check in report["audit"]["checks"]
    )


def test_calculated_payroll_replaces_conflicting_wages_expense_in_owner_formula():
    financial, company_items, chemical_items = _arithmetic_audit_inputs()
    financial["summary"]["expenses"] = 46000
    financial["summary"]["salaries"] = 140000
    financial["transactions"]["expenses"] = [
        {"category": "Wages", "amount": 36000},
        {"category": "Factory", "amount": 10000},
    ]
    financial["transactions"]["salaries"] = [{"amount": 140000}]

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 4368,
    )

    expense_rows = {row["name"]: row["amount"] for row in report["expenses"]["rows"]}
    assert expense_rows["Wages"] == 140000
    assert report["expenses"]["total"] == 150000
    assert report["profit"]["owner_wages"] == 140000
    assert report["profit"]["owner_expenses_excluding_wages"] == 10000
    assert any("differ from calculated payroll" in warning for warning in report["audit"]["warnings"])


def test_performance_report_recalculates_all_selectable_owner_profit_formulas():
    financial, company_items, chemical_items = _report_inputs()
    expected = {
        "cash_basis_owner_profit": -140009.0,
        "zuny_1": 456424.0,
        "comprehensive_profit_2_invoiced": 4397435.3,
    }

    assert OWNER_PROFIT_FORMULAS[0]["id"] == DEFAULT_OWNER_PROFIT_FORMULA_ID
    formula_ids = {formula["id"] for formula in OWNER_PROFIT_FORMULAS}
    assert len(formula_ids) == 3
    assert "custom_owner_formula" not in formula_ids
    assert "owner_profit_no_double_count_net" not in formula_ids
    assert "comprehensive_profit_2b_collected" not in formula_ids
    for formula_id, owner_profit in expected.items():
        report = build_performance_report(
            financial,
            company_items,
            chemical_items,
            "2026-12-01",
            "2026-12-30",
            5342,
            owner_profit_formula_id=formula_id,
        )
        assert report["profit"]["owner_profit"] == owner_profit
        assert report["owner_profit_formula"]["id"] == formula_id
        if formula_id == "zuny_1":
            assert report["owner_profit_formula"]["name"] == "ZUNY.1"
            assert [
                (component["label"], component["sign"])
                for component in report["owner_profit_formula"]["components"]
            ] == [
                ("SENDING INVOICES", "+"),
                ("GRV", "-"),
                ("EXPENSES (EXCLUDING SALARIES)", "-"),
                ("SALARIES", "-"),
            ]

    with pytest.raises(ValueError, match="Unknown Owner Profit formula"):
        build_performance_report(
            financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
            owner_profit_formula_id="owner_profit_no_double_count_net",
        )


def test_performance_report_includes_live_plastic_in_remaining_material_and_profit():
    financial, company_items, chemical_items = _report_inputs()
    next(item for item in company_items if item["name"] == "Plastic")["total"] = 100

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )

    assert report["plastic"]["available_value"] == 3500
    assert report["kpis"]["remaining_material"] == 56400
    assert report["profit"]["comprehensive_invoiced"] == 4400935.3
    assert report["reconciliation"]["status"] == "pass"


def test_unpriced_nonchemical_inventory_stays_out_of_material_subtotal_and_is_flagged():
    financial, company_items, chemical_items = _report_inputs()
    company_items.append({
        "name": "Cotton Stock",
        "category": "Other",
        "total": 10,
        "unit_cost": None,
        "line_value": None,
    })

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )

    assert report["kpis"]["remaining_chemical"] == 722535.3
    assert report["kpis"]["remaining_material"] == 52900
    assert report["material_status"] == "partial"
    assert any("Cotton Stock has no confirmed unit cost" in warning
               for warning in report["audit"]["warnings"])


def test_performance_report_selects_reference_cost_version_by_effective_date():
    financial, company_items, chemical_items = _report_inputs()
    versions = [{
        "version": "reference-2027-01-01-v2",
        "valid_from": "2027-01-01",
        "currency": "ZAR",
        "fabric_per_roll": {
            "Black": 2200,
            "Pink": 2000,
            "Simple": 2050,
            "Plastic": 35,
        },
        "chemicals_per_kg": dict(REFERENCE_UNIT_COSTS[0]["chemicals_per_kg"]),
        "created_at": "2027-01-01T00:00:00+00:00",
    }]

    before_override = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342, versions,
    )
    after_override = build_performance_report(
        financial, company_items, chemical_items, "2027-01-01", "2027-01-31", 5342, versions,
    )

    assert before_override["reference_unit_costs"]["fabric_per_roll"]["Black"] == 2000
    assert after_override["reference_unit_costs"]["version"] == "reference-2027-01-01-v2"
    assert after_override["fabric"]["rows"][0]["available_value"] == 2200


def test_performance_report_marks_unavailable_erp_values_instead_of_zeroing_them():
    financial, company_items, chemical_items = _report_inputs()
    financial["summary"]["historical_outstanding_status"] = "incomplete"
    chemical_items = [item for item in chemical_items if item["chemical"] != "TDI"]

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )

    assert report["kpis"]["customer_outstanding"] is None
    assert report["profit"]["owner_profit"] == 4191310.3
    assert report["chemicals"]["available"][1]["quantity_kg"] is None
    assert report["chemicals"]["total_available_value"] is None
    assert report["kpis"]["remaining_chemical"] == 516410.3
    assert report["chemical_status"] == "partial"
    assert any("TDI" in warning for warning in report["audit"]["warnings"])
    assert any("Remaining Chemical is a partial subtotal" in warning for warning in report["audit"]["warnings"])


def test_performance_report_shows_priced_stock_subtotal_when_some_items_are_unpriced():
    financial, company_items, chemical_items = _report_inputs()
    financial["summary"]["stock_value_zone2"] = 500000
    financial["summary"]["stock_value_zone2_status"] = "incomplete"
    financial["summary"]["stock_value_zone2_unpriced_count"] = 2

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 4368,
    )

    assert report["kpis"]["stock_ready_to_sell"] == 500000
    assert any(
        "subtotal at confirmed selling prices" in warning and "2 stock item(s)" in warning
        for warning in report["audit"]["warnings"]
    )


def test_performance_report_shows_known_remaining_material_when_live_rows_are_missing():
    financial, company_items, chemical_items = _report_inputs()
    company_items = [item for item in company_items if item["name"] != "Plastic"]
    chemical_items = [item for item in chemical_items if item["chemical"] != "TDI"]

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 4368,
    )

    assert report["kpis"]["remaining_material"] == 52900
    assert report["material_status"] == "partial"
    assert any("partial subtotal" in warning for warning in report["audit"]["warnings"])
    assert any("TDI" in warning for warning in report["audit"]["warnings"])
    assert any("Plastic" in warning for warning in report["audit"]["warnings"])


def test_performance_report_flags_zero_period_values_and_missing_inventory_records():
    financial, _, _ = _report_inputs()
    financial["summary"]["grv"] = 0
    financial["summary"]["expenses"] = 0
    financial["summary"]["salaries"] = 0
    financial["transactions"]["grvs"] = []
    financial["transactions"]["expenses"] = []
    financial["transactions"]["salaries"] = []

    report = build_performance_report(
        financial, [], [], "2026-12-01", "2026-12-30", 0,
    )
    warnings = "\n".join(report["audit"]["warnings"])

    assert "GRV VALUE is R 0,00" in warnings
    assert "Chemicals Received is R 0,00" in warnings
    assert "Operating Expenses total is R 0,00" in warnings
    assert "Factory is R 0,00" in warnings
    assert "Company Inventory returned no stock records" in warnings
    assert "Chemicals inventory returned no stock records" in warnings
    assert "AMINE" in warnings and "T9" in warnings and "GLUE" in warnings


def test_performance_report_reads_glue_only_from_company_inventory_and_requires_kg():
    financial, company_items, chemical_items = _report_inputs()
    company_items[-1]["unit"] = "L"

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )
    glue = next(row for row in report["chemicals"]["available"] if row["name"] == "GLUE")

    assert glue["quantity_kg"] is None
    assert glue["value"] is None
    assert any("GLUE is in Company Inventory but not in kg (L)" in warning
               for warning in report["audit"]["warnings"])


def test_existing_reference_costs_get_explicit_unit_basis_metadata(monkeypatch):
    class ReferenceCosts:
        def __init__(self):
            self.document = {"version": REFERENCE_UNIT_COSTS[0]["version"]}

        async def find_one(self, *_args):
            return dict(self.document)

        async def update_one(self, _query, update):
            self.document.update(update["$set"])

    reference_costs = ReferenceCosts()
    monkeypatch.setattr(server, "db", SimpleNamespace(reference_unit_costs=reference_costs))

    baseline = asyncio.run(server.ensure_reference_unit_cost_baseline())

    assert baseline["unit_basis"] == {
        "fabric_per_roll": "roll",
        "chemicals_per_kg": "kg",
    }
    assert reference_costs.document["unit_basis"] == baseline["unit_basis"]


def test_fabric_and_chemical_aliases_resolve_to_canonical_inventory_items(monkeypatch):
    assert server._company_inventory_default_key({
        "name": "Black",
        "category": "Fabric Roll",
        "unit": "Roll",
    }) == "fabric_black"
    assert server.canonical_chemical_name("Methylene Chloride") == "MCL"

    chemical_item = {
        "id": "mcl-stock",
        "chemical": "MCL",
        "aliases": ["Methylene Chloride"],
        "capacity": 25,
        "unit": "kg",
        "container_type": "Barrel",
    }

    async def listall(collection, **_kwargs):
        assert collection == "chemical_inventory"
        return [chemical_item]

    monkeypatch.setattr(server, "listall", listall)
    collection, target = asyncio.run(server._raw_inventory_target({
        "product": "Methylene Chloride",
        "size": "25",
        "unit": "kg",
        "container_type": "Barrel",
    }, True, create=True))

    assert collection == "chemical_inventory"
    assert target["id"] == "mcl-stock"


def test_performance_report_classifies_inventory_rows_using_saved_aliases():
    financial, company_items, chemical_items = _report_inputs()
    company_items[0] = {
        "name": "Black",
        "category": "Raw Material",
        "aliases": ["Fabric Black"],
        "total": 1,
    }
    chemical_items[6] = {
        "chemical": "Catalyst",
        "aliases": ["T9 Catalyst"],
        "available_quantity": 60,
    }

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )

    black = next(row for row in report["fabric"]["rows"] if row["name"] == "Black")
    t9 = next(row for row in report["chemicals"]["available"] if row["name"] == "T9")
    assert black["available_rolls"] == 1
    assert t9["quantity_kg"] == 60
    assert not any("T9" in warning for warning in report["audit"]["warnings"])


def test_inventory_alias_models_trim_and_deduplicate_case_insensitively():
    company_item = server.CompanyInventoryIn(
        name="Fabric Black",
        category="Fabric Roll",
        unit="Roll",
        aliases=[" Black ", "black", "Fabric Roll Black"],
    )
    chemical_item = server.ChemicalInventoryIn(
        chemical="MCL",
        container_type="Barrel",
        capacity=25,
        unit="kg",
        aliases=["Methylene Chloride", " methylene chloride "],
    )

    assert company_item.aliases == ["Black", "Fabric Roll Black"]
    assert chemical_item.aliases == ["Methylene Chloride"]


def test_snapshot_comparison_only_compares_the_same_period_and_flags_variances(monkeypatch):
    saved_snapshot = {
        "id": "snapshot-1",
        "period_start": "2026-12-01",
        "period_end": "2026-12-30",
        "generated_at": "2026-12-30T09:00:00+00:00",
        "report": {
            "kpis": {
                "company_capital": 1000,
                "remaining_material": 500,
                "grv_value": 250,
            },
            "expenses": {"total": 125},
        },
    }

    class Snapshots:
        async def find_one(self, *_args, **_kwargs):
            return saved_snapshot

    monkeypatch.setattr(server, "db", SimpleNamespace(performance_report_snapshots=Snapshots()))
    report = {
        "period": {"start": "2026-12-01", "end": "2026-12-30"},
        "kpis": {
            "company_capital": 1015,
            "remaining_material": 500,
            "grv_value": 250,
        },
        "expenses": {"total": 125},
    }

    comparison = asyncio.run(server._performance_snapshot_comparison(report))
    assert comparison["status"] == "warning"
    assert comparison["differences"]["company_capital"] == 15
    assert comparison["differences"]["remaining_material"] == 0

    report["period"]["end"] = "2026-12-29"
    comparison = asyncio.run(server._performance_snapshot_comparison(report))
    assert comparison["status"] == "missing"
    assert comparison["differences"] == {}


def test_owner_profit_formula_setting_persists_per_user_with_audit_metadata(monkeypatch):
    class Settings:
        def __init__(self):
            self.documents = {}

        async def find_one(self, query, _projection):
            value = self.documents.get(query["id"])
            return dict(value) if value else None

        async def update_one(self, query, update, upsert):
            assert upsert is True
            value = self.documents.setdefault(
                query["id"], dict(update.get("$setOnInsert", {})),
            )
            value.update(update["$set"])

    settings = Settings()
    monkeypatch.setattr(server, "db", SimpleNamespace(report_settings=settings))
    monkeypatch.setattr(server, "_performance_report_access", lambda *_args: "superiqfoam")
    monkeypatch.setattr(server, "now_iso", lambda: "2026-12-30T10:00:00+00:00")
    user = {"id": "owner-1"}
    formula_id = "cash_basis_owner_profit"

    saved = asyncio.run(server.update_performance_report_settings(
        server.PerformanceReportFormulaSettingsIn(
            company_id="superiqfoam",
            owner_profit_formula_id=formula_id,
        ),
        user,
    ))
    loaded = asyncio.run(server.get_performance_report_settings(
        company_id="superiqfoam",
        user=user,
    ))
    another_user = asyncio.run(server.get_performance_report_settings(
        company_id="superiqfoam",
        user={"id": "owner-2"},
    ))

    assert saved["owner_profit_formula_id"] == formula_id
    assert saved["updated_by"] == "owner-1"
    assert saved["updated_at"] == "2026-12-30T10:00:00+00:00"
    assert loaded["owner_profit_formula_id"] == formula_id
    assert loaded["selected_formula"]["id"] == formula_id
    assert len(loaded["formulas"]) == 3
    assert another_user["owner_profit_formula_id"] == DEFAULT_OWNER_PROFIT_FORMULA_ID
    assert settings.documents["owner-profit-formula:owner-1"]["updated_by"] == "owner-1"


def test_owner_profit_formula_settings_reject_unknown_formula_ids():
    with pytest.raises(ValueError, match="Select a supported Owner Profit formula"):
        server.PerformanceReportFormulaSettingsIn(
            owner_profit_formula_id="not-a-formula",
        )


def test_removed_saved_owner_profit_formula_falls_back_to_default(monkeypatch):
    class Settings:
        async def find_one(self, *_args):
            return {
                "id": "owner-profit-formula:owner-1",
                "owner_profit_formula_id": "owner_profit_no_double_count_net",
            }

    monkeypatch.setattr(server, "db", SimpleNamespace(report_settings=Settings()))

    setting, formula_id = asyncio.run(server._load_performance_report_formula_setting({"id": "owner-1"}))

    assert setting["owner_profit_formula_id"] == "owner_profit_no_double_count_net"
    assert formula_id == DEFAULT_OWNER_PROFIT_FORMULA_ID


def test_pdf_export_snapshot_persists_the_full_report_and_reference_version(monkeypatch):
    stored = {}
    report = {
        "period": {"start": "2026-12-01", "end": "2026-12-30"},
        "generated_at": "2026-12-30T09:00:00+00:00",
        "as_at_date": "2026-12-30",
        "reference_unit_costs": {"version": "reference-2026-12-30-v1"},
        "kpis": {"company_capital": 1234},
    }

    monkeypatch.setattr(server, "_performance_report_access", lambda *_args: "superiqfoam")

    async def get_report(*_args):
        return report

    async def insert(collection, values):
        assert collection == "performance_report_snapshots"
        stored.update({"id": "snapshot-1", **values})
        return dict(stored)

    monkeypatch.setattr(server, "get_performance_report", get_report)
    monkeypatch.setattr(server, "insert", insert)

    result = asyncio.run(server.save_performance_report_snapshot(
        server.PerformanceReportSnapshotIn(
            start_date="2026-12-01",
            end_date="2026-12-30",
            company_id="superiqfoam",
        ),
        {"id": "owner-1"},
    ))

    assert result["id"] == "snapshot-1"
    assert stored["period_start"] == "2026-12-01"
    assert stored["period_end"] == "2026-12-30"
    assert stored["reference_cost_version"] == "reference-2026-12-30-v1"
    assert stored["report"] is report


def test_performance_report_works_without_mongodb_transaction_support(monkeypatch):
    async def command(_name):
        return {"ok": 1.0, "isWritablePrimary": True}

    async def reject_transaction():
        raise AssertionError("A standalone MongoDB deployment must not start a transaction")

    monkeypatch.setattr(
        server, "client",
        SimpleNamespace(admin=SimpleNamespace(command=command), start_session=reject_transaction),
    )
    monkeypatch.setattr(server, "financial_report_company", lambda *_args: "superiqfoam")

    async def financial_report(**_kwargs):
        return {
            "start": "2026-12-01",
            "end": "2026-12-30",
            "summary": {},
        }

    monkeypatch.setattr(server, "get_financial_report", financial_report)

    async def stock_value(*_args, **_kwargs):
        assert _kwargs["for_performance_report"] is True
        return {"value": 12345, "unpriced_count": 0, "status": "available"}, {}

    monkeypatch.setattr(server, "load_financial_stock_values", stock_value)
    monkeypatch.setattr(server, "require_company_inventory_access", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(server, "require_chemical_access", lambda *_args: None)
    class ReportSettings:
        async def find_one(self, *_args, **_kwargs):
            return {
                "owner_profit_formula_id": "cash_basis_owner_profit",
                "updated_by": "test-user",
                "updated_at": "2026-12-30T09:30:00+00:00",
            }

    monkeypatch.setattr(server, "db", SimpleNamespace(report_settings=ReportSettings()))

    async def inventory(**_kwargs):
        return []

    async def stock(**_kwargs):
        return [{"current": 0}]

    async def costs():
        return []

    monkeypatch.setattr(server, "get_company_inventory", inventory)
    monkeypatch.setattr(server, "get_chemical_inventory", inventory)
    monkeypatch.setattr(server, "get_stock", stock)
    monkeypatch.setattr(server, "list_reference_unit_cost_versions", costs)
    monkeypatch.setattr(
        server, "build_performance_report",
        lambda financial, *args: {
            "audit": {"status": "pass", "warnings": []},
            "stock_value_used": financial["summary"]["stock_value_zone2"],
            "period": {"start": "2026-12-01", "end": "2026-12-30"},
            "notes": [],
            "owner_profit_formula": {"id": args[-1]},
        },
    )
    async def no_previous_snapshot(_report):
        return {"status": "missing", "differences": {}}

    monkeypatch.setattr(server, "_performance_snapshot_comparison", no_previous_snapshot)

    report = asyncio.run(server.get_performance_report(
        start_date="2026-12-01",
        end_date="2026-12-30",
        company_id="superiqfoam",
        user={"id": "test-user"},
    ))

    assert report["inventory_snapshot"] == "non_atomic"
    assert report["audit"]["status"] == "warning"
    assert "without an atomic snapshot" in report["audit"]["warnings"][0]
    assert report["stock_value_used"] == 12345
    assert report["owner_profit_setting"] == {
        "owner_profit_formula_id": "cash_basis_owner_profit",
        "updated_by": "test-user",
        "updated_at": "2026-12-30T09:30:00+00:00",
    }
