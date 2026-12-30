from performance_report import REFERENCE_UNIT_COSTS, build_performance_report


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
    ]
    chemical_items = [
        {"chemical": "PPG", "available_quantity": 12720},
        {"chemical": "TDI", "available_quantity": 4250},
        {"chemical": "MCL", "available_quantity": 2267},
        {"chemical": "AMINE", "available_quantity": 50},
        {"chemical": "SILICONE", "available_quantity": 0},
        {"chemical": "BLUE PIGMENT", "available_quantity": 0},
        {"chemical": "T9", "available_quantity": 60},
        {"chemical": "GLUE", "available_quantity": 200},
    ]
    return financial, company_items, chemical_items


def test_performance_report_matches_reference_calculations_and_fixed_costs():
    financial, company_items, chemical_items = _report_inputs()

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )

    assert report["reference_unit_costs"]["version"] == "reference-2026-12-30-v1"
    assert report["kpis"] == {
        "invoiced": 2590433.0,
        "payments_received": 1994000.0,
        "customer_outstanding": 2100000.0,
        "grv_value": 1846206.0,
        "stock_ready_to_sell": 1031567.0,
        "stock_ready_pcs": 5342.0,
        "remaining_chemical": 722535.3,
        "remaining_material": 775435.3,
        "company_capital": 2529537.6,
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
    assert report["profit"] == {
        "invoiced": 456424.0,
        "collected": -140009.0,
        "comprehensive_invoiced": 2263426.3,
        "comprehensive_collected": 1666993.3,
    }
    assert all(check["status"] == "pass" for check in report["audit"]["checks"])
    assert any("R 37.087,00" in note and "R 31.487,00" in note
               for note in report["notes"])
    assert any("R 40,00/kg" in note for note in report["notes"])
    assert REFERENCE_UNIT_COSTS[0]["chemicals_per_kg"]["GLUE"] == 40


def test_performance_report_includes_live_plastic_in_remaining_material_and_profit():
    financial, company_items, chemical_items = _report_inputs()
    company_items[-1]["total"] = 100

    report = build_performance_report(
        financial, company_items, chemical_items, "2026-12-01", "2026-12-30", 5342,
    )

    assert report["plastic"]["available_value"] == 3500
    assert report["kpis"]["remaining_material"] == 778935.3
    assert report["profit"]["comprehensive_invoiced"] == 2266926.3
    assert report["reconciliation"]["status"] == "pass"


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
    assert report["chemicals"]["available"][1]["quantity_kg"] is None
    assert report["chemicals"]["total_available_value"] is None
    assert any("TDI" in warning for warning in report["audit"]["warnings"])
