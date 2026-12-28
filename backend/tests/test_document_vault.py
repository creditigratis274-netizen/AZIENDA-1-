from copy import deepcopy
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from document_vault import (
    DEFAULT_CATEGORIES,
    _storage_path,
    create_document_vault_router,
    validate_file_content,
)


@pytest.mark.parametrize(
    ("name", "content", "expected_extension"),
    [
        ("report.pdf", b"%PDF-1.7\n", ".pdf"),
        ("photo.png", b"\x89PNG\r\n\x1a\nimage", ".png"),
        ("sheet.csv", b"invoice,total\nA-1,12.50\n", ".csv"),
        ("document.doc", bytes.fromhex("D0CF11E0A1B11AE1") + b"data", ".doc"),
    ],
)
def test_validate_supported_file_signatures(name, content, expected_extension):
    extension, _ = validate_file_content(name, content)

    assert extension == expected_extension


@pytest.mark.parametrize(
    ("name", "content"),
    [
        ("malware.exe", b"MZ"),
        ("fake.pdf", b"not a pdf"),
        ("fake.csv", b"\x00binary"),
        ("invalid.csv", b"\xff\xfe"),
    ],
)
def test_reject_unsupported_or_mismatched_files(name, content):
    with pytest.raises(HTTPException):
        validate_file_content(name, content)


def test_storage_reference_cannot_escape_private_root(tmp_path, monkeypatch):
    monkeypatch.setenv("DOCUMENT_VAULT_STORAGE_DIR", str(tmp_path))

    with pytest.raises(HTTPException):
        _storage_path("company-a", "../private.txt")

    target = _storage_path("company-a", "a" * 32 + ".pdf")
    assert target.is_relative_to(tmp_path)


class FakeCursor:
    def __init__(self, items):
        self.items = items

    def sort(self, fields):
        for field, direction in reversed(fields if isinstance(fields, list) else [(fields, 1)]):
            self.items.sort(key=lambda item: item.get(field) or "", reverse=direction < 0)
        return self

    def limit(self, length):
        self.items = self.items[:length]
        return self

    async def to_list(self, length):
        return deepcopy(self.items if length is None else self.items[:length])

    def __aiter__(self):
        async def values():
            for item in self.items:
                yield deepcopy(item)
        return values()


class FakeCollection:
    def __init__(self):
        self.items = []

    @staticmethod
    def matches(item, query):
        for key, value in (query or {}).items():
            if key == "$and":
                if not all(FakeCollection.matches(item, clause) for clause in value):
                    return False
            elif key == "$or":
                if not any(FakeCollection.matches(item, clause) for clause in value):
                    return False
            elif isinstance(value, dict) and "$regex" in value:
                import re

                if not re.search(value["$regex"], str(item.get(key, "")), re.I):
                    return False
            elif item.get(key) != value:
                return False
        return True

    @staticmethod
    def project(item, projection):
        result = deepcopy(item)
        if projection and projection.get("_id") == 0:
            result.pop("_id", None)
        return result

    async def find_one(self, query, projection=None):
        item = next((item for item in self.items if self.matches(item, query)), None)
        return self.project(item, projection) if item else None

    def find(self, query=None, projection=None):
        return FakeCursor([
            self.project(item, projection)
            for item in self.items
            if self.matches(item, query or {})
        ])

    async def insert_one(self, document):
        document.setdefault("_id", str(len(self.items) + 1))
        self.items.append(deepcopy(document))

    async def count_documents(self, query):
        return sum(self.matches(item, query) for item in self.items)

    async def update_one(self, query, update):
        item = next((item for item in self.items if self.matches(item, query)), None)
        if not item:
            return None
        item.update(deepcopy(update.get("$set", {})))
        for key, value in update.get("$push", {}).items():
            item.setdefault(key, []).append(deepcopy(value))

    async def delete_one(self, query):
        self.items = [item for item in self.items if not self.matches(item, query)]

    async def delete_many(self, query):
        self.items = [item for item in self.items if not self.matches(item, query)]


