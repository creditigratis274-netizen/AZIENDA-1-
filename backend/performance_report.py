from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re


CENT = Decimal("0.01")
ZERO = Decimal("0")
REFERENCE_UNIT_COSTS = (
    {
        "version": "reference-2026-12-30-v1",
        "valid_from": "2026-01-01",
        "currency": "ZAR",
        "unit_basis": {
            "fabric_per_roll": "roll",
            "chemicals_per_kg": "kg",
        },
        "fabric_per_roll": {
            "Black": Decimal("2000.00"),
            "Pink": Decimal("2000.00"),
            "Simple": Decimal("2050.00"),
            "Plastic": Decimal("35.00"),
        },
        "chemicals_per_kg": {
            "PPG": Decimal("37.15"),
            "TDI": Decimal("48.50"),
            "MCL": Decimal("14.90"),
            "AMINE": Decimal("25.00"),
            "SILICONE": Decimal("102.00"),
            "BLUE PIGMENT": Decimal("153.00"),
            "T9": Decimal("13.90"),
            "GLUE": Decimal("40.00"),
        },
    },
)

CHEMICAL_ALIASES = {
    "PPG": {"PPG", "POLYPROPYLENE GLYCOL"},
    "TDI": {"TDI", "TOLUENE DIISOCYANATE"},
    "MCL": {"MCL", "METHYLENE CHLORIDE"},
    "AMINE": {"AMINE", "AMINE RESIN"},
    "SILICONE": {"SILICONE"},
    "BLUE PIGMENT": {"BLUE PIGMENT", "PIGMENT BLUE"},
    "T9": {"T9", "T9 CATALYST"},
    "GLUE": {"GLUE", "ADHESIVE"},
}
FABRIC_NAMES = ("Black", "Pink", "Simple")
AVAILABLE_CHEMICAL_NAMES = ("PPG", "TDI", "MCL", "AMINE", "T9", "GLUE")
EXPENSE_CATEGORIES = {
    "Home Expenses": {"HOME", "HOME EXPENSE", "HOME EXPENSES"},
    "Factory": {"FACTORY", "FACTORY EXPENSE", "FACTORY EXPENSES"},
    "Diesel": {"DIESEL", "FUEL"},
    "Wages": {"WAGE", "WAGES", "SALARY", "SALARIES", "PAYROLL"},
    "Truck Repairs": {"TRUCK REPAIR", "TRUCK REPAIRS", "VEHICLE REPAIR", "VEHICLE REPAIRS"},
}
REFERENCE_SAMPLE = {
    "invoiced": Decimal("2590433.00"),
    "payments": Decimal("1994000.00"),
    "grv": Decimal("1846206.00"),
    "expenses": Decimal("287803.00"),
    "stock": Decimal("1031567.00"),
    "remaining_chemicals": Decimal("722535.30"),
    "remaining_material": Decimal("775435.30"),
    "available_fabric": Decimal("52900.00"),
}

DEFAULT_OWNER_PROFIT_FORMULA_ID = "custom_owner_formula"
OWNER_PROFIT_FORMULAS = (
    {
        "id": DEFAULT_OWNER_PROFIT_FORMULA_ID,
        "name": "Custom Owner Formula",
        "expression": (
            "CUSTOMER OUTSTANDING + PAYMENTS RECEIVED + STOCK READY TO SELL + COMPANY CAPITAL "
            "+ SENDING INVOICE - (Total Expenses - Wages) - GRV VALUE - Wages"
        ),
        "terms": (
            ("CUSTOMER OUTSTANDING", "customer_outstanding", 1),
            ("PAYMENTS RECEIVED", "payments_received", 1),
            ("STOCK READY TO SELL", "stock_ready_to_sell", 1),
            ("COMPANY CAPITAL", "company_capital", 1),
            ("SENDING INVOICE", "invoiced", 1),
            ("EXPENSES (EXCLUDING WAGES)", "expenses_excluding_wages", -1),
            ("GRV VALUE", "grv_value", -1),
            ("WAGES", "wages", -1),
        ),
    },
    {
        "id": "owner_profit_no_double_count_net",
        "name": "Owner Profit (No Double Count - Net)",
        "expression": (
            "CUSTOMER OUTSTANDING + PAYMENTS RECEIVED + STOCK READY TO SELL "
            "+ (COMPANY CAPITAL_net - STOCK READY TO SELL) - SENDING INVOICE "
            "- Total Expenses - GRV VALUE"
        ),
        "terms": (
            ("CUSTOMER OUTSTANDING", "customer_outstanding", 1),
            ("PAYMENTS RECEIVED", "payments_received", 1),
            ("STOCK READY TO SELL", "stock_ready_to_sell", 1),
            ("COMPANY CAPITAL_net", "company_capital", 1),
            ("STOCK READY TO SELL (netted from capital)", "stock_ready_to_sell", -1),
            ("SENDING INVOICE", "invoiced", -1),
            ("TOTAL EXPENSES", "total_expenses", -1),
            ("GRV VALUE", "grv_value", -1),
        ),
    },
    {
        "id": "cash_basis_owner_profit",
        "name": "Cash-Basis Owner Profit",
        "expression": "PAYMENTS RECEIVED - GRV VALUE - Total Expenses",
        "terms": (
            ("PAYMENTS RECEIVED", "payments_received", 1),
            ("GRV VALUE", "grv_value", -1),
            ("TOTAL EXPENSES", "total_expenses", -1),
        ),
    },
    {
        "id": "comprehensive_profit_2_invoiced",
        "name": "Comprehensive Profit 2 (Invoiced)",
        "expression": (
            "SENDING INVOICE + STOCK READY TO SELL + REMAINING MATERIAL "
            "- GRV VALUE - Total Expenses"
        ),
        "terms": (
            ("SENDING INVOICE", "invoiced", 1),
            ("STOCK READY TO SELL", "stock_ready_to_sell", 1),
            ("REMAINING MATERIAL", "remaining_material", 1),
            ("GRV VALUE", "grv_value", -1),
            ("TOTAL EXPENSES", "total_expenses", -1),
        ),
    },
    {
        "id": "comprehensive_profit_2b_collected",
        "name": "Comprehensive Profit 2B (Collected)",
        "expression": (
            "PAYMENTS RECEIVED + STOCK READY TO SELL + REMAINING MATERIAL "
            "- GRV VALUE - Total Expenses"
        ),
        "terms": (
            ("PAYMENTS RECEIVED", "payments_received", 1),
            ("STOCK READY TO SELL", "stock_ready_to_sell", 1),
            ("REMAINING MATERIAL", "remaining_material", 1),
            ("GRV VALUE", "grv_value", -1),
            ("TOTAL EXPENSES", "total_expenses", -1),
        ),
    },
)


