import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import server
from tenancy import ScopedCollection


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

    for path, method in (
        ("/api/company-inventory", "POST"),
        ("/api/company-inventory/item-1", "PUT"),
        ("/api/company-inventory/item-1", "PATCH"),
        ("/api/company-inventory/item-1", "DELETE"),
        ("/api/company-inventory/item-1/update-quantity", "POST"),
        ("/api/company-inventory/item-1/unit-cost-override", "POST"),
    ):
        request = SimpleNamespace(
            url=SimpleNamespace(path=path),
            method=method,
        )
        with pytest.raises(HTTPException) as error:
            server.enforce_worker_api_access(request, worker)
        assert error.value.status_code == 403


@pytest.mark.parametrize("section", ["stock", "inventory"])
def test_company_inventory_read_is_available_to_stock_and_inventory_workers(section):
    worker = {"is_worker": True, "worker_allowed_sections": [section]}
    for path in ("/api/company-inventory", "/api/company-inventory/item-1"):
        request = SimpleNamespace(
            url=SimpleNamespace(path=path),
            method="GET",
        )
        server.enforce_worker_api_access(request, worker)
        server.require_company_inventory_access(worker, read_only=True)


def test_company_inventory_is_not_visible_to_workers_without_stock_access():
    worker = {"is_worker": True, "worker_allowed_sections": ["invoices"]}

    with pytest.raises(HTTPException) as error:
        server.require_company_inventory_access(worker, read_only=True)
    assert error.value.status_code == 403


def test_company_inventory_is_available_to_company_users():
    server.require_company_inventory_access({"is_worker": False})


@pytest.mark.parametrize("section", ["stock", "inventory"])
def test_company_inventory_reads_keep_the_active_company_scope(monkeypatch, section):
    documents = [
        {"id": "inventory-a", "company_id": "company-a", "name": "Glue", "available_qty": 8},
        {"id": "inventory-b", "company_id": "company-b", "name": "Glue", "available_qty": 90},
    ]
    queries = []

    class Cursor:
        def __init__(self, rows):
            self.rows = rows

        def sort(self, *_args):
            return self

        async def to_list(self, _limit):
            return list(self.rows)

    class InventoryCollection:
        def find(self, query, _projection):
            queries.append(query)
            company_id = query["$and"][-1]["company_id"]
            rows = [
                dict(document) for document in documents
                if document["company_id"] == company_id
            ]
            return Cursor(rows)

        async def find_one(self, query, _projection):
            queries.append(query)
            clauses = query["$and"]
            requested_id = clauses[0]["id"]
            company_id = clauses[-1]["company_id"]
            return next((
                dict(document) for document in documents
                if document["id"] == requested_id
                and document["company_id"] == company_id
            ), None)

    scoped_inventory = ScopedCollection(
        InventoryCollection(),
        company_scoped=True,
        company_id="company-a",
    )

    class Database:
        company_inventory = scoped_inventory

        def __getitem__(self, collection_name):
            assert collection_name == "company_inventory"
            return self.company_inventory

    monkeypatch.setattr(server, "db", Database())
    worker = {
        "is_worker": True,
        "worker_allowed_sections": [section],
        "_active_company_id": "company-a",
    }
    server.app.dependency_overrides[server.get_current_user] = lambda: worker
    try:
        client = TestClient(server.app)
        response = client.get("/api/company-inventory")
        assert response.status_code == 200
        assert [item["id"] for item in response.json()] == ["inventory-a"]

        response = client.get("/api/company-inventory/inventory-a")
        assert response.status_code == 200
        assert response.json()["id"] == "inventory-a"

        response = client.get("/api/company-inventory/inventory-b")
        assert response.status_code == 404

        inventory_body = {"name": "New glue", "category": "Glue", "unit": "kg"}
        writes = (
            ("POST", "/api/company-inventory", inventory_body),
            ("POST", "/api/company-inventory/inventory-a/update-quantity", {"new_quantity": 1}),
            (
                "POST",
                "/api/company-inventory/inventory-a/unit-cost-override",
                {"unit_cost": 1, "reason": "Test override"},
            ),
            ("PUT", "/api/company-inventory/inventory-a", inventory_body),
            ("PATCH", "/api/company-inventory/inventory-a", {}),
            ("PATCH", "/api/company-inventory", {}),
            ("DELETE", "/api/company-inventory/inventory-a", None),
        )
        for method, path, body in writes:
            response = client.request(method, path, json=body)
            assert response.status_code == 403, f"{method} {path}: {response.text}"
    finally:
        server.app.dependency_overrides.pop(server.get_current_user, None)
    assert all(
        query["$and"][-1] == {"company_id": "company-a"}
        for query in queries
    )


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


