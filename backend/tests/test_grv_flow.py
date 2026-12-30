import asyncio
import re
from copy import deepcopy

import pytest
from fastapi import HTTPException

import server


def _matches(document, query):
    for key, expected in query.items():
        if key == "$or":
            if not any(_matches(document, clause) for clause in expected):
                return False
            continue
        if key == "$and":
            if not all(_matches(document, clause) for clause in expected):
                return False
            continue
        actual = document.get(key)
        if isinstance(expected, dict):
            if "$exists" in expected and (key in document) != expected["$exists"]:
                return False
            if "$ne" in expected and actual == expected["$ne"]:
                return False
            if "$in" in expected and actual not in expected["$in"]:
                return False
            if "$nin" in expected and actual in expected["$nin"]:
                return False
            if "$lt" in expected and (actual is None or actual >= expected["$lt"]):
                return False
            if "$gte" in expected and (actual is None or actual < expected["$gte"]):
                return False
            if "$regex" in expected:
                options = re.IGNORECASE if "i" in expected.get("$options", "") else 0
                if actual is None or not re.search(expected["$regex"], str(actual), options):
                    return False
        elif actual != expected:
            return False
    return True


class FakeCollection:
    def __init__(self, documents=()):
        self.documents = [deepcopy(document) for document in documents]
        self.find_queries = []

    def find(self, query=None, projection=None):
        self.find_queries.append(deepcopy(query or {}))
        return FakeCursor([
            document for document in self.documents
            if _matches(document, query or {})
        ])

    async def find_one(self, query, projection=None):
        found = next((document for document in self.documents if _matches(document, query)), None)
        return deepcopy(found) if found else None

    async def insert_one(self, document):
        self.documents.append(deepcopy(document))

    async def delete_one(self, query):
        for index, document in enumerate(self.documents):
            if _matches(document, query):
                self.documents.pop(index)
                return type("DeleteResult", (), {"deleted_count": 1})()
        return type("DeleteResult", (), {"deleted_count": 0})()

    async def delete_many(self, query):
        before = len(self.documents)
        self.documents = [
            document for document in self.documents
            if not _matches(document, query)
        ]
        return type("DeleteResult", (), {"deleted_count": before - len(self.documents)})()

    async def find_one_and_update(self, query, update, **kwargs):
        for document in self.documents:
            if _matches(document, query):
                self._apply(document, update)
                return deepcopy(document)
        return None

    async def update_one(self, query, update, **_kwargs):
        for document in self.documents:
            if _matches(document, query):
                self._apply(document, update)
                return type("UpdateResult", (), {"matched_count": 1})()
        return type("UpdateResult", (), {"matched_count": 0})()

    async def update_many(self, query, update):
        matched = 0
        for document in self.documents:
            if _matches(document, query):
                self._apply(document, update)
                matched += 1
        return type("UpdateResult", (), {"matched_count": matched})()

    @staticmethod
    def _set_path(document, path, value):
        parts = path.split(".")
        target = document
        for part in parts[:-1]:
            target = target[int(part)] if isinstance(target, list) else target.setdefault(part, {})
        target[parts[-1]] = value

    @classmethod
    def _apply(cls, document, update):
        for path, value in update.get("$set", {}).items():
            cls._set_path(document, path, deepcopy(value))
        for path in update.get("$unset", {}):
            parts = path.split(".")
            target = document
            for part in parts[:-1]:
                target = target[int(part)] if isinstance(target, list) else target.get(part, {})
            target.pop(parts[-1], None)
        for path, value in update.get("$inc", {}).items():
            parts = path.split(".")
            target = document
            for part in parts[:-1]:
                target = target[int(part)] if isinstance(target, list) else target[part]
            target[parts[-1]] = target.get(parts[-1], 0) + value
        for path, value in update.get("$addToSet", {}).items():
            document.setdefault(path, [])
            if value not in document[path]:
                document[path].append(value)


class FakeDatabase:
    def __init__(self):
        self.collections = {
            "purchase_orders": FakeCollection([{
                "id": "po-1", "reference": "PO-1", "supplier_id": "supplier-1",
                "supplier_name": "Foam Supplier", "status": "ordered",
                "items": [{
                    "stock_id": "stock-1", "product": "Simple", "size": "910x100",
                    "quantity": 100, "received_quantity": 0, "unit_price": 10,
                }],
            }]),
            "stock": FakeCollection([{
                "id": "stock-1", "product": "Simple", "size": "910x100",
            }]),
            "stock_movements": FakeCollection(),
            "grvs": FakeCollection(),
            "buyings": FakeCollection(),
            "company_inventory": FakeCollection(),
            "company_inventory_name_claims": FakeCollection(),
            "company_inventory_daily_updates": FakeCollection(),
            "chemical_inventory": FakeCollection(),
            "reference_unit_costs": FakeCollection(),
            "raw_material_movements": FakeCollection(),
            "prices": FakeCollection(),
            "audit_log": FakeCollection(),
        }

    def __getitem__(self, name):
        return self.collections[name]

    def __getattr__(self, name):
        try:
            return self.collections[name]
        except KeyError:
            raise AttributeError(name)


class FakeCursor:
    def __init__(self, documents):
        self.documents = iter(deepcopy(documents))

    def __aiter__(self):
        return self

    async def __anext__(self):
        try:
            return next(self.documents)
        except StopIteration:
            raise StopAsyncIteration


def _install_fake_grv_dependencies(monkeypatch, fake_db):
    class NoopStockLock:
        def __init__(self, ids, **kwargs):
            self.ids = ids

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

    async def insert(collection, data):
        record = deepcopy(data)
        record.setdefault("id", f"{collection}-{len(fake_db[collection].documents) + 1}")
        await fake_db[collection].insert_one(record)
        return record

    async def update_doc(collection, record_id, data):
        await fake_db[collection].update_one({"id": record_id}, {"$set": data})
        return await fake_db[collection].find_one({"id": record_id})

    async def post_movement(stock, movement_type, quantity, user, **kwargs):
        return await insert("stock_movements", {
            "stock_id": stock["id"], "product": stock["product"], "size": stock["size"],
            "type": movement_type, "quantity": quantity, "direction": kwargs.get("direction", 1),
            "dedupe_key": kwargs.get("dedupe_key"),
            "reference": kwargs.get("reference", ""),
            "user": user["email"], "created_at": "2026-10-29T00:00:00+00:00",
            **kwargs.get("extra", {}),
        })

    monkeypatch.setattr(server, "db", fake_db)
    monkeypatch.setattr(server, "StockLock", NoopStockLock)
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "update_doc", update_doc)
    monkeypatch.setattr(server, "post_movement", post_movement)
    monkeypatch.setattr(server, "log_audit", _no_audit)
    monkeypatch.setattr(server, "next_ref", _next_grv_reference)

    async def listall(collection, *args, **kwargs):
        return deepcopy(fake_db[collection].documents)

    async def ensure_product_identification(stock, company_id):
        return {"stock_id": stock["id"], "company_id": company_id}

    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "ensure_product_identification", ensure_product_identification)


async def _no_audit(*args, **kwargs):
    return None


async def _next_grv_reference(*args, **kwargs):
    return "GRV-2026-0001"


def _grv(actual, *, sale_price_zone_1=None, sale_price_zone_2=None, vat_rate=0):
    return server.GRVIn(
        purchase_order_id="po-1",
        received_date="2026-10-29",
        received_by="Receiver",
        vat_rate=vat_rate,
        items=[server.GRVLineIn(
            stock_id="stock-1",
            purchase_order_item_index=0,
            actual_received_quantity=actual,
            accepted_quantity=actual,
            sale_price_zone_1=sale_price_zone_1,
            sale_price_zone_2=sale_price_zone_2,
        )],
    )


@pytest.mark.parametrize("vat_rate", [-0.01, 100.01])
def test_grv_vat_rate_must_be_between_zero_and_one_hundred(vat_rate):
    with pytest.raises(ValueError):
        server.GRVIn(vat_rate=vat_rate)