def _decimal(value):
    if value is None or value == "":
        return None
    try:
        result = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return None
    return result if result.is_finite() else None


def _round(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP) if value is not None else None


def _json_number(value):
    return float(_round(value)) if value is not None else None


def _format_zar(value):
    rounded = _round(value)
    if rounded is None:
        return "Unavailable"
    formatted = f"{abs(rounded):,.2f}"
    formatted = formatted.replace(",", "\0").replace(".", ",").replace("\0", ".")
    return f"- R {formatted}" if rounded < ZERO else f"R {formatted}"


def _label(value):
    return " ".join(re.findall(r"[A-Z0-9]+", str(value or "").upper()))


def _report_amount(summary, key):
    return _decimal((summary or {}).get(key))


def calculate_owner_profit_formula(formula_id, values):
    selected_id = formula_id or DEFAULT_OWNER_PROFIT_FORMULA_ID
    formula = next(
        (item for item in OWNER_PROFIT_FORMULAS if item["id"] == selected_id),
        None,
    )
    if formula is None:
        raise ValueError(f"Unknown Owner Profit formula: {selected_id}")
    terms = [
        {
            "label": label,
            "sign": "+" if sign > 0 else "-",
            "value": _json_number(values.get(key)),
        }
        for label, key, sign in formula["terms"]
    ]
    amounts = [
        _decimal(values.get(key))
        for _label_value, key, _sign in formula["terms"]
    ]
    result = (
        _round(sum(
            (amount * sign for amount, (_label_value, _key, sign) in zip(amounts, formula["terms"])),
            ZERO,
        ))
        if all(amount is not None for amount in amounts)
        else None
    )
    return {
        "id": formula["id"],
        "name": formula["name"],
        "expression": formula["expression"],
        "components": terms,
        "value": _json_number(result),
    }


def _first_quantity(row, fields):
    for field in fields:
        value = _decimal(row.get(field))
        if value is not None:
            return value
    return None


def _is_kilogram_unit(value):
    return _label(value) in {"KG", "KGS", "KGR", "KILOGRAM", "KILOGRAMS"}


def _chemical_received_quantity(line):
    total_quantity = _decimal(line.get("total_quantity"))
    if total_quantity is not None and total_quantity > ZERO:
        return total_quantity
    unit = _label(line.get("unit"))
    if unit in {"KG", "KGS", "KGR", "KILOGRAM", "KILOGRAMS"}:
        accepted = _first_quantity(line, ("accepted_quantity", "actual_received_quantity"))
        count = _decimal(line.get("container_count")) or accepted
        capacity = _decimal(line.get("container_capacity")) or _decimal(line.get("size"))
        if count is not None and capacity is not None and capacity > ZERO:
            return count * capacity
    return _first_quantity(
        line, ("accepted_quantity", "actual_received_quantity", "received_quantity"),
    )


def _classify_chemical(row):
    aliases = row.get("aliases") or []
    if not isinstance(aliases, (list, tuple, set)):
        aliases = [aliases]
    text = _label(" ".join([
        *(str(row.get(field) or "") for field in (
            "chemical", "name", "product", "category", "description",
        )),
        *(str(alias or "") for alias in aliases),
    ]))
    for chemical, aliases in CHEMICAL_ALIASES.items():
        if any(_label(alias) in text for alias in aliases):
            return chemical
    return None


def canonical_chemical_name(value, aliases=None):
    return _classify_chemical({"chemical": value, "aliases": aliases or []})


def _classify_fabric(row):
    aliases = row.get("aliases") or []
    if not isinstance(aliases, (list, tuple, set)):
        aliases = [aliases]
    text = _label(" ".join([
        *(str(row.get(field) or "") for field in (
            "name", "product", "category", "description", "size",
        )),
        *(str(alias or "") for alias in aliases),
    ]))
    if not any(token in text for token in ("FABRIC", "FABBRIC", "CLOTH")):
        return None
    if "PLASTIC" in text:
        return None
    if "BLACK" in text:
        return "Black"
    if "PINK" in text:
        return "Pink"
    if "SIMPLE" in text and any(token in text for token in ("FABRIC", "FABBRIC", "CLOTH")):
        return "Simple"
    if any(token in text for token in ("FABRIC", "FABBRIC", "CLOTH")):
        return "Simple"
    return None


def _classify_plastic(row):
    name = _label(row.get("name") or row.get("product"))
    category = _label(row.get("category"))
    return "Plastic" if (
        "PLASTIC ROLL" in name
        or name in {"PLASTIC", "PLASTIC ROLLS"}
        or "PLASTIC ROLL" in category
    ) else None


