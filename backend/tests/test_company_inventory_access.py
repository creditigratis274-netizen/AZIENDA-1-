import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

import server


def test_company_inventory_worker_access_is_read_only_for_stock_workers():
    worker = {"is_worker": True, "worker_allowed_sections": ["stock"]}

    server.require_company_inventory_access(worker, read_only=True)

    with pytest.raises(HTTPException) as error:
        server.require_company_inventory_access(worker)
    assert error.value.status_code == 403

    request = SimpleNamespace(
        url=SimpleNamespace(path="/api/company-inventory"),
        method="GET",
    )
    server.enforce_worker_api_access(request, worker)

    request.method = "POST"
    with pytest.raises(HTTPException) as error:
        server.enforce_worker_api_access(request, worker)
    assert error.value.status_code == 403


def test_company_inventory_is_not_visible_to_workers_without_stock_access():
    worker = {"is_worker": True, "worker_allowed_sections": ["invoices"]}

    with pytest.raises(HTTPException) as error:
        server.require_company_inventory_access(worker, read_only=True)
    assert error.value.status_code == 403


def test_company_inventory_is_available_to_company_users():
    server.require_company_inventory_access({"is_worker": False})


def test_company_inventory_total_uses_latest_daily_quantity():
    item = {
        "packages": 3,
        "units_per_package": 10,
        "loose_units": 2,
        "daily_remaining_quantity": 14,
    }

    assert server.company_inventory_total(item) == 14


def test_company_inventory_replacement_quantity_is_authoritative():
    item = {
        "packages": 3,
        "units_per_package": 10,
        "loose_units": 2,
        "daily_remaining_quantity": 14,
        "available_qty": 7,
    }

    assert server.company_inventory_total(item) == 7


def test_company_inventory_defaults_lock_aliases_and_reference_cost_keys():
    pink = {
        "name": "Pink",
        "category": "Fabric Roll",
        "aliases": ["Fabric Pink"],
        "is_default": True,
        "is_locked_name": True,
    }

    assert server._company_inventory_default_key(pink) == "fabric_pink"
    assert server.company_inventory_unit_cost(
        pink, server.REFERENCE_UNIT_COSTS[0],
    ) == 2000


def test_company_inventory_daily_update_saves_quantity_and_daily_history(monkeypatch):
    item = {
        "id": "inventory-1",
        "name": "Glue",
        "unit": "kg",
        "packages": 10,
        "units_per_package": 10,
        "loose_units": 0,
        "stock_reference_quantity": 100,
    }
    daily_updates = []

    class CompanyInventory:
        async def find_one(self, query, projection=None):
            return dict(item) if query.get("id") == item["id"] else None

        async def update_one(self, query, update):
            item.update(update["$set"])
            return SimpleNamespace(matched_count=1)

    class DailyUpdates:
        async def update_one(self, query, update, upsert=False):
            daily_updates.append((query, update, upsert))

    class DB:
        company_inventory = CompanyInventory()
        company_inventory_daily_updates = DailyUpdates()

    async def noop(*args, **kwargs):
        return None

    monkeypatch.setattr(server, "db", DB)
    monkeypatch.setattr(server, "update_low_stock_notification", noop)
    monkeypatch.setattr(server, "log_audit", noop)
    monkeypatch.setattr(server, "now_iso", lambda: "2026-11-03T12:00:00+00:00")
    monkeypatch.setattr(server, "new_id", lambda: "daily-update-1")

    result = asyncio.run(
        server.update_company_inventory_daily_quantity(
            "inventory-1",
            server.CompanyInventoryDailyUpdateIn(date="2026-11-03", quantity=42),
            user={"id": "admin", "_active_company_id": "company-a"},
        )
    )

    assert result["total"] == 42
    assert result["daily_remaining_date"] == "2026-11-03"
    assert item["stock_reference_quantity"] == 100
    assert daily_updates[0][0] == {
        "company_inventory_id": "inventory-1",
        "date": "2026-11-03",
    }
    assert daily_updates[0][1]["$set"]["quantity"] == 42
    assert daily_updates[0][2] is True


def test_company_inventory_update_replaces_quantity_and_audits_it_atomically(monkeypatch):
    item = {
        "id": "inventory-pink",
        "name": "Pink",
        "category": "Fabric Roll",
        "unit": "Roll",
        "system_default_key": "fabric_pink",
        "is_default": True,
        "available_qty": 10,
        "stock_reference_quantity": 10,
    }
    audit_rows = []
    generic_audit = []

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        def start_transaction(self):
            return self

    class Client:
        async def start_session(self):
            return Session()

    class Inventory:
        async def find_one(self, query, projection=None):
            return dict(item) if query.get("id") == item["id"] else None

        async def update_one(self, query, update):
            item.update(update["$set"])
            return SimpleNamespace(matched_count=1)

    class QuantityAudit:
        async def insert_one(self, document):
            audit_rows.append(dict(document))

    class DB:
        company_inventory = Inventory()
        company_inventory_quantity_audit = QuantityAudit()

    async def record_generic_audit(*args, **kwargs):
        generic_audit.append((args, kwargs))

    async def noop(*_args, **_kwargs):
        return None

    monkeypatch.setattr(server, "client", Client())
    monkeypatch.setattr(server, "db", DB())
    monkeypatch.setattr(server, "log_audit", record_generic_audit)
    monkeypatch.setattr(server, "update_low_stock_notification", noop)
    monkeypatch.setattr(server, "list_reference_unit_cost_versions", lambda: asyncio.sleep(0, result=[
        {
            "version": "reference-2026-12-30-v1",
            "valid_from": "2026-01-01",
            "fabric_per_roll": {"Pink": 2000},
            "chemicals_per_kg": {},
        },
    ]))
    monkeypatch.setattr(server, "now_iso", lambda: "2026-12-30T07:30:00+00:00")
    monkeypatch.setattr(server, "new_id", lambda: "quantity-audit-1")

    result = asyncio.run(server.replace_company_inventory_quantity(
        "inventory-pink",
        server.CompanyInventoryQuantityUpdateIn(
            new_quantity=3,
            reason="Physical stock count",
        ),
        user={"id": "admin-1", "name": "Admin", "_active_company_id": "superiqfoam"},
    ))

    assert result["total"] == 3
    assert result["line_value"] == 6000
    assert item["available_qty"] == 3
    assert audit_rows[0] == {
        "id": "quantity-audit-1",
        "company_inventory_id": "inventory-pink",
        "previous_qty": 10,
        "new_qty": 3,
        "updated_by": "admin-1",
        "updated_by_name": "Admin",
        "timestamp": "2026-12-30T07:30:00+00:00",
        "reason": "Physical stock count",
    }
    assert generic_audit[0][1]["reason"] == "Physical stock count"