def test_grv_preserves_container_price_basis_for_accepted_value(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {"email": "receiver@example.test", "name": "Receiver", "_active_company_id": "test-company"}

    body = server.GRVIn(
        purchase_order_id="po-1",
        received_date="2026-10-29",
        received_by="Receiver",
        freight_cost=10500,
        items=[server.GRVLineIn(
            stock_id="stock-1",
            purchase_order_item_index=0,
            actual_received_quantity=2,
            accepted_quantity=2,
            container_count=2,
            container_capacity=100,
            price_basis="per_unit",
        )],
    )

    async def scenario():
        created = await server.create_grv(body, user)
        line = created["items"][0]
        assert created["freight_cost"] == 10500
        assert created["subtotal_accepted_value"] == 2000
        assert created["taxable_subtotal"] == 12500
        assert created["total_including_vat"] == 12500
        assert line["container_count"] == 2
        assert line["container_capacity"] == 100
        assert line["price_basis"] == "per_unit"
        assert line["total_quantity"] == 200
        assert line["total_value"] == 2000

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "user",
    [
        {
            "id": "company-owner",
            "email": "company-owner@example.test",
            "role": "user",
            "company_roles": {"test-company": "owner"},
            "_active_company_id": "test-company",
        },
        {
            "id": "other-owner",
            "email": "other-owner@example.test",
            "role": "owner",
            "_active_company_id": "test-company",
        },
    ],
)
def test_only_global_owner_can_edit_a_grv(monkeypatch, user):
    monkeypatch.setenv("ADMIN_EMAIL", "primary@example.test")
    fake_db = FakeDatabase()
    fake_db.grvs.documents = [{
        "id": "grv-edit-auth",
        "status": "draft",
        "supplier_name": "Foam Supplier",
        "purchase_order_id": "po-1",
        "items": [],
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    body = server.GRVIn(
        purchase_order_id="po-1",
        received_date="2026-10-29",
        notes="Unauthorized edit",
    )

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.edit_grv("grv-edit-auth", body, user))

    assert error.value.status_code == 403
    assert fake_db.grvs.documents[0].get("notes") != "Unauthorized edit"


@pytest.mark.parametrize("status", ["draft", "pending_inspection", "cancelled"])
def test_global_owner_can_edit_unconfirmed_or_reversed_grvs_without_changing_status(
    monkeypatch, status,
):
    monkeypatch.setenv("ADMIN_EMAIL", "primary@example.test")
    fake_db = FakeDatabase()
    fake_db.grvs.documents = [{
        "id": "grv-editable",
        "grv_number": "GRV-EDITABLE",
        "status": status,
        "supplier_name": "Foam Supplier",
        "purchase_order_id": "po-1",
        "items": [],
        "audit": [{"action": "created", "by": "receiver@example.test"}],
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "global-owner",
        "email": "primary@example.test",
        "role": "owner",
        "_active_company_id": "test-company",
    }
    body = server.GRVIn(
        purchase_order_id="po-1",
        received_date="2026-10-29",
        notes="Corrected delivery note",
        items=[server.GRVLineIn(
            stock_id="stock-1",
            purchase_order_item_index=0,
            actual_received_quantity=2,
            accepted_quantity=2,
        )],
    )

    updated = asyncio.run(server.edit_grv("grv-editable", body, owner))

    assert updated["status"] == status
    assert updated["notes"] == "Corrected delivery note"
    assert updated["items"][0]["actual_received_quantity"] == 2
    assert updated["audit"][-1]["action"] == "edited"


def test_global_owner_edits_confirmed_grv_by_adjusting_stock_and_purchase_order(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "primary@example.test")
    fake_db = FakeDatabase()
    fake_db.purchase_orders.documents[0]["items"][0]["quantity"] = 2
    fake_db.purchase_orders.documents[0]["items"][0]["received_quantity"] = 2
    fake_db.purchase_orders.documents[0]["items"].append({
        "stock_id": "stock-2", "product": "Foam", "size": "20x20",
        "quantity": 20, "received_quantity": 0, "unit_price": 20,
    })
    fake_db.stock.documents.append({
        "id": "stock-2", "product": "Foam", "size": "20x20", "opening": 0,
    })
    fake_db.stock_movements.documents = [{
        "id": "grv-receipt-stock-1",
        "stock_id": "stock-1",
        "product": "Simple",
        "size": "910x100",
        "type": "purchase",
        "direction": 1,
        "quantity": 2,
        "grv_id": "grv-confirmed",
        "grv_number": "GRV-CONFIRMED",
        "batch_id": "grv:grv-confirmed:stock-1",
        "unit_cost": 10,
        "historical_cost_status": "verified",
        "created_at": "2026-10-29T00:00:00+00:00",
    }]
    fake_db.grvs.documents = [{
        "id": "grv-confirmed",
        "grv_number": "GRV-CONFIRMED",
        "status": "completed",
        "purpose": "selling",
        "purchase_order_id": "po-1",
        "supplier_name": "Foam Supplier",
        "items": [{
            "stock_id": "stock-1",
            "product": "Simple",
            "size": "910x100",
            "purchase_order_item_index": 0,
            "actual_received_quantity": 2,
            "accepted_quantity": 2,
            "unit_cost": 10,
            "total_value": 20,
        }],
        "movement_ids": ["grv-receipt-stock-1"],
        "audit": [{"action": "confirmed", "by": "primary@example.test"}],
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    monkeypatch.setattr(server, "new_id", lambda: "grv-edit-operation")
    owner = {
        "id": "global-owner",
        "email": "primary@example.test",
        "role": "owner",
        "_active_company_id": "test-company",
    }
    original_items = deepcopy(fake_db.grvs.documents[0]["items"])
    original_movement_ids = deepcopy(fake_db.grvs.documents[0]["movement_ids"])
    body = server.GRVIn(
        purchase_order_id="po-1",
        supplier_name="Foam Supplier",
        received_date="2026-10-29",
        items=[
            server.GRVLineIn(
                stock_id="stock-1",
                purchase_order_item_index=0,
                actual_received_quantity=1,
                accepted_quantity=1,
            ),
            server.GRVLineIn(
                stock_id="stock-2",
                purchase_order_item_index=1,
                actual_received_quantity=2,
                accepted_quantity=2,
            ),
        ],
    )

    updated = asyncio.run(server.edit_grv("grv-confirmed", body, owner))

    assert updated["status"] == "partially_received"
    assert updated["items"][0]["accepted_quantity"] == 1
    assert updated["items"][1]["accepted_quantity"] == 2
    po = fake_db.purchase_orders.documents[0]
    assert po["items"][0]["received_quantity"] == 1
    assert po["items"][1]["received_quantity"] == 2
    adjustments = [
        movement for movement in fake_db.stock_movements.documents
        if movement.get("type") == "adjustment"
    ]
    assert {(item["stock_id"], item["direction"], item["quantity"]) for item in adjustments} == {
        ("stock-1", -1, 1),
        ("stock-2", 1, 2),
    }
    added_stock_movement = next(item for item in adjustments if item["stock_id"] == "stock-2")
    assert added_stock_movement["unit_cost"] == 20
    assert added_stock_movement["total_value"] == 40
    assert added_stock_movement["batch_allocations"][0]["unit_cost"] == 20

    fake_db.grvs.documents[0].update({
        "status": "editing",
        "edit_operation_id": "grv-edit-operation",
        "edit_original_status": "completed",
        "edit_original_items": original_items,
        "edit_original_movement_ids": original_movement_ids,
        "edit_pending_payload": body.model_dump(mode="json"),
    })
    resumed = asyncio.run(server.edit_grv("grv-confirmed", body, owner))
    assert resumed["status"] == "partially_received"
    assert len([
        movement for movement in fake_db.stock_movements.documents
        if movement.get("type") == "adjustment"
    ]) == 2
    assert fake_db.purchase_orders.documents[0]["items"][0]["received_quantity"] == 1

    second_body = server.GRVIn(**{**body.model_dump(), "notes": "Second edit"})
    updated_again = asyncio.run(server.edit_grv("grv-confirmed", second_body, owner))
    assert updated_again["notes"] == "Second edit"
    assert len([
        movement for movement in fake_db.stock_movements.documents
        if movement.get("type") == "adjustment"
    ]) == 2
    assert fake_db.purchase_orders.documents[0]["items"][0]["received_quantity"] == 1
    assert fake_db.purchase_orders.documents[0]["items"][1]["received_quantity"] == 2


def test_confirmed_grv_cannot_remove_stock_already_consumed(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "primary@example.test")
    fake_db = FakeDatabase()
    fake_db.purchase_orders.documents[0]["items"][0]["quantity"] = 2
    fake_db.purchase_orders.documents[0]["items"][0]["received_quantity"] = 2
    fake_db.stock_movements.documents = [
        {
            "id": "grv-receipt",
            "stock_id": "stock-1",
            "product": "Simple",
            "size": "910x100",
            "type": "purchase",
            "direction": 1,
            "quantity": 2,
            "grv_id": "grv-consumed",
            "grv_number": "GRV-CONSUMED",
            "batch_id": "grv:grv-consumed:stock-1",
            "unit_cost": 10,
            "historical_cost_status": "verified",
            "created_at": "2026-10-29T00:00:00+00:00",
        },
        {
            "id": "consumed",
            "stock_id": "stock-1",
            "product": "Simple",
            "size": "910x100",
            "type": "invoice",
            "direction": -1,
            "quantity": 2,
            "batch_allocations": [{
                "batch_id": "grv:grv-consumed:stock-1",
                "quantity": 2,
                "grv_id": "grv-consumed",
            }],
            "created_at": "2026-10-30T00:00:00+00:00",
        },
    ]
    fake_db.grvs.documents = [{
        "id": "grv-consumed",
        "grv_number": "GRV-CONSUMED",
        "status": "completed",
        "purpose": "selling",
        "purchase_order_id": "po-1",
        "supplier_name": "Foam Supplier",
        "items": [{
            "stock_id": "stock-1",
            "product": "Simple",
            "size": "910x100",
            "purchase_order_item_index": 0,
            "actual_received_quantity": 2,
            "accepted_quantity": 2,
            "unit_cost": 10,
            "total_value": 20,
        }],
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "global-owner",
        "email": "primary@example.test",
        "role": "owner",
        "_active_company_id": "test-company",
    }
    body = server.GRVIn(
        purchase_order_id="po-1",
        supplier_name="Foam Supplier",
        received_date="2026-10-29",
        items=[server.GRVLineIn(
            stock_id="stock-1",
            purchase_order_item_index=0,
            actual_received_quantity=1,
            accepted_quantity=1,
        )],
    )

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.edit_grv("grv-consumed", body, owner))

    assert error.value.status_code == 409
    assert fake_db.grvs.documents[0]["status"] == "completed"
    assert fake_db.purchase_orders.documents[0]["items"][0]["received_quantity"] == 2


def test_confirmed_raw_material_grv_edit_applies_inventory_difference(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "primary@example.test")
    fake_db = FakeDatabase()
    fake_db.company_inventory.documents = [{
        "id": "inventory-glue",
        "name": "Glue",
        "category": "Glue",
        "size": "1",
        "unit": "kg",
        "loose_units": 5,
    }]
    line = {
        "product": "Glue",
        "size": "1",
        "category": "Glue",
        "unit": "kg",
        "container_type": "Barrel",
        "actual_received_quantity": 5,
        "accepted_quantity": 5,
        "rejected_quantity": 0,
        "damaged_quantity": 0,
        "unit_cost": 2,
    }
    key = server._raw_key(line)
    fake_db.raw_material_movements.documents = [{
        "id": "raw-receipt",
        "dedupe_key": f"grv-raw:in:grv-raw-edit:{key}",
        "grv_id": "grv-raw-edit",
        "collection": "company_inventory",
        "target_id": "inventory-glue",
        "quantity": 5,
        "direction": 1,
        "product": "Glue",
    }]
    fake_db.grvs.documents = [{
        "id": "grv-raw-edit",
        "grv_number": "GRV-RAW-EDIT",
        "status": "completed",
        "purpose": "raw_material",
        "is_chemical": False,
        "supplier_name": "Foam Supplier",
        "items": [line],
        "audit": [{"action": "confirmed", "by": "primary@example.test"}],
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "global-owner",
        "email": "primary@example.test",
        "role": "owner",
        "_active_company_id": "test-company",
    }
    body = server.GRVIn(
        supplier_name="Foam Supplier",
        received_date="2026-10-29",
        purpose="raw_material",
        items=[server.GRVLineIn(
            product="Glue",
            size="1",
            category="Glue",
            unit="kg",
            container_type="Barrel",
            actual_received_quantity=3,
            accepted_quantity=3,
            unit_cost=2,
        )],
    )

    updated = asyncio.run(server.edit_grv("grv-raw-edit", body, owner))

    assert updated["items"][0]["accepted_quantity"] == 3
    assert fake_db.company_inventory.documents[0]["loose_units"] == 3
    correction = next(
        movement for movement in fake_db.raw_material_movements.documents
        if movement.get("dedupe_key", "").startswith("grv-raw-edit:")
    )
    assert correction["quantity"] == 2
    assert correction["direction"] == -1


def test_superiqfoam_glue_grv_is_posted_to_company_inventory_even_if_marked_chemical(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.company_inventory.documents = [{
        "id": "company-glue",
        "name": "Glue",
        "category": "Glue",
        "unit": "kg",
        "aliases": ["GLUE", "Adhesive"],
        "system_default_key": "glue",
        "available_qty": 0,
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    company_context = server.active_company_id.set("superiqfoam")
    try:
        collection, target = asyncio.run(server._raw_inventory_target(
            {
                "product": "GLUE",
                "size": "25",
                "unit": "kg",
                "category": "Chemical",
            },
            is_chemical=True,
        ))
    finally:
        server.active_company_id.reset(company_context)

    assert collection == "company_inventory"
    assert target["id"] == "company-glue"
    assert fake_db.chemical_inventory.documents == []


def test_raw_material_value_preview_and_confirmation_only_update_values(monkeypatch):
    fake_db = FakeDatabase()
    incorrect_raw = {
        "id": "grv-raw-glue",
        "grv_number": "GRV-RAW-GLUE",
        "purpose": "raw_material",
        "is_chemical": False,
        "status": "completed",
        "items": [{
            "product": "Glue",
            "category": "Glue",
            "size": "20",
            "unit": "KGR",
            "accepted_quantity": 20,
            "actual_received_quantity": 20,
            "container_count": 20,
            "container_capacity": 20,
            "total_quantity": 400,
            "unit_cost": 1050,
            "total_value": 420000,
        }],
        "total_including_vat": 500000,
        "freight_cost": 120,
        "vat_rate": 15,
        "audit": [],
    }
    correct_raw = {
        "id": "grv-raw-fabric",
        "grv_number": "GRV-RAW-FABRIC",
        "purpose": "raw_material",
        "is_chemical": False,
        "items": [{
            "product": "Fabric",
            "category": "Fabric",
            "unit": "pcs",
            "accepted_quantity": 4,
            "unit_cost": 2.005,
            "total_value": 8.02,
        }],
        "total_including_vat": 8.02,
        "audit": [],
    }
    missing_total_raw = {
        "id": "grv-raw-no-total",
        "grv_number": "GRV-RAW-NO-TOTAL",
        "purpose": "raw_material",
        "is_chemical": False,
        "items": [{
            "product": "Plastic",
            "category": "Plastic Rolls",
            "unit": "L",
            "accepted_quantity": 3,
            "unit_cost": 2,
            "total_value": 12,
        }],
        "audit": [],
    }
    chemical = {
        "id": "grv-chemical",
        "grv_number": "GRV-CHEMICAL",
        "purpose": "raw_material",
        "is_chemical": True,
        "items": [{
            "product": "Chemical",
            "category": "Chemical",
            "unit": "KGR",
            "accepted_quantity": 20,
            "container_capacity": 20,
            "unit_cost": 1050,
            "total_value": 420000,
        }],
        "total_including_vat": 500000,
        "audit": [],
    }
    selling = {
        "id": "grv-selling",
        "grv_number": "GRV-SELLING",
        "purpose": "selling",
        "items": [{
            "accepted_quantity": 20,
            "unit": "KGR",
            "container_capacity": 20,
            "unit_cost": 1050,
            "total_value": 420000,
        }],
        "total_including_vat": 500000,
    }
    fake_db.grvs.documents = [
        incorrect_raw, correct_raw, missing_total_raw, chemical, selling,
    ]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    monkeypatch.setattr(
        server,
        "tenant_database",
        lambda _client, _base_db, _company_id: fake_db,
    )
    owner = {
        "id": "owner-1",
        "email": "owner@example.test",
        "_active_company_id": "test-company",
        "_active_role": "owner",
    }

    original_chemical = deepcopy(chemical)
    original_selling = deepcopy(selling)
    preview = asyncio.run(server.preview_raw_material_grv_value_recalculation(owner))
    assert preview["company_profile_id"] == "test-company"
    assert preview["change_count"] == 2
    assert {item["grv_id"] for item in preview["items"]} == {
        "grv-raw-glue", "grv-raw-fabric", "grv-raw-no-total",
    }
    glue_preview = next(item for item in preview["items"] if item["grv_id"] == "grv-raw-glue")
    assert (glue_preview["previous_value"], glue_preview["new_value"], glue_preview["difference"]) == (
        420000, 21000, -399000,
    )
    assert not next(item for item in preview["items"] if item["grv_id"] == "grv-raw-fabric")["change_required"]
    assert preview["manual_review_grvs"] == [{
        "grv_id": "grv-raw-no-total",
        "grv_number": "GRV-RAW-NO-TOTAL",
        "reasons": ["Missing or invalid Total Including VAT"],
    }]
    assert fake_db.grvs.documents[0]["items"][0]["total_value"] == 420000

    confirm_body = server.GRVRawValueRecalculationIn(items=[
        server.GRVRawValueRecalculationItemIn(
            grv_id=item["grv_id"],
            line_index=item["line_index"],
            previous_value=item["previous_value"],
            new_value=item["new_value"],
        )
        for item in preview["items"] if item["change_required"]
    ], company_profile_id=preview["company_profile_id"])
    result = asyncio.run(server.confirm_raw_material_grv_value_recalculation(confirm_body, owner))

    saved_glue = fake_db.grvs.documents[0]
    saved_missing_total = fake_db.grvs.documents[2]
    assert result["recalculated_lines"] == 2
    assert result["manual_review_grvs"] == ["GRV-RAW-NO-TOTAL"]
    assert saved_glue["items"][0]["total_value"] == 21000
    assert saved_glue["items"][0]["actual_received_quantity"] == 20
    assert saved_glue["items"][0]["accepted_quantity"] == 20
    assert saved_glue["items"][0]["unit_cost"] == 1050
    assert saved_glue["items"][0]["total_quantity"] == 400
    assert saved_glue["total_including_vat"] == 500000
    assert saved_glue["freight_cost"] == 120
    assert saved_glue["vat_rate"] == 15
    assert saved_missing_total["items"][0]["total_value"] == 6
    assert "total_including_vat" not in saved_missing_total
    assert len(saved_glue["audit"]) == 1
    assert saved_glue["audit"][0]["by"] == owner["email"]
    assert saved_glue["audit"][0]["changes"][0]["previous_value"] == 420000
    assert saved_glue["audit"][0]["changes"][0]["new_value"] == 21000
    assert fake_db.grvs.documents[3] == original_chemical
    assert fake_db.grvs.documents[4] == original_selling
    assert fake_db.stock_movements.documents == []
    repeated_preview = asyncio.run(server.preview_raw_material_grv_value_recalculation(owner))
    assert repeated_preview["change_count"] == 0
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.confirm_raw_material_grv_value_recalculation(confirm_body, owner))
    assert error.value.status_code == 409


def test_only_company_owners_can_preview_raw_material_value_changes(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents = [{
        "id": "grv-legacy",
        "purpose": "raw_material",
        "status": "completed",
        "items": [{"accepted_quantity": 1, "unit_cost": 10, "total_value": 10}],
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.preview_raw_material_grv_value_recalculation({
            "id": "admin-1",
            "email": "admin@example.test",
            "_active_company_id": "test-company",
            "_active_role": "admin",
        }))

    assert error.value.status_code == 403


def test_raw_value_recalculation_is_scoped_to_active_company(monkeypatch):
    fake_db = FakeDatabase()
    company_a = {
        "id": "grv-company-a",
        "company_id": "company-a",
        "purpose": "raw_material",
        "is_chemical": False,
        "items": [{"accepted_quantity": 2, "unit": "kg", "unit_cost": 5, "total_value": 20}],
        "total_including_vat": 20,
    }
    company_b = {
        "id": "grv-company-b",
        "company_id": "company-b",
        "purpose": "raw_material",
        "is_chemical": False,
        "items": [{"accepted_quantity": 3, "unit": "pcs", "unit_cost": 7, "total_value": 63}],
        "total_including_vat": 63,
    }
    fake_db.grvs.documents = [company_a, company_b]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    monkeypatch.setattr(
        server,
        "tenant_database",
        lambda _client, _base_db, company_id: server.ScopedDatabase(
            None, fake_db, company_id,
        ),
    )
    company_token = server.active_company_id.set("company-b")
    owner = {
        "id": "owner-a",
        "email": "owner-a@example.test",
        "_active_company_id": "company-a",
        "_active_role": "owner",
    }
    try:
        preview = asyncio.run(server.preview_raw_material_grv_value_recalculation(owner))
        assert preview["company_profile_id"] == "company-a"
        assert {item["grv_id"] for item in preview["items"]} == {"grv-company-a"}
        mismatched_request = server.GRVRawValueRecalculationIn(items=[
            server.GRVRawValueRecalculationItemIn(
                grv_id="grv-company-a",
                line_index=0,
                previous_value=20,
                new_value=10,
            ),
        ], company_profile_id="company-b")
        with pytest.raises(HTTPException) as mismatch_error:
            asyncio.run(server.confirm_raw_material_grv_value_recalculation(mismatched_request, owner))
        assert mismatch_error.value.status_code == 409
        request = server.GRVRawValueRecalculationIn(items=[
            server.GRVRawValueRecalculationItemIn(
                grv_id="grv-company-a",
                line_index=0,
                previous_value=20,
                new_value=10,
            ),
        ], company_profile_id=preview["company_profile_id"])
        asyncio.run(server.confirm_raw_material_grv_value_recalculation(request, owner))
        assert fake_db.grvs.documents[0]["items"][0]["total_value"] == 10
        assert fake_db.grvs.documents[1]["items"][0]["total_value"] == 63
    finally:
        server.active_company_id.reset(company_token)

    assert fake_db.grvs.documents[0]["items"][0]["total_value"] == 10
    assert fake_db.grvs.documents[1] == company_b


def test_global_owner_can_override_and_reset_grv_total_only_in_superiqfoam(monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "primary@example.test")
    fake_db = FakeDatabase()
    fake_db.grvs.documents = [{
        "id": "grv-total-override",
        "grv_number": "GRV-OVERRIDE",
        "status": "completed",
        "updated_at": "2026-11-01T10:00:00+00:00",
        "items": [{"accepted_quantity": 2, "unit_cost": 50}],
        "vat_rate": 15,
        "freight_cost": 0,
        "audit": [],
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)

    async def scenario():
        owner = {
            "id": "owner-1",
            "email": "primary@example.test",
            "role": "owner",
            "_active_company_id": "superiqfoam",
        }
        updated = await server.update_grv_total_including_vat(
            "grv-total-override",
            server.GRVTotalOverrideIn(total_including_vat=88552000),
            owner,
        )
        assert updated["total_including_vat"] == 88552000
        assert updated["total_including_vat_override"] == 88552000
        assert updated["subtotal_accepted_value"] == 100
        assert updated["items"][0]["accepted_quantity"] == 2
        assert updated["status"] == "completed"
        assert updated["audit"][-1]["action"] == "total_including_vat_overridden"
        assert fake_db.stock_movements.documents == []

        reset = await server.update_grv_total_including_vat(
            "grv-total-override",
            server.GRVTotalOverrideIn(total_including_vat=None),
            owner,
        )
        assert reset["total_including_vat"] == 115
        assert "total_including_vat_override" not in reset
        assert reset["audit"][-1]["action"] == "total_including_vat_override_cleared"

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "user",
    [
        {
            "id": "owner-1", "email": "primary@example.test", "role": "owner",
            "_active_company_id": "iqfoam-manufactoring",
        },
        {
            "id": "company-admin", "email": "primary@example.test", "role": "admin",
            "_active_company_id": "superiqfoam",
        },
    ],
)
def test_only_global_owner_in_superiqfoam_can_override_grv_total(monkeypatch, user):
    monkeypatch.setenv("ADMIN_EMAIL", "primary@example.test")
    fake_db = FakeDatabase()
    fake_db.grvs.documents = [{
        "id": "grv-total-override",
        "status": "completed",
        "items": [{"accepted_quantity": 2, "unit_cost": 50}],
        "vat_rate": 15,
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.update_grv_total_including_vat(
            "grv-total-override",
            server.GRVTotalOverrideIn(total_including_vat=200),
            user,
        ))

    assert error.value.status_code == 403
    assert "total_including_vat_override" not in fake_db.grvs.documents[0]


def test_owner_can_correct_selected_thousandfold_grv_prices_without_changing_stock_or_status(monkeypatch):
    fake_db = FakeDatabase()
    incorrect_totals = [88552000, 143458400, 88550000]
    fake_db.grvs.documents = [
        {
            "id": f"grv-overpriced-{index}",
            "grv_number": f"GRV-OVERPRICED-{index}",
            "status": "completed",
            "updated_at": "2026-11-01T10:00:00+00:00",
            "items": [{
                "accepted_quantity": 1000,
                "container_count": 1000,
                "unit_cost": amount / 1000,
                "total_quantity": 1000,
                "total_value": amount,
            }],
            "freight_cost": 0,
            "vat_rate": 0,
            "subtotal_accepted_value": amount,
            "taxable_subtotal": amount,
            "vat_amount": 0,
            "total_including_vat": amount,
        }
        for index, amount in enumerate(incorrect_totals, start=1)
    ]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "owner-1",
        "email": "owner@example.test",
        "_active_company_id": "test-company",
        "_active_role": "owner",
    }
    request = server.GRVPriceCorrectionIn(items=[
        {"id": f"grv-overpriced-{index}", "expected_total": amount}
        for index, amount in enumerate(incorrect_totals, start=1)
    ])

    result = asyncio.run(server.correct_grv_prices_by_1000(request, owner))

    assert result == {
        "corrected_grvs": 3,
        "previous_total_including_vat": 320560400,
        "total_including_vat": 320560.4,
        "inventory_changed": False,
        "statuses_changed": False,
    }
    for saved, previous_amount in zip(fake_db.grvs.documents, incorrect_totals):
        assert saved["items"][0]["unit_cost"] == previous_amount / 1_000_000
        assert saved["items"][0]["total_value"] == previous_amount / 1000
        assert saved["subtotal_accepted_value"] == previous_amount / 1000
        assert saved["total_including_vat"] == previous_amount / 1000
        assert saved["price_scale_correction"]["factor"] == 1000
        assert saved["status"] == "completed"
    assert fake_db.stock_movements.documents == []

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.correct_grv_prices_by_1000(request, owner))
    assert error.value.status_code == 409
    assert fake_db.grvs.documents[0]["items"][0]["unit_cost"] == 88.552


def test_grv_price_correction_rejects_stale_preview_without_writing(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents = [{
        "id": "grv-changed",
        "grv_number": "GRV-CHANGED",
        "status": "completed",
        "items": [{
            "accepted_quantity": 1000,
            "unit_cost": 88552,
            "total_value": 88552000,
        }],
        "freight_cost": 0,
        "vat_rate": 0,
        "total_including_vat": 88552000,
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "owner-1",
        "email": "owner@example.test",
        "_active_company_id": "test-company",
        "_active_role": "owner",
    }
    request = server.GRVPriceCorrectionIn(items=[
        {"id": "grv-changed", "expected_total": 88553000},
    ])

    with pytest.raises(HTTPException) as error:
        asyncio.run(server.correct_grv_prices_by_1000(request, owner))

    assert error.value.status_code == 409
    assert fake_db.grvs.documents[0]["items"][0]["unit_cost"] == 88552
    assert "price_scale_correction" not in fake_db.grvs.documents[0]


def test_grv_price_correction_scales_freight_and_vat(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents = [{
        "id": "grv-with-freight",
        "grv_number": "GRV-WITH-FREIGHT",
        "status": "completed",
        "items": [{
            "accepted_quantity": 1000,
            "container_count": 1000,
            "unit_cost": 88551,
            "total_quantity": 1000,
            "total_value": 88551000,
        }],
        "freight_cost": 1000,
        "vat_rate": 15,
        "total_including_vat": 101834800,
    }]
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "owner-1",
        "email": "owner@example.test",
        "_active_company_id": "test-company",
        "_active_role": "owner",
    }
    request = server.GRVPriceCorrectionIn(items=[
        {"id": "grv-with-freight", "expected_total": 101834800},
    ])

    asyncio.run(server.correct_grv_prices_by_1000(request, owner))

    saved = fake_db.grvs.documents[0]
    assert saved["freight_cost"] == 1
    assert saved["subtotal_accepted_value"] == 88551
    assert saved["taxable_subtotal"] == 88552
    assert saved["vat_amount"] == 13282.8
    assert saved["total_including_vat"] == 101834.8


def test_partial_grvs_update_po_and_stock_once_without_creating_buyings(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {"email": "receiver@example.test", "name": "Receiver", "_active_company_id": "test-company"}

    async def scenario():
        first = await server.create_grv(_grv(40, vat_rate=15), user)
        assert first["vat_rate"] == 15
        first = await server.confirm_grv(first["id"], user)
        assert first["status"] == "partially_received"
        assert fake_db.purchase_orders.documents[0]["items"][0]["received_quantity"] == 40

        second = await server.create_grv(_grv(35), user)
        second = await server.confirm_grv(second["id"], user)
        assert second["status"] == "partially_received"
        assert fake_db.purchase_orders.documents[0]["items"][0]["received_quantity"] == 75
        assert len(fake_db.stock_movements.documents) == 2
        assert sum(item["quantity"] for item in fake_db.stock_movements.documents) == 75
        assert len({item["dedupe_key"] for item in fake_db.stock_movements.documents}) == 2
        assert all(item["batch_id"].startswith("grv:") for item in fake_db.stock_movements.documents)
        assert all(item["batch_quantity"] == item["quantity"] for item in fake_db.stock_movements.documents)
        stock = server.apply_stock_movements(
            deepcopy(fake_db.stock.documents[0]), fake_db.stock_movements.documents,
        )
        assert stock["current"] == 75
        assert fake_db.buyings.documents == []

        with pytest.raises(HTTPException) as duplicate:
            await server.confirm_grv(second["id"], user)
        assert duplicate.value.status_code == 409

    asyncio.run(scenario())


def test_intercompany_invoice_grv_creates_new_stock_without_inventing_sale_prices(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    monkeypatch.setattr(server, "base_db", type("SharedDatabase", (), {
        "intercompany_order_requests": FakeCollection([{
            "id": "request-1",
            "invoice_id": "invoice-1",
            "requesting_company_id": "test-company",
            "invoice_sent": True,
        }]),
    })())
    user = {
        "email": "receiver@example.test",
        "name": "Receiver",
        "_active_company_id": "test-company",
    }

    async def scenario():
        draft = await server.create_grv(server.GRVIn(
            purpose="selling",
            supplier_name="Intercompany supplier",
            source_intercompany_invoice_id="invoice-1",
            source_intercompany_category="selling_product",
            received_date="2026-10-29",
            items=[server.GRVLineIn(
                new_product=True,
                product="New foam",
                size="900x50",
                actual_received_quantity=3,
                accepted_quantity=3,
                unit_cost=85,
            )],
        ), user)
        assert draft["status"] == "draft"
        assert draft["source_intercompany_invoice_id"] == "invoice-1"
        assert draft["source_intercompany_category"] == "selling_product"

        confirmed = await server.confirm_grv(draft["id"], user)
        assert confirmed["status"] == "completed"
        assert any(
            item["product"] == "New foam" and item["size"] == "900x50"
            for item in fake_db.stock.documents
        )
        assert fake_db.prices.documents == []
        assert sum(item["quantity"] for item in fake_db.stock_movements.documents) == 3

        duplicate = await server.create_grv(server.GRVIn(
            purpose="selling",
            supplier_name="Intercompany supplier",
            source_intercompany_invoice_id="invoice-1",
            source_intercompany_category="selling_product",
            received_date="2026-10-29",
            items=[],
        ), user)
        assert duplicate["id"] == draft["id"]
        assert len(fake_db.grvs.documents) == 1

    asyncio.run(scenario())


def test_intercompany_grv_automatically_uses_existing_stock_product(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    existing_stock = fake_db.stock.documents[0]

    async def find_existing_stock(product, size, company_id):
        assert product == "Simple"
        assert size == "910x100"
        assert company_id == "superiqfoam"
        return deepcopy(existing_stock)

    monkeypatch.setattr(server, "find_stock_by_identity", find_existing_stock)
    token = server.active_company_id.set("superiqfoam")
    try:
        items = asyncio.run(server._grv_items_from_request([
            server.GRVLineIn(
                new_product=True,
                product="Simple",
                size="910x100",
                actual_received_quantity=4,
                accepted_quantity=4,
                unit_cost=85,
            ),
        ]))
        assert len(items) == 1
        assert items[0]["stock_id"] == existing_stock["id"]
        assert items[0]["product"] == existing_stock["product"]
        assert items[0]["size"] == existing_stock["size"]
        assert items[0]["new_product"] is False
        assert items[0]["actual_received_quantity"] == 4
        assert items[0]["accepted_quantity"] == 4
    finally:
        server.active_company_id.reset(token)


@pytest.mark.parametrize(
    ("category", "is_chemical", "line", "target_collection", "target_field"),
    [
        (
            "raw_material", False,
            {"product": "Glue", "size": "25", "unit": "kg", "category": "Glue"},
            "company_inventory", "available_qty",
        ),
        (
            "chemical", True,
            {"product": "Resin", "size": "25", "unit": "L", "container_type": "Barrel"},
            "chemical_inventory", "count",
        ),
    ],
)
def test_intercompany_invoice_raw_and_chemical_grvs_post_to_their_inventory(
    monkeypatch, category, is_chemical, line, target_collection, target_field,
):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    monkeypatch.setattr(server, "base_db", type("SharedDatabase", (), {
        "intercompany_order_requests": FakeCollection([{
            "id": "request-1",
            "invoice_id": "invoice-1",
            "requesting_company_id": "superiqfoam",
            "invoice_sent": True,
        }]),
    })())
    user = {
        "email": "receiver@example.test",
        "name": "Receiver",
        "_active_company_id": "superiqfoam",
    }

    async def scenario():
        company_context = server.active_company_id.set("superiqfoam")
        try:
            draft = await server.create_grv(server.GRVIn(
                purpose="raw_material",
                is_chemical=is_chemical,
                supplier_name="Intercompany supplier",
                source_intercompany_invoice_id="invoice-1",
                source_intercompany_category=category,
                received_date="2026-10-29",
                items=[server.GRVLineIn(
                    **line,
                    actual_received_quantity=4,
                    accepted_quantity=4,
                    unit_cost=12,
                )],
            ), user)
            confirmed = await server.confirm_grv(draft["id"], user)
            assert confirmed["status"] == "completed"
            target = (
                next(
                    item for item in fake_db.company_inventory.documents
                    if item.get("system_default_key") == "glue"
                )
                if target_collection == "company_inventory"
                else fake_db[target_collection].documents[0]
            )
            assert target[target_field] == 4
        finally:
            server.active_company_id.reset(company_context)

    asyncio.run(scenario())


@pytest.mark.parametrize("initial_status", ["completed", "reversing"])
def test_grv_reversal_batches_stock_history_reads_and_retries_interrupted_reversals(
    monkeypatch, initial_status,
):
    fake_db = FakeDatabase()
    fake_db.stock.documents.append({
        "id": "stock-2", "product": "Simple", "size": "1200x100",
    })
    fake_db.grvs.documents.append({
        "id": "grv-1", "grv_number": "GRV-1", "status": initial_status,
        "items": [
            {"stock_id": "stock-1", "product": "Simple", "size": "910x100",
             "accepted_quantity": 3, "unit_cost": 4},
            {"stock_id": "stock-2", "product": "Simple", "size": "1200x100",
             "accepted_quantity": 2, "unit_cost": 5},
        ],
    })
    fake_db.stock_movements.documents.extend([
        {"id": "receipt-1", "stock_id": "stock-1", "type": "purchase",
         "direction": 1, "quantity": 10, "dedupe_key": "grv:grv-1:stock-1",
         "unit_cost": 4, "historical_cost_status": "verified", "batch_id": "receipt-1"},
        {"id": "invoice-1", "stock_id": "stock-1", "type": "invoice",
         "direction": -1, "quantity": 2},
        {"id": "receipt-2", "stock_id": "stock-2", "type": "purchase",
         "direction": 1, "quantity": 5, "dedupe_key": "grv:grv-1:stock-2",
         "unit_cost": 5, "historical_cost_status": "verified", "batch_id": "receipt-2"},
    ])
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "email": "admin@example.test", "_active_role": "admin",
        "_active_company_id": "test-company",
    }

    async def scenario():
        result = await server.reverse_grv(
            "grv-1", server.ReasonIn(reason="Incorrect delivery"), user,
        )
        assert result["status"] == "cancelled"
        reversals = [
            movement for movement in fake_db.stock_movements.documents
            if movement.get("reverses_grv")
        ]
        assert {movement["stock_id"]: movement["quantity"] for movement in reversals} == {
            "stock-1": 3, "stock-2": 2,
        }
        assert len(fake_db.stock_movements.find_queries) == 2
        assert len(fake_db.stock_movements.documents) == 5

    asyncio.run(scenario())


@pytest.mark.parametrize("initial_status", ["completed", "reversing"])
def test_permanent_grv_delete_reverses_full_stock_quantity_even_if_already_used(
    monkeypatch, initial_status,
):
    fake_db = FakeDatabase()
    fake_db.grvs.documents.append({
        "id": "grv-delete-stock",
        "grv_number": "GRV-DELETE-STOCK",
        "status": initial_status,
        "received_date": "2026-10-29",
        "items": [{
            "stock_id": "stock-1",
            "product": "Simple",
            "size": "910x100",
            "accepted_quantity": 20,
            "actual_received_quantity": 20,
            "unit_cost": 10,
        }],
    })
    fake_db.stock.documents[0]["opening"] = 0
    fake_db.stock_movements.documents.extend([
        {
            "id": "receipt-20", "stock_id": "stock-1", "type": "purchase",
            "direction": 1, "quantity": 20, "dedupe_key": "grv:grv-delete-stock:stock-1",
            "unit_cost": 10, "historical_cost_status": "verified",
            "batch_id": "receipt-20", "created_at": "2026-10-29T00:00:00+00:00",
        },
        {
            "id": "used-15", "stock_id": "stock-1", "type": "invoice",
            "direction": -1, "quantity": 15, "created_at": "2026-10-30T00:00:00+00:00",
        },
    ])
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    monkeypatch.setattr(server, "log_audit", _no_audit)
    owner = {
        "id": "owner", "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "test-company",
    }

    asyncio.run(server.delete_grv(
        "grv-delete-stock", server.GRVDeleteIn(), owner,
    ))

    assert not any(item["id"] == "grv-delete-stock" for item in fake_db.grvs.documents)
    reversal = next(
        movement for movement in fake_db.stock_movements.documents
        if movement.get("reverses_grv") is True
        and movement.get("grv_id") == "grv-delete-stock"
    )
    assert reversal["quantity"] == 20
    assert reversal["direction"] == -1
    stock = server.apply_stock_movements(
        deepcopy(fake_db.stock.documents[0]), fake_db.stock_movements.documents,
    )
    assert stock["current"] == -15


def test_permanent_grv_delete_waits_for_stock_operation_to_finish(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents.append({
        "id": "grv-locked-stock",
        "grv_number": "GRV-LOCKED-STOCK",
        "status": "completed",
        "items": [{
            "stock_id": "stock-1",
            "product": "Simple",
            "size": "910x100",
            "accepted_quantity": 2,
            "actual_received_quantity": 2,
            "unit_cost": 10,
        }],
    })
    fake_db.stock.documents[0].update({
        "opening": 0,
        "lock": True,
        "lock_at": server.datetime.now(server.timezone.utc),
        "lock_token": "another-operation",
    })
    fake_db.stock_movements.documents.append({
        "id": "receipt-2",
        "stock_id": "stock-1",
        "type": "purchase",
        "direction": 1,
        "quantity": 2,
        "dedupe_key": "grv:grv-locked-stock:stock-1",
        "unit_cost": 10,
        "historical_cost_status": "verified",
    })
    real_stock_lock = server.StockLock
    lock_options = {}
    lock_attempts = 0
    _install_fake_grv_dependencies(monkeypatch, fake_db)

    class TrackingStockLock(real_stock_lock):
        def __init__(self, ids, **kwargs):
            lock_options.update(kwargs)
            super().__init__(ids, **kwargs)

    async def release_lock_after_retry(_):
        nonlocal lock_attempts
        lock_attempts += 1
        if lock_attempts == 55:
            await fake_db.stock.update_one(
                {"id": "stock-1"},
                {"$unset": {"lock": "", "lock_at": "", "lock_token": ""}},
            )

    monkeypatch.setattr(server, "StockLock", TrackingStockLock)
    monkeypatch.setattr(server.asyncio, "sleep", release_lock_after_retry)
    owner = {
        "id": "owner", "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "test-company",
    }

    asyncio.run(server.delete_grv(
        "grv-locked-stock", server.GRVDeleteIn(), owner,
    ))

    assert lock_options == {"wait_seconds": 30, "skip_missing": True}
    assert lock_attempts == 55
    assert not any(item["id"] == "grv-locked-stock" for item in fake_db.grvs.documents)


def test_permanent_grv_delete_succeeds_when_stock_item_was_removed(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents.append({
        "id": "grv-missing-stock",
        "grv_number": "GRV-MISSING-STOCK",
        "status": "reversing",
        "items": [{
            "stock_id": "deleted-stock",
            "product": "GLUE",
            "size": "",
            "accepted_quantity": 3,
            "actual_received_quantity": 3,
        }],
    })
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "owner", "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "test-company",
    }

    asyncio.run(server.delete_grv(
        "grv-missing-stock", server.GRVDeleteIn(), owner,
    ))

    assert not any(item["id"] == "grv-missing-stock" for item in fake_db.grvs.documents)
    assert fake_db.stock_movements.documents == []


def test_permanent_raw_grv_delete_succeeds_when_inventory_item_was_removed(monkeypatch):
    fake_db = FakeDatabase()
    line = {
        "product": "GLUE",
        "size": "",
        "unit": "",
        "category": "Other",
        "accepted_quantity": 3,
    }
    key = server._raw_key(line)
    fake_db.grvs.documents.append({
        "id": "grv-missing-raw-inventory",
        "grv_number": "GRV-MISSING-RAW-INVENTORY",
        "status": "reversing",
        "purpose": "raw_material",
        "items": [line],
    })
    fake_db.raw_material_movements.documents.append({
        "id": "raw-receipt",
        "dedupe_key": f"grv-raw:in:grv-missing-raw-inventory:{key}",
        "grv_id": "grv-missing-raw-inventory",
        "collection": "company_inventory",
        "target_id": "deleted-inventory-item",
        "quantity": 3,
        "direction": 1,
    })
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    owner = {
        "id": "owner", "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "test-company",
    }

    asyncio.run(server.delete_grv(
        "grv-missing-raw-inventory", server.GRVDeleteIn(), owner,
    ))

    assert not any(
        item["id"] == "grv-missing-raw-inventory"
        for item in fake_db.grvs.documents
    )
    assert len(fake_db.raw_material_movements.documents) == 1


def test_raw_grv_delete_removes_full_company_inventory_quantity_even_if_used(monkeypatch):
    fake_db = FakeDatabase()
    line = {
        "product": "Fabric",
        "size": "",
        "unit": "",
        "category": "Other",
        "container_type": "Barrel",
        "accepted_quantity": 20,
    }
    key = server._raw_key(line)
    fake_db.company_inventory.documents.append({
        "id": "inventory-fabric",
        "name": "Fabric",
        "size": "",
        "unit": "",
        "category": "Other",
        "loose_units": 5,
    })
    fake_db.raw_material_movements.documents.append({
        "id": "raw-receipt",
        "dedupe_key": f"grv-raw:in:raw-grv:{key}",
        "grv_id": "raw-grv",
        "collection": "company_inventory",
        "target_id": "inventory-fabric",
        "quantity": 20,
        "direction": 1,
    })
    _install_fake_grv_dependencies(monkeypatch, fake_db)

    asyncio.run(server._apply_raw_grv(
        {"id": "raw-grv", "is_chemical": False, "items": [line]},
        {"email": "owner@example.test"},
        -1,
        allow_negative=True,
    ))

    assert fake_db.company_inventory.documents[0]["loose_units"] == -15
    assert fake_db.raw_material_movements.documents[-1]["direction"] == -1


def test_raw_inventory_target_reuses_existing_item_with_legacy_blank_fields(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.company_inventory.documents.append({
        "id": "inventory-tape",
        "name": "Tape",
        "loose_units": 4,
    })
    _install_fake_grv_dependencies(monkeypatch, fake_db)

    collection, item = asyncio.run(server._raw_inventory_target({
        "product": "tape",
        "category": "Other",
        "size": "",
        "unit": "",
    }, False, create=True))

    assert collection == "company_inventory"
    assert item["id"] == "inventory-tape"
    assert item["category"] == "Other"
    assert len(fake_db.company_inventory.documents) == 1


def test_superiqfoam_company_inventory_rebuild_replays_confirmed_grvs_without_duplicates(monkeypatch):
    fake_db = FakeDatabase()
    fabric_line_1 = {
        "product": "Fabric Roll", "category": "FABBRIC", "size": "25",
        "unit": "rolls", "container_type": "Barrel", "accepted_quantity": 10,
    }
    fabric_line_2 = {
        "product": "Fabric Roll", "category": "Fabric", "size": "25",
        "unit": "rolls", "container_type": "Barrel", "accepted_quantity": 5,
    }
    plastic_line = {
        "product": "Plastic Roll", "category": "Plastic Rolls", "size": "20",
        "unit": "rolls", "container_type": "Barrel", "accepted_quantity": 4,
    }
    glue_line = {
        "product": "GLUE", "category": "Chemical", "size": "25",
        "unit": "kg", "container_type": "Barrel", "accepted_quantity": 2,
        "total_quantity": 50,
    }
    fake_db.grvs.documents.extend([
        {
            "id": "grv-fabric-1", "grv_number": "GRV-1", "purpose": "raw_material",
            "status": "completed", "is_chemical": False, "items": [fabric_line_1],
        },
        {
            "id": "grv-fabric-2", "grv_number": "GRV-2", "purpose": "raw_material",
            "status": "partially_received", "is_chemical": False,
            "items": [fabric_line_2, plastic_line],
        },
        {
            "id": "grv-glue", "grv_number": "GRV-GLUE", "purpose": "raw_material",
            "status": "completed", "is_chemical": True, "items": [glue_line],
        },
        {
            "id": "grv-draft", "purpose": "raw_material", "status": "draft",
            "is_chemical": False, "items": [fabric_line_1],
        },
    ])
    fake_db.company_inventory.documents.extend([
        {
            "id": "inventory-fabric", "name": "Fabric Roll", "category": "FABBRIC",
            "size": "25", "unit": "rolls", "loose_units": 3,
        },
        {
            "id": "inventory-fabric-duplicate", "name": "fabric roll",
            "category": "Fabric", "size": "25", "unit": "rolls", "loose_units": 2,
        },
        {
            "id": "inventory-glue", "name": "Glue",
            "category": "Glue", "unit": "kg", "aliases": ["GLUE", "Adhesive"],
            "system_default_key": "glue", "is_default": True,
            "is_locked_name": True, "available_qty": 5,
        },
        {"id": "inventory-manual", "name": "Manual entry", "category": "Other"},
    ])
    fake_db.company_inventory_daily_updates.documents.append({
        "id": "daily-fabric", "company_inventory_id": "inventory-fabric",
    })
    fake_db.raw_material_movements.documents.append({
        "id": "movement-fabric-1",
        "dedupe_key": f"grv-raw:in:grv-fabric-1:{server._raw_key(fabric_line_1)}",
        "grv_id": "grv-fabric-1", "collection": "company_inventory",
        "target_id": "inventory-fabric-duplicate", "quantity": 10, "direction": 1,
    })
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "id": "owner", "email": "owner@example.test", "name": "Owner",
        "_active_role": "owner", "_active_company_id": "superiqfoam",
    }
    token = server.active_company_id.set("superiqfoam")

    try:
        result = asyncio.run(server.rebuild_company_inventory_from_grvs(user))
        first_items = deepcopy(fake_db.company_inventory.documents)
        retry = asyncio.run(server.rebuild_company_inventory_from_grvs(user))
    finally:
        server.active_company_id.reset(token)

    assert result == {
        "ok": True,
        "grvs_replayed": 3,
        "inventory_items": 3,
    }
    assert len(first_items) == 3, first_items
    assert retry == result
    items = {item["category"]: item for item in fake_db.company_inventory.documents}
    assert items["Fabric"]["loose_units"] == 15
    assert items["Fabric"]["size"] == "25"
    assert "Plastic Rolls" in items, items
    assert items["Plastic Rolls"]["loose_units"] == 4
    assert items["Glue"]["available_qty"] == 50
    assert items["Glue"]["unit"] == "kg"
    assert len(fake_db.company_inventory.documents) == 3
    assert fake_db.company_inventory_daily_updates.documents == []
    assert len(fake_db.raw_material_movements.documents) == 4
    assert all(
        movement["target_id"] == items["Fabric"]["id"]
        and movement["collection"] == "company_inventory"
        for movement in fake_db.raw_material_movements.documents
        if movement["grv_id"] in ("grv-fabric-1", "grv-fabric-2")
        and (movement.get("product") == "Fabric Roll" or movement["grv_id"] == "grv-fabric-1")
    )


def test_company_inventory_rebuild_is_limited_to_superiqfoam_owners():
    user = {
        "id": "admin", "email": "admin@example.test",
        "_active_role": "admin", "_active_company_id": "other-company",
    }
    token = server.active_company_id.set("other-company")
    try:
        with pytest.raises(HTTPException) as wrong_profile:
            asyncio.run(server.rebuild_company_inventory_from_grvs(user))
        assert wrong_profile.value.status_code == 404

        user["_active_company_id"] = "superiqfoam"
        server.active_company_id.set("superiqfoam")
        with pytest.raises(HTTPException) as not_owner:
            asyncio.run(server.rebuild_company_inventory_from_grvs(user))
        assert not_owner.value.status_code == 403
    finally:
        server.active_company_id.reset(token)


@pytest.mark.parametrize("lock_at", [None, "expired"])
def test_stock_lock_recovers_abandoned_lease_and_releases_only_its_own_lock(monkeypatch, lock_at):
    fake_db = FakeDatabase()
    old_lock = {"id": "stock-1", "lock": True, "lock_token": "abandoned-owner"}
    if lock_at == "expired":
        old_lock["lock_at"] = server.datetime.now(server.timezone.utc) - server.timedelta(minutes=3)
    fake_db.stock.documents = [old_lock]
    monkeypatch.setattr(server, "db", fake_db)

    async def scenario():
        lock = server.StockLock(["stock-1"])
        async with lock:
            acquired = await fake_db.stock.find_one({"id": "stock-1"})
            assert acquired["lock"] is True
            assert acquired["lock_token"] == lock.token
            assert acquired["lock_at"] > server.datetime.now(server.timezone.utc) - server.timedelta(seconds=5)

        released = await fake_db.stock.find_one({"id": "stock-1"})
        assert "lock" not in released
        assert "lock_at" not in released
        assert "lock_token" not in released

        async with server.StockLock(["stock-1"]):
            await fake_db.stock.update_one(
                {"id": "stock-1"},
                {"$set": {"lock_token": "another-owner"}},
            )
        still_owned = await fake_db.stock.find_one({"id": "stock-1"})
        assert still_owned["lock"] is True
        assert still_owned["lock_token"] == "another-owner"

    asyncio.run(scenario())


def test_superiqfoam_grv_updates_both_price_zones_when_confirmed(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "email": "owner@example.test", "name": "Owner",
        "_active_role": "owner", "_active_company_id": "superiqfoam",
    }

    async def scenario():
        company_token = server.active_company_id.set("superiqfoam")
        try:
            grv = await server.create_grv(
                _grv(5, sale_price_zone_1=120, sale_price_zone_2=135), user,
            )
            assert fake_db.prices.documents == []

            confirmed = await server.confirm_grv(grv["id"], user)
            assert confirmed["items"][0]["sale_price_zone_1"] == 120
            assert confirmed["items"][0]["sale_price_zone_2"] == 135
            assert {
                (price["zone"], price["category"], price["size"], price["price"])
                for price in fake_db.prices.documents
            } == {
                (1, "Standard", "910x100", 120),
                (2, "Standard", "910x100", 135),
            }
            assert all(price["active"] and price["confirmed"] for price in fake_db.prices.documents)
            assert (await server.resolve_price(1, "Simple", "910x100"))["price"] == 120
            assert (await server.resolve_price(2, "Simple", "910x100"))["price"] == 135

            await server._apply_grv_sale_prices([{
                "zone": 1, "category": "Standard", "size": "910x100", "price": 125,
            }], user, confirmed)
            assert len(fake_db.prices.documents) == 2
            assert await server.resolve_price(1, "Simple", "910x100") == {
                "found": True, "price": 125,
            }
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


@pytest.mark.parametrize("company_id", ["iqfoam-manufactoring", "iqfoam-whole-sallers"])
def test_unified_price_companies_use_one_grv_sale_price(monkeypatch, company_id):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": company_id,
    }

    async def scenario():
        company_token = server.active_company_id.set(company_id)
        try:
            grv = await server.create_grv(_grv(5, sale_price_zone_1=120), user)
            await server.confirm_grv(grv["id"], user)
            assert len(fake_db.prices.documents) == 1
            assert fake_db.prices.documents[0]["zone"] == 1
            assert fake_db.prices.documents[0]["price"] == 120
            assert (await server.resolve_price(1, "Simple", "910x100"))["price"] == 120
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


def test_grv_rejects_zone_two_price_for_other_companies_before_receipt(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "iqfoam-manufactoring",
    }

    async def scenario():
        company_token = server.active_company_id.set("iqfoam-manufactoring")
        try:
            grv = await server.create_grv(
                _grv(5, sale_price_zone_2=135), user,
            )
            with pytest.raises(HTTPException) as invalid_zone:
                await server.confirm_grv(grv["id"], user)
            assert invalid_zone.value.status_code == 400
            assert fake_db.stock_movements.documents == []
            assert fake_db.prices.documents == []
            assert (await fake_db.grvs.find_one({"id": grv["id"]}))["status"] == "draft"
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


def test_grv_price_list_updates_require_existing_owner_access(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    admin = {
        "email": "admin@example.test", "_active_role": "admin",
        "_active_company_id": "superiqfoam",
    }

    async def scenario():
        company_token = server.active_company_id.set("superiqfoam")
        try:
            grv = await server.create_grv(_grv(5, sale_price_zone_1=120), admin)
            with pytest.raises(HTTPException) as unauthorized:
                await server.confirm_grv(grv["id"], admin)
            assert unauthorized.value.status_code == 403
            assert fake_db.stock_movements.documents == []
            assert fake_db.prices.documents == []
            assert (await fake_db.grvs.find_one({"id": grv["id"]}))["status"] == "draft"
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


def test_worker_cannot_update_price_list_through_grv(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    worker = {
        "email": "worker@example.test", "is_worker": True,
        "_active_role": "user", "_active_company_id": "superiqfoam",
    }

    async def scenario():
        company_token = server.active_company_id.set("superiqfoam")
        try:
            grv = await server.create_grv(_grv(5, sale_price_zone_1=120), worker)
            with pytest.raises(HTTPException) as unauthorized:
                await server.confirm_grv(grv["id"], worker)
            assert unauthorized.value.status_code == 403
            assert fake_db.stock_movements.documents == []
            assert fake_db.prices.documents == []
            assert (await fake_db.grvs.find_one({"id": grv["id"]}))["status"] == "draft"
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


def test_grv_creates_new_stock_product_catalog_identity_and_invoice_prices(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "superiqfoam",
    }
    identity_calls = []

    async def ensure_identity(stock, company_id):
        identity_calls.append((stock["id"], company_id))
        stock["product_id"] = "IQF-NEW-PRODUCT"
        await fake_db.stock.update_one(
            {"id": stock["id"]}, {"$set": {"product_id": stock["product_id"]}},
        )
        return {"product_id": stock["product_id"]}

    monkeypatch.setattr(server, "ensure_product_identification", ensure_identity)

    async def scenario():
        company_token = server.active_company_id.set("superiqfoam")
        try:
            body = server.GRVIn(
                supplier_name="New Product Supplier",
                received_date="2026-10-29",
                received_by="Owner",
                items=[server.GRVLineIn(
                    new_product=True,
                    product="Premium Foam",
                    size="600x100",
                    actual_received_quantity=8,
                    accepted_quantity=8,
                    unit_cost=30,
                    sale_price_zone_1=60,
                    sale_price_zone_2=70,
                )],
            )
            grv = await server.create_grv(body, user)
            assert len(fake_db.stock.documents) == 1
            assert len(fake_db.prices.documents) == 0

            confirming_grv = {**grv, "status": "confirming"}
            await fake_db.grvs.update_one(
                {"id": grv["id"]}, {"$set": {"status": "confirming"}},
            )
            await server._materialize_grv_new_products(confirming_grv, user)
            await server._materialize_grv_new_products(confirming_grv, user)
            assert len(fake_db.stock.documents) == 2
            assert len(identity_calls) == 2
            stock_item = next(item for item in fake_db.stock.documents if item["product"] == "Premium Foam")
            assert stock_item["created_from_grv_id"] == grv["id"]
            assert stock_item["product_id"] == "IQF-NEW-PRODUCT"

            confirmed = await server.confirm_grv(grv["id"], user)
            assert confirmed["status"] == "completed"
            assert confirmed["items"][0]["stock_id"] == stock_item["id"]
            assert confirmed["items"][0]["product_code"] == "IQF-NEW-PRODUCT"
            assert len(fake_db.stock_movements.documents) == 1
            assert fake_db.stock_movements.documents[0]["quantity"] == 8
            assert len(fake_db.prices.documents) == 2
            assert (await server.resolve_price(1, "Premium Foam", "600x100"))["price"] == 60
            assert (await server.resolve_price(2, "Premium Foam", "600x100"))["price"] == 70
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


def test_grv_new_product_requires_sale_price_in_each_superiqfoam_zone(monkeypatch):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "superiqfoam",
    }

    async def scenario():
        company_token = server.active_company_id.set("superiqfoam")
        try:
            grv = await server.create_grv(server.GRVIn(
                supplier_name="New Product Supplier",
                received_date="2026-10-29",
                items=[server.GRVLineIn(
                    new_product=True,
                    product="Unpriced Foam",
                    size="600x100",
                    actual_received_quantity=1,
                    accepted_quantity=1,
                    sale_price_zone_1=60,
                )],
            ), user)
            with pytest.raises(HTTPException) as missing_zone_price:
                await server.confirm_grv(grv["id"], user)
            assert missing_zone_price.value.status_code == 400
            assert len(fake_db.stock.documents) == 1
            assert fake_db.prices.documents == []
            assert (await fake_db.grvs.find_one({"id": grv["id"]}))["status"] == "draft"
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


@pytest.mark.parametrize("company_id", ["iqfoam-manufactoring", "iqfoam-whole-sallers"])
def test_unified_price_company_grv_creates_new_product_with_one_price(monkeypatch, company_id):
    fake_db = FakeDatabase()
    _install_fake_grv_dependencies(monkeypatch, fake_db)
    user = {
        "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": company_id,
    }

    async def scenario():
        company_token = server.active_company_id.set(company_id)
        try:
            grv = await server.create_grv(server.GRVIn(
                supplier_name="New Product Supplier",
                received_date="2026-10-29",
                items=[server.GRVLineIn(
                    new_product=True,
                    product="Premium Foam",
                    size="600x100",
                    actual_received_quantity=2,
                    accepted_quantity=2,
                    sale_price_zone_1=60,
                )],
            ), user)
            confirmed = await server.confirm_grv(grv["id"], user)
            stock_item = next(
                item for item in fake_db.stock.documents
                if item["id"] == confirmed["items"][0]["stock_id"]
            )
            assert stock_item["product"] == "Premium Foam"
            assert [(price["zone"], price["price"]) for price in fake_db.prices.documents] == [(1, 60)]
            assert (await server.resolve_price(1, "Premium Foam", "600x100"))["price"] == 60
        finally:
            server.active_company_id.reset(company_token)

    asyncio.run(scenario())


def test_only_global_or_active_company_owner_can_delete_grv(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents.extend([
        {"id": "company-owner-grv", "grv_number": "GRV-OWNER", "status": "draft"},
        {"id": "global-owner-grv", "grv_number": "GRV-GLOBAL", "status": "draft"},
        {"id": "admin-grv", "grv_number": "GRV-ADMIN", "status": "draft"},
        {"id": "worker-grv", "grv_number": "GRV-WORKER", "status": "draft"},
    ])
    monkeypatch.setattr(server, "db", fake_db)
    monkeypatch.setattr(server, "log_audit", _no_audit)
    monkeypatch.setenv("ADMIN_EMAIL", "global-owner@example.test")
    company_owner = {
        "id": "company-owner", "email": "company-owner@example.test",
        "role": "user", "_active_role": "owner",
        "_active_company_id": "test-company",
        "company_roles": {"test-company": "owner"},
    }
    global_owner = {
        "id": "global-owner", "email": "global-owner@example.test",
        "role": "owner", "_active_role": "owner",
        "_active_company_id": "test-company",
    }
    admin = {
        "id": "admin", "email": "admin@example.test",
        "_active_role": "admin", "_active_company_id": "test-company",
    }
    worker = {
        "id": "worker", "email": "worker@example.test", "is_worker": True,
        "_active_role": "user", "_active_company_id": "test-company",
        "worker_allowed_sections": ["grv"],
    }

    async def scenario():
        with pytest.raises(HTTPException) as admin_denied:
            await server.delete_grv("admin-grv", server.GRVDeleteIn(), admin)
        assert admin_denied.value.status_code == 403

        with pytest.raises(HTTPException) as worker_denied:
            await server.delete_grv("worker-grv", server.GRVDeleteIn(), worker)
        assert worker_denied.value.status_code == 403

        deleted = await server.delete_grv("company-owner-grv", server.GRVDeleteIn(), company_owner)
        assert deleted == {"ok": True, "deleted": True}
        assert await fake_db.grvs.find_one({"id": "company-owner-grv"}) is None

        global_deleted = await server.delete_grv(
            "global-owner-grv", server.GRVDeleteIn(), global_owner,
        )
        assert global_deleted == {"ok": True, "deleted": True}

    asyncio.run(scenario())


def test_deleting_buying_grv_clears_its_transfer_link(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents.append({
        "id": "buying-grv",
        "grv_number": "GRV-BUYING",
        "status": "draft",
        "source_buying_id": "buying-1",
    })
    fake_db.buyings.documents.append({
        "id": "buying-1",
        "transferred_to_grv_id": "buying-grv",
    })
    monkeypatch.setattr(server, "db", fake_db)
    monkeypatch.setattr(server, "log_audit", _no_audit)
    owner = {
        "id": "owner", "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "test-company",
    }

    asyncio.run(server.delete_grv("buying-grv", server.GRVDeleteIn(), owner))

    assert fake_db.buyings.documents[0] == {"id": "buying-1"}


def test_company_owner_can_bulk_delete_eligible_grvs_and_receives_per_item_failures(monkeypatch):
    fake_db = FakeDatabase()
    fake_db.grvs.documents.extend([
        {"id": "draft-grv", "grv_number": "GRV-DRAFT", "status": "draft"},
        {"id": "cancelled-grv", "grv_number": "GRV-CANCELLED", "status": "cancelled"},
        {"id": "confirmed-grv", "grv_number": "GRV-CONFIRMED", "status": "completed"},
    ])
    monkeypatch.setattr(server, "db", fake_db)
    monkeypatch.setattr(server, "log_audit", _no_audit)
    owner = {
        "id": "owner", "email": "owner@example.test", "_active_role": "owner",
        "_active_company_id": "test-company",
    }

    async def scenario():
        result = await server.bulk_delete_grvs(
            server.GRVBulkDeleteIn(ids=[
                "draft-grv", "cancelled-grv", "confirmed-grv", "missing-grv",
            ]),
            owner,
        )
        assert result["deleted"] == [
            {"id": "draft-grv", "grv_number": "GRV-DRAFT"},
            {"id": "cancelled-grv", "grv_number": "GRV-CANCELLED"},
            {"id": "confirmed-grv", "grv_number": "GRV-CONFIRMED"},
        ]
        assert result["failed"] == [{"id": "missing-grv", "message": "GRV not found"}]
        assert fake_db.grvs.documents == []

        with pytest.raises(HTTPException) as admin_denied:
            await server.bulk_delete_grvs(
                server.GRVBulkDeleteIn(ids=["missing-grv"]),
                {"_active_role": "admin", "_active_company_id": "test-company"},
            )
        assert admin_denied.value.status_code == 403

    asyncio.run(scenario())
