import asyncio

import pytest
from fastapi import HTTPException

import server


class Coll:
    def __init__(self):
        self.docs = []

    async def find_one(self, q, p=None):
        return next((d for d in self.docs if all(d.get(k) == v for k, v in q.items())), None)

    async def delete_one(self, q):
        self.docs = [d for d in self.docs if d.get("id") != q.get("id")]


@pytest.fixture
def env(monkeypatch):
    colls = {"stock": Coll(), "prices": Coll()}

    class DB:
        stock = colls["stock"]
        prices = colls["prices"]

    async def insert(name, data):
        rec = {**data, "id": f"{name}-{len(colls[name].docs)}"}
        colls[name].docs.append(rec)
        return dict(rec)

    async def listall(name, *a, **k):
        return list(colls[name].docs)

    async def noop(*a, **k):
        return None

    monkeypatch.setattr(server, "db", DB)
    monkeypatch.setattr(server, "insert", insert)
    monkeypatch.setattr(server, "listall", listall)
    monkeypatch.setattr(server, "ensure_product_identification", noop)
    monkeypatch.setattr(server, "log_audit", noop)
    monkeypatch.setattr(server, "uses_unified_price_list", lambda c: True)
    return colls


def test_add_stock_saves_product_and_price(env):
    body = server.StockIn(product=" PINK RIBBON ", size="910/100", opening=3, selling_price=250)
    asyncio.run(server.add_stock(body, {"is_worker": False}))
    assert env["stock"].docs[0]["product"] == "PINK RIBBON"
    price = env["prices"].docs[0]
    assert (price["category"], price["size"], price["price"], price["zone"]) == ("PINK RIBBON", "910/100", 250, 1)
    assert price["confirmed"] and price["active"]


def test_non_owner_stock_creation_keeps_selling_price_but_not_purchase_cost(env):
    body = server.StockIn(
        product="Foam", size="100x100", opening=1, unit_cost=40, selling_price=250,
    )
    asyncio.run(server.add_stock(body, {"_active_role": "admin"}))

    stock = env["stock"].docs[0]
    assert "unit_cost" not in stock
    price = env["prices"].docs[0]
    assert price["price"] == 250


def test_add_stock_assigns_size_to_selected_category(env):
    body = server.StockIn(
        product="Manually entered product",
        category="Ribbon Black",
        size="910/100",
        opening=3,
        selling_price=250,
    )
    asyncio.run(server.add_stock(body, {"is_worker": False}))

    stock = env["stock"].docs[0]
    price = env["prices"].docs[0]
    assert (stock["product"], stock["size"]) == ("Ribbon Black", "910/100")
    assert (price["category"], price["size"], price["price"]) == ("Ribbon Black", "910/100", 250)


def test_add_stock_uses_predefined_unit_cost_for_supported_sizes(env):
    asyncio.run(server.add_stock(
        server.StockIn(product="Foam", size="1070 × 100"),
        {"_active_role": "owner"},
    ))

    stock = env["stock"].docs[0]
    assert stock["unit_cost"] == 22
    assert stock["_size_cost_default_version"] == server.STOCK_SIZE_COST_DEFAULT_VERSION


@pytest.mark.parametrize(
    ("size", "fabric", "other_materials", "total"),
    [
        ("910 × 100", 16, 2, 18),
        ("760x100", 16, 2, 18),
        ("1070/100", 20, 2, 22),
        ("1370x100", 24, 2, 26),
    ],
)
def test_stock_size_cost_defaults(size, fabric, other_materials, total):
    assert server.stock_size_cost_default(size) == {
        "fabric": fabric,
        "other_materials": other_materials,
        "total": total,
    }


def test_stock_size_cost_default_requires_exactly_two_dimensions():
    assert server.stock_size_cost_default("910x100x50") is None


def test_apply_stock_size_cost_defaults_updates_existing_products_once(monkeypatch):
    records = [
        {"id": "foam-a", "product": "Foam A", "size": "910 x 100", "unit_cost": 7},
        {"id": "foam-b", "product": "Foam B", "size": "1070x100"},
        {"id": "foam-c", "product": "Foam C", "size": "910x100x50", "unit_cost": 8},
    ]

    async def list_stock(collection, **kwargs):
        assert collection == "stock"
        return records

    async def update_stock(collection, record_id, values):
        assert collection == "stock"
        record = next(item for item in records if item["id"] == record_id)
        record.update(values)
        return dict(record)

    async def noop(*args, **kwargs):
        return None

    monkeypatch.setattr(server, "listall", list_stock)
    monkeypatch.setattr(server, "update_doc", update_stock)
    monkeypatch.setattr(server, "log_audit", noop)

    user = {"_active_role": "owner"}
    first = asyncio.run(server.apply_stock_size_cost_defaults(user))
    second = asyncio.run(server.apply_stock_size_cost_defaults(user))

    assert first == {"updated_count": 2}
    assert second == {"updated_count": 0}
    assert [records[index]["unit_cost"] for index in (0, 1)] == [18, 22]
    assert records[2]["unit_cost"] == 8


def test_apply_stock_size_cost_defaults_requires_owner():
    with pytest.raises(HTTPException) as error:
        asyncio.run(server.apply_stock_size_cost_defaults({"_active_role": "admin"}))

    assert error.value.status_code == 403


def test_add_stock_rejects_duplicates(env):
    body = server.StockIn(product="Simple", size="910x100", selling_price=10)
    asyncio.run(server.add_stock(body, {"is_worker": False}))
    with pytest.raises(HTTPException) as err:
        asyncio.run(server.add_stock(body.model_copy(update={"product": "simple"}), {"is_worker": False}))
    assert err.value.status_code == 400
    assert len(env["stock"].docs) == 1


def test_superiqfoam_stock_creation_rejects_legacy_category_alias_duplicates(env):
    asyncio.run(server.add_stock(
        server.StockIn(product="Ribbon Black", size="760x100"),
        {"is_worker": False, "_active_company_id": "superiqfoam"},
    ))

    with pytest.raises(HTTPException) as err:
        asyncio.run(server.add_stock(
            server.StockIn(product="Ribbon Balck", size="760x100"),
            {"is_worker": False, "_active_company_id": "superiqfoam"},
        ))

    assert err.value.status_code == 400
    assert len(env["stock"].docs) == 1