def resolve_reference_cost_version(end_date, configured_versions=None):
    versions = list(REFERENCE_UNIT_COSTS)
    if configured_versions:
        versions.extend(configured_versions)
    valid_versions = [
        version for version in versions
        if str(version.get("valid_from") or "") <= end_date
    ]
    selected = max(
        valid_versions,
        key=lambda version: (
            str(version.get("valid_from") or ""),
            str(version.get("created_at") or ""),
            str(version.get("version") or ""),
        ),
    ) if valid_versions else min(
        versions,
        key=lambda version: str(version.get("valid_from") or ""),
    )
    if not selected.get("unit_basis"):
        return {
            **selected,
            "unit_basis": dict(REFERENCE_UNIT_COSTS[0]["unit_basis"]),
        }
    return selected


def _chemical_received(grv_rows, costs, warnings):
    totals = {name: ZERO for name in costs}
    incomplete = set()
    for grv_row in grv_rows or []:
        source = grv_row.get("source_record") or {}
        if source.get("is_chemical") is False:
            continue
        for line in source.get("items") or []:
            name = _classify_chemical(line)
            if name not in totals:
                continue
            quantity = _chemical_received_quantity(line)
            if quantity is None:
                warnings.append(f"A confirmed GRV chemical line for {name} has no accepted quantity.")
                incomplete.add(name)
                continue
            totals[name] += quantity
    return [
        {
            "name": name,
            "quantity_kg": _json_number(totals[name]) if name not in incomplete else None,
            "unit_cost": _json_number(costs[name]),
            "value": _json_number(totals[name] * costs[name]) if name not in incomplete else None,
        }
        for name in costs if name != "GLUE"
    ]


def _fabric_received(grv_rows, costs, warnings):
    totals = {name: ZERO for name in FABRIC_NAMES}
    incomplete = set()
    for grv_row in grv_rows or []:
        source = grv_row.get("source_record") or {}
        if source.get("is_chemical") is True:
            continue
        for line in source.get("items") or []:
            name = _classify_fabric(line)
            if name not in totals:
                continue
            quantity = _first_quantity(
                line, ("accepted_quantity", "actual_received_quantity", "received_quantity"),
            )
            if quantity is None:
                warnings.append(f"A confirmed GRV fabric line for {name} has no accepted quantity.")
                incomplete.add(name)
                continue
            totals[name] += quantity
    return totals, incomplete


def _available_chemicals(chemical_items, company_items, costs, warnings):
    quantities = {name: ZERO for name in AVAILABLE_CHEMICAL_NAMES}
    seen = set()
    for row in chemical_items or []:
        if row.get("migrated_to_company_inventory"):
            continue
        name = _classify_chemical(row)
        if name not in quantities or name == "GLUE":
            continue
        quantity = _decimal(row.get("available_quantity"))
        if quantity is None:
            capacity = _decimal(row.get("capacity"))
            count = _decimal(row.get("count"))
            used = _decimal(row.get("quantity_used")) or ZERO
            quantity = max(ZERO, (capacity or ZERO) * (count or ZERO) - used)
        quantities[name] += quantity
        seen.add(name)
    non_kg_glue_units = set()
    for row in company_items or []:
        if _classify_chemical(row) != "GLUE":
            continue
        if not _is_kilogram_unit(row.get("unit")):
            non_kg_glue_units.add(str(row.get("unit") or "unspecified"))
            continue
        quantity = _decimal(row.get("total"))
        if quantity is None:
            quantity = _first_quantity(row, ("daily_remaining_quantity", "loose_units"))
        if quantity is not None:
            quantities["GLUE"] += quantity
            seen.add("GLUE")
    missing = [
        name for name in AVAILABLE_CHEMICAL_NAMES
        if name != "GLUE" and name not in seen
    ]
    if missing:
        warnings.append(
            "No current Chemicals inventory record was found for: "
            + ", ".join(missing)
            + ". Verify the seed, code mapping and aliases."
        )
    if "GLUE" not in seen:
        if non_kg_glue_units:
            warnings.append(
                "GLUE is in Company Inventory but not in kg ("
                + ", ".join(sorted(non_kg_glue_units))
                + "); its reference cost cannot be applied without a verified conversion."
            )
        else:
            warnings.append(
                "No current Company Inventory record was found for GLUE. "
                "Verify the seed, code mapping and aliases."
            )
    rows = [
        {
            "name": name,
            "quantity_kg": _json_number(quantities[name]) if name in seen else None,
            "unit_cost": _json_number(costs[name]),
            "value": _json_number(quantities[name] * costs[name]) if name in seen else None,
            "unit_basis": "kg",
            "unit_cost_note": (
                f"{_format_zar(costs[name])} per kg = "
                f"{_format_zar(costs[name] * Decimal('25'))} per 25 kg unit"
                if name == "GLUE" else ""
            ),
        }
        for name in AVAILABLE_CHEMICAL_NAMES
    ]
    return rows, seen


def _plastic_received(grv_rows, cost, warnings):
    quantity_total = ZERO
    incomplete = False
    for grv_row in grv_rows or []:
        source = grv_row.get("source_record") or {}
        if source.get("is_chemical") is True:
            continue
        for line in source.get("items") or []:
            if _classify_plastic(line) != "Plastic":
                continue
            quantity = _first_quantity(
                line, ("accepted_quantity", "actual_received_quantity", "received_quantity"),
            )
            if quantity is None:
                warnings.append("A confirmed GRV plastic line has no accepted quantity.")
                incomplete = True
            else:
                quantity_total += quantity
    return {
        "name": "Plastic",
        "received_rolls": _json_number(quantity_total) if not incomplete else None,
        "available_rolls": None,
        "received_value": _json_number(quantity_total * cost) if not incomplete else None,
        "available_value": None,
        "unit_cost": _json_number(cost),
    }, incomplete