class FakeDatabase:
    def __init__(self):
        self.collections = {}

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self.collections.setdefault(name, FakeCollection())


def make_client(database, base_database, user):
    async def current_user():
        return user

    app = FastAPI()
    app.include_router(create_document_vault_router(current_user, database, base_database))
    app.dependency_overrides[current_user] = lambda: user
    return TestClient(app)


def test_upload_search_metadata_versions_download_and_expiration_reminders(tmp_path, monkeypatch):
    monkeypatch.setenv("DOCUMENT_VAULT_STORAGE_DIR", str(tmp_path))
    database = FakeDatabase()
    base_database = FakeDatabase()
    user = {
        "id": "owner-1",
        "name": "Workspace Owner",
        "company_id": "company-a",
        "_active_company_id": "company-a",
        "_active_role": "owner",
    }
    client = make_client(database, base_database, user)

    response = client.post(
        "/document-vault/upload",
        files=[
            ("files", ("invoice.pdf", b"%PDF-1.7 original", "application/pdf")),
            ("files", ("table.csv", b"ref,total\nA-9,15.00", "text/csv")),
        ],
        data={"category": "FILES FOR THE WORKERS"},
    )
    assert response.status_code == 201
    uploaded = response.json()["items"]
    assert len(uploaded) == 2
    assert all("storage_key" not in item for item in uploaded)
    document_id = uploaded[0]["id"]
    folder = client.post("/document-vault/folders", json={"name": "Invoices"}).json()

    renamed = client.put(
        f"/document-vault/documents/{document_id}",
        json={
            "name": "March invoice.pdf",
            "favorite": True,
            "folder_id": folder["id"],
            "tags": ["supplier", "March"],
            "expires_at": (datetime.now(timezone.utc).date() + timedelta(days=80)).isoformat(),
            "reminder_days": [30, 7],
        },
    )
    assert renamed.status_code == 200
    assert renamed.json()["favorite"] is True
    assert client.get(
        f"/document-vault/documents?folder_id={folder['id']}&search=March",
    ).json()["items"][0]["id"] == document_id
    assert [item["name"] for item in client.get("/document-vault/categories").json()["items"]] == list(DEFAULT_CATEGORIES)
    assert len(base_database.calendar_reminders.items) == 2

    search = client.post("/document-vault/intelligence/search", json={"query": "March"})
    assert search.status_code == 200
    assert search.json()["items"][0]["id"] == document_id
    assert "not sent to an AI service" in search.json()["notice"]

    new_version = client.post(
        f"/document-vault/documents/{document_id}/versions",
        files={"file": ("invoice.pdf", b"%PDF-1.7 revised", "application/pdf")},
    )
    assert new_version.status_code == 201
    assert new_version.json()["version"] == 2
    assert all("storage_key" not in item for item in new_version.json()["versions"])

    previous_version = client.get(
        f"/document-vault/documents/{document_id}/versions/1/content",
    )
    assert previous_version.status_code == 200
    assert previous_version.content == b"%PDF-1.7 original"

    downloaded = client.get(f"/document-vault/documents/{document_id}/content")
    assert downloaded.status_code == 200
    assert downloaded.content == b"%PDF-1.7 revised"
    assert downloaded.headers["cache-control"] == "private, no-store"
    history = client.get(f"/document-vault/documents/{document_id}/history").json()
    assert len(history["versions"]) == 2
    assert any(item["action"] == "downloaded" for item in history["access"])
    assert client.get("/document-vault/stats").json()["total"] == 2


def test_missing_local_file_returns_actionable_storage_error(tmp_path, monkeypatch):
    monkeypatch.setenv("DOCUMENT_VAULT_STORAGE_DIR", str(tmp_path))
    database = FakeDatabase()
    user = {
        "id": "owner-1",
        "company_id": "company-a",
        "_active_company_id": "company-a",
        "_active_role": "owner",
    }
    client = make_client(database, FakeDatabase(), user)
    uploaded = client.post(
        "/document-vault/upload",
        files={"files": ("missing.pdf", b"%PDF-1.7 data", "application/pdf")},
    )
    document = database.document_vault_docs.items[0]
    _storage_path("company-a", document["storage_key"]).unlink()

    response = client.get(
        f"/document-vault/documents/{uploaded.json()['items'][0]['id']}/content",
    )

    assert response.status_code == 503
    assert "missing from this server's private storage" in response.json()["detail"]
    assert "shared persistent storage" in response.json()["detail"]


