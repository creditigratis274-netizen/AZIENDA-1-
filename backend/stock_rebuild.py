import hashlib
import json
from decimal import Decimal, ROUND_HALF_UP


CENT = Decimal("0.01")


def normalize_stock_rebuild_value(value):
    return " ".join(str(value or "").strip().lower().split())


def _decimal(value):
    if value is None or value == "":
        return None
    try:
        result = Decimal(str(value))
        return result if result.is_finite() else None
    except Exception:
        return None


def _round(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP) if value is not None else None


def stock_rebuild_fingerprint(stock_rows, movements, prices):
    payload = {
        "stock": stock_rows or [],
        "movements": movements or [],
        "prices": prices or [],
    }
    encoded = json.dumps(payload, sort_keys=True, default=str, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def build_stock_rebuild(stock_rows, movements, period_start, period_end, price_by_identity):
    rows = []
    current_total = ZERO = Decimal("0")
    reconstructed_total = Decimal("0")
    unpriced_count = 0
    for stock in stock_rows or []:
        category = str(stock.get("category") or stock.get("product") or "").strip()
        size = str(stock.get("size") or "").strip()
        identity = (normalize_stock_rebuild_value(category), normalize_stock_rebuild_value(size))
        current_quantity = _decimal(
            stock.get("current_quantity")
            if stock.get("current_quantity") is not None
            else stock.get("opening")
            if stock.get("opening") is not None
            else stock.get("quantity")
        )
        if current_quantity is None:
            current_quantity = Decimal("0")
        reconstructed_quantity = current_quantity
        unit_price = _decimal(price_by_identity.get(identity))
        if unit_price is None:
            unpriced_count += 1
        current_value = _round(current_quantity * unit_price) if unit_price is not None else None
        reconstructed_value = _round(reconstructed_quantity * unit_price) if unit_price is not None else None
        delta_quantity = reconstructed_quantity - current_quantity
        delta_value = (
            reconstructed_value - current_value
            if reconstructed_value is not None and current_value is not None
            else None
        )
        if current_value is not None:
            current_total += current_value
        if reconstructed_value is not None:
            reconstructed_total += reconstructed_value
        rows.append({
            "category": category,
            "measure": stock.get("measure", ""),
            "size": size,
            "current_quantity": float(current_quantity),
            "reconstructed_quantity": float(reconstructed_quantity),
            "delta_quantity": float(delta_quantity),
            "unit_price": float(unit_price) if unit_price is not None else None,
            "current_value": float(current_value) if current_value is not None else None,
            "reconstructed_value": float(reconstructed_value) if reconstructed_value is not None else None,
            "delta_value": float(delta_value) if delta_value is not None else None,
        })
    warnings = []
    if unpriced_count:
        warnings.append(f"{unpriced_count} stock item(s) lack a confirmed active price.")
    return {
        "rows": rows,
        "warnings": warnings,
        "unpriced_count": unpriced_count,
        "current_stock_value": float(_round(current_total)),
        "reconstructed_stock_value": float(_round(reconstructed_total)),
        "delta_stock_value": float(_round(reconstructed_total - current_total)),
    }


def parse_stock_rebuild_intent(message):
    text = str(message or "").strip().casefold()
    return "stock" in text and any(word in text for word in ("rebuild", "ricostru", "reconstruct"))


def parse_stock_rebuild_confirmation(message):
    text = str(message or "").strip().casefold()
    return text in {"confirm", "conferma", "confirm rebuild", "conferma ricostruzione"}


def parse_stock_rebuild_cancellation(message):
    text = str(message or "").strip().casefold()
    return text in {"cancel", "annulla", "cancella"}