def _available_fabric(company_items, costs, warnings):
    quantities = {name: ZERO for name in FABRIC_NAMES}
    seen = set()
    for row in company_items or []:
        name = _classify_fabric(row)
        if name not in quantities:
            continue
        quantity = _decimal(row.get("total"))
        if quantity is None:
            quantity = _first_quantity(
                row, ("available_qty", "daily_remaining_quantity", "loose_units"),
            )
        if quantity is None:
            warnings.append(f"The current {name} fabric roll quantity is missing.")
            continue
        quantities[name] += quantity
        seen.add(name)
    missing = [name for name in FABRIC_NAMES if name not in seen]
    if missing:
        warnings.append(
            "No current Company Inventory fabric-roll record was found for: "
            + ", ".join(missing)
            + ". Verify the inventory seed, code mapping and aliases."
        )
    return [
        {
            "name": name,
            "received_rolls": None,
            "available_rolls": _json_number(quantities[name]) if name in seen else None,
            "received_value": None,
            "available_value": (
                _json_number(quantities[name] * costs[name]) if name in seen else None
            ),
            "unit_cost": _json_number(costs[name]),
        }
        for name in FABRIC_NAMES
    ], quantities, seen


def _available_plastic(company_items, cost, warnings):
    quantity = ZERO
    seen = False
    for row in company_items or []:
        if _classify_plastic(row) != "Plastic":
            continue
        current = _decimal(row.get("total"))
        if current is None:
            current = _first_quantity(row, ("available_qty", "daily_remaining_quantity", "loose_units"))
        if current is None:
            warnings.append("The current Plastic roll quantity is missing.")
            continue
        quantity += current
        seen = True
    if not seen:
        warnings.append(
            "No current Company Inventory Plastic roll record was found. "
            "Verify the inventory seed, code mapping and aliases."
        )
    return {
        "name": "Plastic",
        "received_rolls": None,
        "available_rolls": _json_number(quantity) if seen else None,
        "received_value": None,
        "available_value": _json_number(quantity * cost) if seen else None,
        "unit_cost": _json_number(cost),
    }, quantity, seen


def _expense_report(financial, warnings):
    transactions = (financial or {}).get("transactions") or {}
    source_expenses = transactions.get("expenses") or []
    salary_rows = transactions.get("salaries") or []
    by_category = {name: ZERO for name in EXPENSE_CATEGORIES}
    by_category_notes = {name: [] for name in EXPENSE_CATEGORIES}
    other = ZERO
    other_notes = []
    missing_count = 0
    source_expense_total = ZERO
    has_expense_wages = False
    for row in source_expenses:
        amount = _decimal(row.get("amount"))
        if amount is None:
            missing_count += 1
            continue
        source_expense_total += amount
        category = _label(row.get("category"))
        detail = _label(row.get("description"))
        search_text = f"{category} {detail}"
        matched = next((
            name for name, aliases in EXPENSE_CATEGORIES.items()
            if category in {_label(alias) for alias in aliases}
        ), None)
        if matched is None:
            if "HOME" in search_text:
                matched = "Home Expenses"
            elif "FACTORY" in search_text:
                matched = "Factory"
            elif "DIESEL" in search_text or "FUEL" in search_text:
                matched = "Diesel"
            elif any(token in search_text for token in ("WAGE", "SALARY", "PAYROLL")):
                matched = "Wages"
            elif (
                "REPAIR" in search_text
                and any(token in search_text for token in ("TRUCK", "VEHICLE"))
            ):
                matched = "Truck Repairs"
        if matched:
            by_category[matched] += amount
            note = next((
                str(row.get(field)).strip()
                for field in ("review_note", "revision_note", "notes", "note", "description", "reference")
                if row.get(field) is not None and str(row.get(field)).strip()
            ), "")
            if note and note not in by_category_notes[matched]:
                by_category_notes[matched].append(note)
            if matched == "Wages":
                has_expense_wages = True
        else:
            other += amount
            note = next((
                str(row.get(field)).strip()
                for field in ("review_note", "revision_note", "notes", "note", "description", "reference")
                if row.get(field) is not None and str(row.get(field)).strip()
            ), "")
            if note and note not in other_notes:
                other_notes.append(note)
    salary_total = ZERO
    for row in salary_rows:
        amount = _decimal(row.get("amount"))
        if amount is None:
            missing_count += 1
        else:
            salary_total += amount
    if salary_total:
        if by_category["Wages"]:
            warnings.append(
                "Wages appear in expense entries and calculated payroll; expense entries are used to avoid a possible duplicate."
            )
        else:
            by_category["Wages"] = salary_total
    if missing_count:
        warnings.append(f"{missing_count} operating expense or salary record(s) have no valid amount.")
    salary_source_used = salary_total > 0 and not has_expense_wages
    rows = []
    for name in EXPENSE_CATEGORIES:
        notes = by_category_notes[name]
        if notes:
            note = "; ".join(notes)
        elif name == "Wages" and salary_source_used:
            note = "Calculated payroll for selected period"
        elif by_category[name] == ZERO:
            note = "No expense entries in selected period"
        else:
            note = "Expenses recorded in selected period"
        rows.append({
            "name": name,
            "amount": _json_number(by_category[name]),
            "note": note,
        })
    if other:
        rows.append({
            "name": "Other Operating Expenses",
            "amount": _json_number(other),
            "note": "; ".join(other_notes) or "Expenses recorded in selected period",
        })
    total = None if missing_count else source_expense_total + (
        salary_total if salary_source_used else ZERO
    )
    return (
        rows,
        _round(total),
        missing_count == 0,
        _round(source_expense_total) if missing_count == 0 else None,
        _round(salary_total) if missing_count == 0 else None,
    )