def test_company_inventory_quantity_update_uses_default_audit_reason():
    body = server.CompanyInventoryQuantityUpdateIn(new_quantity=4)

    assert body.reason == "Quantity replaced"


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

    glue = {
        "name": "Glue",
        "category": "Glue",
        "unit": "kg",
        "aliases": ["GLUE", "Adhesive"],
        "is_default": True,
    }
    assert server._company_inventory_default_key(glue) == "glue"
    assert server.company_inventory_unit_cost(
        glue, server.REFERENCE_UNIT_COSTS[0],
    ) == 40
    assert server._company_inventory_default_key({**glue, "unit": "L"}) is None

    cotton = {
        "name": "Cotton",
        "category": "Cotton",
        "aliases": ["COTTON"],
        "is_default": True,
    }
    assert server._company_inventory_default_key(cotton) == "cotton"
    assert server.company_inventory_unit_cost(cotton, server.REFERENCE_UNIT_COSTS[0]) is None
    assert {product["key"] for product in server.COMPANY_INVENTORY_DEFAULT_PRODUCTS} == {
        "fabric_black",
        "fabric_pink",
        "fabric_simple",
        "plastic",
        "glue",
        "cotton",
    }


def test_legacy_glue_inventory_migrates_once_to_company_inventory_preserving_units(monkeypatch):
    company_items = [{
        "id": "company-glue-kg",
        "name": "Glue",
        "category": "Glue",
        "unit": "kg",
        "aliases": ["GLUE", "Adhesive"],
        "system_default_key": "glue",
        "available_qty": 0,
    }]
    chemical_items = [
        {
            "id": "chemical-glue-kg",
            "chemical": "GLUE",
            "unit": "kg",
            "capacity": 25,
            "count": 2,
            "quantity_used": 5,
        },
        {
            "id": "chemical-glue-l",
            "chemical": "Glue",
            "unit": "L",
            "capacity": 20,
            "count": 3,
            "quantity_used": 10,
        },
    ]

    class Cursor:
        def __init__(self, documents):
            self.documents = documents

        async def to_list(self, _limit):
            return [dict(document) for document in self.documents]

    class Collection:
        def __init__(self, documents):
            self.documents = documents

        def find(self, _query, _projection):
            return Cursor(self.documents)

        async def update_one(self, query, update):
            item = next(document for document in self.documents if document["id"] == query["id"])
            if "$ne" in query.get("migrated_chemical_inventory_ids", {}):
                if query["migrated_chemical_inventory_ids"]["$ne"] in item.get(
                    "migrated_chemical_inventory_ids", [],
                ):
                    return SimpleNamespace(matched_count=0)
            for key, value in update.get("$inc", {}).items():
                item[key] = float(item.get(key, 0)) + value
            for key, value in update.get("$addToSet", {}).items():
                item.setdefault(key, [])
                if value not in item[key]:
                    item[key].append(value)
            item.update(update.get("$set", {}))
            return SimpleNamespace(matched_count=1)

    collections = {
        "company_inventory": Collection(company_items),
        "chemical_inventory": Collection(chemical_items),
    }

    class Database:
        def __getitem__(self, name):
            return collections[name]

        @property
        def company_inventory(self):
            return collections["company_inventory"]

        @property
        def chemical_inventory(self):
            return collections["chemical_inventory"]

    async def insert(collection, document):
        created = {**document, "id": "company-glue-l"}
        collections[collection].documents.append(created)
        return created

    monkeypatch.setattr(server, "db", Database())
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "now_iso", lambda: "2026-12-30T09:00:00+00:00")

    async def migrate_twice():
        await server.migrate_superiqfoam_glue_inventory()
        await server.migrate_superiqfoam_glue_inventory()

    asyncio.run(migrate_twice())

    by_id = {item["id"]: item for item in company_items}
    assert by_id["company-glue-kg"]["available_qty"] == 45
    assert by_id["company-glue-kg"]["migrated_chemical_inventory_ids"] == [
        "chemical-glue-kg",
    ]
    assert by_id["company-glue-l"]["unit"] == "L"
    assert by_id["company-glue-l"]["available_qty"] == 50
    assert chemical_items[0]["migrated_to_company_inventory"] == "company-glue-kg"
    assert chemical_items[1]["migrated_to_company_inventory"] == "company-glue-l"
    assert server._chemical_inventory_name_keys(chemical_items[0]) == set()


def test_new_glue_entries_are_rejected_from_superiqfoam_chemical_inventory():
    body = server.ChemicalInventoryIn(
        chemical="GLUE",
        container_type="Barrel",
        capacity=25,
        unit="kg",
        count=1,
    )
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.save_chemical_inventory(
            body,
            user={
                "id": "owner-1",
                "is_worker": False,
                "_active_company_id": "superiqfoam",
            },
        ))
    assert error.value.status_code == 409
    assert "Company Inventory" in error.value.detail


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


def test_company_inventory_update_replaces_quantity_and_audits_it_on_standalone_mongo(monkeypatch):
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

    class Admin:
        async def command(self, _command):
            return {"ok": 1.0, "isWritablePrimary": True}

    class Client:
        admin = Admin()

        async def start_session(self):
            raise AssertionError("Standalone MongoDB must not start a transaction")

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
    assert item["last_quantity_audit"]["previous_qty"] == 10
    assert item["last_quantity_audit"]["new_qty"] == 3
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