def test_custom_document_categories_are_company_scoped_and_usable(tmp_path, monkeypatch):
    monkeypatch.setenv("DOCUMENT_VAULT_STORAGE_DIR", str(tmp_path))
    database = FakeDatabase()
    base_database = FakeDatabase()
    owner = {
        "id": "owner-1",
        "company_id": "company-a",
        "_active_company_id": "company-a",
        "_active_role": "owner",
    }
    client = make_client(database, base_database, owner)

    created = client.post("/document-vault/categories", json={"name": "  STAFF FORMS "})
    assert created.status_code == 201
    assert created.json()["name"] == "STAFF FORMS"
    assert [item["name"] for item in client.get("/document-vault/categories").json()["items"]] == [
        *DEFAULT_CATEGORIES,
        "STAFF FORMS",
    ]

    duplicate = client.post("/document-vault/categories", json={"name": "staff forms"})
    assert duplicate.status_code == 409
    uploaded = client.post(
        "/document-vault/upload",
        files={"files": ("staff.pdf", b"%PDF-1.7 staff form", "application/pdf")},
        data={"category": "STAFF FORMS"},
    )
    assert uploaded.status_code == 201
    assert uploaded.json()["items"][0]["category"] == "STAFF FORMS"

    other_company = make_client(FakeDatabase(), FakeDatabase(), {
        **owner,
        "_active_company_id": "company-b",
        "company_id": "company-b",
    })
    assert [item["name"] for item in other_company.get("/document-vault/categories").json()["items"]] == list(DEFAULT_CATEGORIES)


def test_only_company_admins_can_create_document_categories():
    client = make_client(FakeDatabase(), FakeDatabase(), {
        "id": "worker-1",
        "company_id": "company-a",
        "_active_company_id": "company-a",
        "_active_role": "user",
    })

    assert client.post("/document-vault/categories", json={"name": "Worker category"}).status_code == 403


def test_restricted_folder_sharing_and_company_isolation(tmp_path, monkeypatch):
    monkeypatch.setenv("DOCUMENT_VAULT_STORAGE_DIR", str(tmp_path))
    database = FakeDatabase()
    base_database = FakeDatabase()
    base_database.users.items.extend([
        {"id": "member-2", "company_roles": {"company-a": "user"}},
    ])
    owner = {
        "id": "owner-1",
        "company_id": "company-a",
        "_active_company_id": "company-a",
        "_active_role": "owner",
    }
    owner_client = make_client(database, base_database, owner)
    folder = owner_client.post(
        "/document-vault/folders",
        json={"name": "Restricted", "restricted_to": ["member-2"]},
    ).json()
    document = owner_client.post(
        "/document-vault/upload",
        files={"files": ("private.pdf", b"%PDF-1.7 private", "application/pdf")},
        data={"folder_id": folder["id"]},
    ).json()["items"][0]

    member_client = make_client(database, base_database, {
        "id": "member-2", "company_id": "company-a",
        "_active_company_id": "company-a", "_active_role": "user",
    })
    outsider_client = make_client(database, base_database, {
        "id": "outsider", "company_id": "company-a",
        "_active_company_id": "company-a", "_active_role": "user",
    })
    other_company_client = make_client(FakeDatabase(), FakeDatabase(), {
        "id": "owner-1", "company_id": "company-b",
        "_active_company_id": "company-b", "_active_role": "owner",
    })

    assert member_client.get(f"/document-vault/documents/{document['id']}").status_code == 200
    assert outsider_client.get(f"/document-vault/documents/{document['id']}").status_code == 404
    assert other_company_client.get(f"/document-vault/documents/{document['id']}").status_code == 404
    assert outsider_client.get("/document-vault/folders").json()["items"] == []