def _check(warnings, checks, label, actual, expected):
    if actual is None or expected is None:
        checks.append({"label": label, "status": "unavailable", "difference": None})
        return
    difference = _round(actual - expected)
    passed = abs(difference) <= CENT
    checks.append({
        "label": label,
        "status": "pass" if passed else "warning",
        "difference": _json_number(difference),
    })
    if not passed:
        warnings.append(f"{label} differs from its formula by {_format_zar(difference)}.")


def build_performance_report(
    financial, company_items, chemical_items, start_date, end_date, stock_ready_pcs=None,
    reference_unit_cost_versions=None,
    owner_profit_formula_id=DEFAULT_OWNER_PROFIT_FORMULA_ID,
):
    financial = financial or {}
    summary = financial.get("summary") or {}
    transactions = financial.get("transactions") or {}
    warnings = []
    notes = []
    checks = []
    if not company_items:
        warnings.append(
            "Company Inventory returned no stock records. Verify the selected company, "
            "inventory seed, code mapping and aliases."
        )
    if not chemical_items:
        warnings.append(
            "Chemicals inventory returned no stock records. Verify the selected company, "
            "chemical seed, code mapping and aliases."
        )
    reference = resolve_reference_cost_version(end_date, reference_unit_cost_versions)
    fabric_costs = {
        name: _decimal(value) for name, value in reference["fabric_per_roll"].items()
    }
    chemical_costs = {
        name: _decimal(value) for name, value in reference["chemicals_per_kg"].items()
    }

    fabric_received, fabric_received_incomplete = _fabric_received(
        transactions.get("grvs"), fabric_costs, warnings,
    )
    fabric_rows, fabric_available, fabric_seen = _available_fabric(
        company_items, fabric_costs, warnings,
    )
    for row in fabric_rows:
        name = row["name"]
        row["received_rolls"] = (
            _json_number(fabric_received[name]) if name not in fabric_received_incomplete else None
        )
        row["received_value"] = (
            _json_number(fabric_received[name] * fabric_costs[name])
            if name not in fabric_received_incomplete else None
        )
    fabric_total_received = (
        sum(fabric_received.values(), ZERO) if not fabric_received_incomplete else None
    )
    fabric_total_available = (
        sum(fabric_available.values(), ZERO) if len(fabric_seen) == len(FABRIC_NAMES) else None
    )
    fabric_total_received_value = sum(
        fabric_received[name] * fabric_costs[name] for name in FABRIC_NAMES
    ) if not fabric_received_incomplete else None
    fabric_total_available_value = (
        sum(fabric_available[name] * fabric_costs[name] for name in FABRIC_NAMES)
        if len(fabric_seen) == len(FABRIC_NAMES) else None
    )
    plastic_row, plastic_available_quantity, plastic_seen = _available_plastic(
        company_items, fabric_costs["Plastic"], warnings,
    )
    plastic_received_row, plastic_received_incomplete = _plastic_received(
        transactions.get("grvs"), fabric_costs["Plastic"], warnings,
    )
    plastic_row["received_rolls"] = plastic_received_row["received_rolls"]
    plastic_row["received_value"] = plastic_received_row["received_value"]
    plastic_total_available_value = (
        plastic_available_quantity * fabric_costs["Plastic"] if plastic_seen else None
    )
    fabric_rows.append({
        "name": "Total Fabric",
        "received_rolls": _json_number(fabric_total_received),
        "available_rolls": _json_number(fabric_total_available),
        "received_value": _json_number(fabric_total_received_value),
        "available_value": _json_number(fabric_total_available_value),
        "unit_cost": None,
    })

    chemicals_received = _chemical_received(
        transactions.get("grvs"), chemical_costs, warnings,
    )
    available_chemicals, chemical_seen = _available_chemicals(
        chemical_items, company_items, chemical_costs, warnings,
    )
    total_received_complete = all(row["quantity_kg"] is not None for row in chemicals_received)
    total_received_kg = sum(
        (_decimal(row["quantity_kg"]) or ZERO for row in chemicals_received), ZERO,
    ) if total_received_complete else None
    total_received_value = sum(
        (_decimal(row["value"]) or ZERO for row in chemicals_received), ZERO,
    ) if total_received_complete else None
    if total_received_value is None:
        warnings.append(
            f"Chemicals Received is unavailable for {start_date} to {end_date}. "
            "Verify the YYYY-MM-DD date filter and resolve incomplete GRV chemical quantities."
        )
    elif total_received_value == ZERO:
        warnings.append(
            f"Chemicals Received is {_format_zar(ZERO)} for {start_date} to {end_date}. "
            "Verify the YYYY-MM-DD date filter and GRV chemical records/mappings."
        )
    chemicals_received.append({
        "name": "Total Chemicals Received",
        "quantity_kg": _json_number(total_received_kg),
        "unit_cost": None,
        "value": _json_number(total_received_value),
    })
    total_chemical_available_kg = (
        sum((_decimal(row["quantity_kg"]) or ZERO for row in available_chemicals), ZERO)
        if len(chemical_seen) == len(AVAILABLE_CHEMICAL_NAMES) else None
    )
    total_chemical_available_value = (
        sum((_decimal(row["value"]) or ZERO for row in available_chemicals), ZERO)
        if len(chemical_seen) == len(AVAILABLE_CHEMICAL_NAMES) else None
    )
    available_chemicals.append({
        "name": "Total Available Chemical & Glue",
        "quantity_kg": _json_number(total_chemical_available_kg),
        "unit_cost": None,
        "value": _json_number(total_chemical_available_value),
        "unit_cost_note": "",
    })

    (
        expense_rows, total_expenses, expenses_complete,
        source_expense_total, salary_total,
    ) = _expense_report(financial, warnings)
    total_invoices = _report_amount(summary, "total_invoices")
    payments_received = _report_amount(summary, "payments_received")
    customer_outstanding = _report_amount(summary, "pending_payments")
    grv_value = _report_amount(summary, "grv")
    stock_ready = _report_amount(summary, "stock_value_zone2")
    report_period = f"{start_date} to {end_date}"
    if grv_value is None:
        warnings.append(
            f"GRV VALUE is unavailable for {report_period}. "
            "Verify the YYYY-MM-DD date filter and resolve confirmed GRV records requiring review."
        )
    elif grv_value == ZERO:
        warnings.append(
            f"GRV VALUE is {_format_zar(ZERO)} for {report_period}. "
            "Verify the YYYY-MM-DD date filter and confirmed GRV records."
        )
    if summary.get("sales_status") == "incomplete":
        total_invoices = None
        warnings.append("Invoice history is incomplete; invoiced sales are unavailable.")
    if summary.get("payments_received_status") == "incomplete":
        payments_received = None
        warnings.append("Payment history is incomplete; collected payments are unavailable.")
    if summary.get("historical_outstanding_status") != "available":
        customer_outstanding = None
        warnings.append("Customer outstanding balance is incomplete for the selected report end date.")
    if summary.get("grv_manual_review_count", 0):
        grv_value = None
        warnings.append("Confirmed GRV totals require manual review; GRV Value is unavailable.")
    stock_value_status = summary.get("stock_value_zone2_status")
    if stock_value_status == "incomplete":
        unpriced_count = summary.get("stock_value_zone2_unpriced_count", 0)
        warnings.append(
            "Stock Ready to Sell is a subtotal at confirmed selling prices; "
            f"{unpriced_count} stock item(s) lack a confirmed active price."
        )
    elif stock_value_status != "available":
        stock_ready = None
        warnings.append("Stock Ready to Sell is restricted or incomplete.")
    reported_expenses = _report_amount(summary, "expenses")
    reported_salaries = _report_amount(summary, "salaries")
    if expenses_complete:
        _check(
            warnings, checks, "Operating expense details match ERP expense total",
            source_expense_total, reported_expenses,
        )
        if salary_total is not None and reported_salaries is not None:
            _check(
                warnings, checks, "Calculated wage details match ERP salary total",
                salary_total, reported_salaries,
            )
    if total_expenses is None:
        warnings.append(
            f"Operating Expenses total is unavailable for {report_period}. "
            "Review operating expense and salary records with missing amounts."
        )
    elif total_expenses == ZERO:
        warnings.append(
            f"Operating Expenses total is {_format_zar(ZERO)} for {report_period}. "
            "Verify the YYYY-MM-DD date filter and expense records."
        )
    for row in expense_rows:
        if _decimal(row["amount"]) == ZERO:
            warnings.append(
                f"{row['name']} is {_format_zar(ZERO)} for {report_period}. "
                "Verify whether the period contains no activity or records were excluded by the date filter."
            )

    chemicals_available = total_chemical_available_value
    has_known_chemical_value = any(
        row["name"] != "Total Available Chemical & Glue" and row["value"] is not None
        for row in available_chemicals
    )
    known_chemical_available_value = sum(
        (
            _decimal(row["value"]) for row in available_chemicals
            if row["name"] != "Total Available Chemical & Glue" and row["value"] is not None
        ),
        ZERO,
    )
    remaining_chemical_value = (
        chemicals_available
        if chemicals_available is not None
        else known_chemical_available_value if has_known_chemical_value else None
    )
    if remaining_chemical_value is not None and chemicals_available is None:
        warnings.append(
            "Remaining Chemical is a partial subtotal; one or more live chemical balances are unavailable."
        )
    has_known_fabric_value = any(
        row["name"] != "Total Fabric" and row["available_value"] is not None
        for row in fabric_rows
    )
    known_fabric_available_value = sum(
        (_decimal(row["available_value"]) for row in fabric_rows
         if row["name"] != "Total Fabric" and row["available_value"] is not None),
        ZERO,
    )
    known_material_values = [
        value for value in (
            known_chemical_available_value if has_known_chemical_value else None,
            known_fabric_available_value if has_known_fabric_value else None,
            plastic_total_available_value,
        ) if value is not None
    ]
    remaining_material_complete = (
        total_chemical_available_value is not None
        and fabric_total_available_value is not None
        and plastic_total_available_value is not None
    )
    remaining_material = (
        _round(sum(known_material_values, ZERO)) if known_material_values else None
    )
    if remaining_material is not None and not remaining_material_complete:
        warnings.append(
            "Remaining Material is a partial subtotal; one or more live material balances are unavailable."
        )
    company_capital = (
        _round(stock_ready + remaining_material)
        if stock_ready is not None and remaining_material is not None
        else None
    )
    wages = next(
        (_decimal(row["amount"]) for row in expense_rows if row["name"] == "Wages"),
        None,
    )
    expenses_excluding_wages = (
        _round(total_expenses - wages)
        if total_expenses is not None and wages is not None and total_expenses >= wages
        else None
    )
    owner_profit_formula = calculate_owner_profit_formula(
        owner_profit_formula_id,
        {
            "customer_outstanding": customer_outstanding,
            "payments_received": payments_received,
            "stock_ready_to_sell": stock_ready,
            "company_capital": company_capital,
            "invoiced": total_invoices,
            "expenses_excluding_wages": expenses_excluding_wages,
            "total_expenses": total_expenses if expenses_complete else None,
            "grv_value": grv_value,
            "wages": wages,
            "remaining_material": remaining_material,
        },
    )
    owner_profit = _decimal(owner_profit_formula["value"])
    if not expenses_complete:
        owner_profit = None
        owner_profit_formula["value"] = None
    formula_component_values = [
        _decimal(component["value"])
        for component in owner_profit_formula["components"]
    ]
    owner_profit_expected = (
        _round(sum(
            (
                amount if component["sign"] == "+" else -amount
                for amount, component in zip(
                    formula_component_values, owner_profit_formula["components"],
                )
            ),
            ZERO,
        ))
        if all(value is not None for value in formula_component_values)
        else None
    )
    if owner_profit is None:
        if total_expenses is not None and wages is not None and expenses_excluding_wages is None:
            warnings.append(
                "OWNER PROFIT is unavailable because Wages exceed Total Expenses; review payroll and expense records."
            )
        else:
            warnings.append(
                f"{owner_profit_formula['name']} is unavailable because one or more required report values are incomplete."
            )
    formula_audit_warnings = []
    formula_notes = []
    if owner_profit_formula["id"] == DEFAULT_OWNER_PROFIT_FORMULA_ID:
        if wages not in (None, ZERO):
            formula_audit_warnings.append(
                "OWNER PROFIT wage check: Wages are included in Total Expenses and are excluded from its expense subtotal before the separate Wages deduction."
            )
        formula_audit_warnings.append(
            "OWNER PROFIT capital check: Stock Ready to Sell is added separately as requested, although Company Capital already includes Stock Ready to Sell and Remaining Material (including Remaining Chemical & Glue)."
        )
        formula_notes.extend([
            "Custom Owner Formula adds Sending Invoice and subtracts GRV Value; the dashboard breakdown and PDF arithmetic check use these same signs.",
            "OWNER PROFIT excludes the Wages line from Total Expenses, then subtracts Wages separately so salaries are deducted once.",
            "OWNER PROFIT adds Stock Ready to Sell and Company Capital separately as requested; Company Capital already includes Stock Ready to Sell and Remaining Material, including Remaining Chemical & Glue.",
        ])
    elif owner_profit_formula["id"] == "owner_profit_no_double_count_net":
        formula_notes.append(
            "OWNER PROFIT nets Stock Ready to Sell out of Company Capital before combining them, preventing the stock balance from being counted twice."
        )
    warnings.extend(formula_audit_warnings)

    profit1 = (
        _round(total_invoices - grv_value - total_expenses)
        if total_invoices is not None and grv_value is not None and total_expenses is not None and expenses_complete
        else None
    )
    profit1_collected = (
        _round(payments_received - grv_value - total_expenses)
        if payments_received is not None and grv_value is not None and total_expenses is not None and expenses_complete
        else None
    )
    profit2 = (
        _round(profit1 + stock_ready + remaining_material)
        if profit1 is not None and stock_ready is not None and remaining_material is not None
        else None
    )
    profit2_collected = (
        _round(profit1_collected + stock_ready + remaining_material)
        if profit1_collected is not None and stock_ready is not None and remaining_material is not None
        else None
    )

    _check(
        warnings, checks, "Remaining Material = Chemicals & Glue + Fabric + Plastic",
        remaining_material,
        _round(sum(known_material_values, ZERO)) if known_material_values else None,
    )
    _check(
        warnings, checks, "Live fabric inventory vs. base report snapshot",
        fabric_total_available_value, REFERENCE_SAMPLE["available_fabric"],
    )
    _check(
        warnings, checks, "Company Capital (Net / Reconciled) = Stock + Remaining Material",
        company_capital,
        _round(stock_ready + remaining_material)
        if stock_ready is not None and remaining_material is not None else None,
    )
    _check(
        warnings, checks,         f"{owner_profit_formula['name']} applies its selected formula",
        owner_profit,
        owner_profit_expected,
    )
    _check(
        warnings, checks, "Profit 1 = Invoiced Sales - GRV - Expenses",
        profit1,
        _round(total_invoices - grv_value - total_expenses)
        if total_invoices is not None and grv_value is not None and total_expenses is not None else None,
    )
    _check(
        warnings, checks, "Profit 1B = Payments - GRV - Expenses",
        profit1_collected,
        _round(payments_received - grv_value - total_expenses)
        if payments_received is not None and grv_value is not None and total_expenses is not None else None,
    )
    _check(
        warnings, checks, "Profit 2 = Profit 1 + Stock + Remaining Material",
        profit2,
        _round(profit1 + stock_ready + remaining_material)
        if profit1 is not None and stock_ready is not None and remaining_material is not None else None,
    )
    _check(
        warnings, checks, "Profit 2B = Profit 1B + Stock + Remaining Material",
        profit2_collected,
        _round(profit1_collected + stock_ready + remaining_material)
        if profit1_collected is not None and stock_ready is not None and remaining_material is not None else None,
    )
    sample_checks = []
    sample_profit1 = _round(
        REFERENCE_SAMPLE["invoiced"] - REFERENCE_SAMPLE["grv"] - REFERENCE_SAMPLE["expenses"],
    )
    sample_profit1_collected = _round(
        REFERENCE_SAMPLE["payments"] - REFERENCE_SAMPLE["grv"] - REFERENCE_SAMPLE["expenses"],
    )
    _check(
        warnings, sample_checks, "Reference Profit 1 arithmetic",
        sample_profit1, Decimal("456424.00"),
    )
    _check(
        warnings, sample_checks, "Reference Profit 1B arithmetic",
        sample_profit1_collected, Decimal("-140009.00"),
    )
    _check(
        warnings, sample_checks, "Reference Profit 2 arithmetic",
        _round(sample_profit1 + REFERENCE_SAMPLE["stock"] + REFERENCE_SAMPLE["remaining_material"]),
        Decimal("2263426.30"),
    )
    _check(
        warnings, sample_checks, "Reference Profit 2B arithmetic",
        _round(sample_profit1_collected + REFERENCE_SAMPLE["stock"] + REFERENCE_SAMPLE["remaining_material"]),
        Decimal("1666993.30"),
    )
    checks.extend({**check, "reference": True} for check in sample_checks)

    notes.append(
        "Revision note: Home Expenses uses the corrected R 37.087,00 figure; the crossed-out R 31.487,00 is not used."
    )
    notes.append(
        "GLUE reference cost is R 40,00 per kg; 25 kg therefore values at R 1.000,00. GLUE inventory quantities are in kg."
    )
    notes.append(
        "Remaining Material includes Remaining Chemical & Glue, available fabric and plastic. Each component is counted once."
    )
    notes.append(
        "Company Capital (Net / Reconciled) = Stock Ready to Sell + Remaining Material; chemical, glue, fabric and plastic are counted once."
    )
    notes.extend(formula_notes)
    configured_versions = [*REFERENCE_UNIT_COSTS, *(reference_unit_cost_versions or [])]
    if not any(str(version.get("valid_from") or "") <= end_date for version in configured_versions):
        warnings.append(
            f"No reference-cost version is effective on {end_date}; the earliest configured version was used."
        )

    return {
        "period": {"start": start_date, "end": end_date},
        "currency": "ZAR",
        "reference_unit_costs": {
            "version": reference["version"],
            "valid_from": reference["valid_from"],
            "fabric_per_roll": {
                name: _json_number(value) for name, value in fabric_costs.items()
            },
            "chemicals_per_kg": {
                name: _json_number(value) for name, value in chemical_costs.items()
            },
            "unit_basis": dict(reference["unit_basis"]),
        },
        "kpis": {
            "invoiced": _json_number(total_invoices),
            "payments_received": _json_number(payments_received),
            "customer_outstanding": _json_number(customer_outstanding),
            "grv_value": _json_number(grv_value),
            "stock_ready_to_sell": _json_number(stock_ready),
            "stock_ready_pcs": _json_number(_decimal(stock_ready_pcs)),
            "remaining_chemical": _json_number(remaining_chemical_value),
            "remaining_material": _json_number(remaining_material),
            "company_capital": _json_number(company_capital),
        },
        "expenses": {
            "rows": expense_rows,
            "total": _json_number(total_expenses),
            "complete": expenses_complete,
        },
        "fabric": {
            "rows": fabric_rows,
            "total_received_rolls": _json_number(fabric_total_received),
            "total_available_rolls": _json_number(fabric_total_available),
            "total_received_value": _json_number(fabric_total_received_value),
            "total_available_value": _json_number(fabric_total_available_value),
        },
        "plastic": {
            **plastic_row,
            "total_available_value": _json_number(plastic_total_available_value),
            "available_complete": plastic_seen,
            "received_complete": not plastic_received_incomplete,
        },
        "reconciliation": {
            "status": (
                "unavailable" if fabric_total_available_value is None
                else "pass" if abs(fabric_total_available_value - REFERENCE_SAMPLE["available_fabric"]) <= CENT
                else "warning"
            ),
            "live_fabric_value": _json_number(fabric_total_available_value),
            "snapshot_fabric_value": _json_number(REFERENCE_SAMPLE["available_fabric"]),
            "difference": _json_number(
                fabric_total_available_value - REFERENCE_SAMPLE["available_fabric"]
            ) if fabric_total_available_value is not None else None,
        },
        "chemicals": {
            "received": chemicals_received,
            "available": available_chemicals,
            "total_received_kg": _json_number(total_received_kg),
            "total_received_value": _json_number(total_received_value),
            "total_available_kg": _json_number(total_chemical_available_kg),
            "total_available_value": _json_number(total_chemical_available_value),
        },
        "material_status": (
            "unavailable" if remaining_material is None
            else "available" if remaining_material_complete
            else "partial"
        ),
        "chemical_status": (
            "unavailable" if remaining_chemical_value is None
            else "available" if chemicals_available is not None
            else "partial"
        ),
        "profit": {
            "invoiced": _json_number(profit1),
            "collected": _json_number(profit1_collected),
            "comprehensive_invoiced": _json_number(profit2),
            "comprehensive_collected": _json_number(profit2_collected),
            "owner_profit": _json_number(owner_profit),
            "owner_expenses_excluding_wages": _json_number(expenses_excluding_wages),
            "owner_wages": _json_number(wages),
        },
        "owner_profit_formula": owner_profit_formula,
        "audit": {
            "status": "warning" if warnings else "pass",
            "warnings": warnings,
            "checks": checks,
        },
        "notes": notes,
        "explanations": {
            "profit_1": "Profit 1 compares sales earned during the selected period with received GRV cost and operating expenses.",
            "profit_1b": "Profit 1B uses collected payments instead of invoiced sales, with the same GRV and expense deductions.",
            "profit_2": "Profit 2 adds current Stock Ready to Sell and all Remaining Material to Profit 1.",
            "profit_2b": "Profit 2B adds current Stock Ready to Sell and all Remaining Material to Profit 1B.",
            "owner_profit": owner_profit_formula["expression"],
            "capital": "Company Capital (Net / Reconciled) = Stock Ready to Sell + Remaining Material. Remaining Material contains Remaining Chemical & Glue, fabric and plastic, each counted once.",
        },
    }
