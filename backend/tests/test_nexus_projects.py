from copy import deepcopy

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from nexus_projects import create_nexus_projects_router


class Cursor:
    def __init__(self, items):
        self.items = items

    def sort(self, fields):
        for field, direction in reversed(fields):
            self.items.sort(
                key=lambda item: item.get(field) or "",
                reverse=direction < 0,
            )
        return self

    def limit(self, length):
        self.items = self.items[:length]
        return self

    async def to_list(self, length):
        return deepcopy(self.items if length is None else self.items[:length])


class Collection:
    def __init__(self):
        self.items = []

    @classmethod
    def matches(cls, item, query):
        for key, value in (query or {}).items():
            if key == "$or":
                if not any(cls.matches(item, clause) for clause in value):
                    return False
            elif item.get(key) != value:
                return False
        return True

    async def find_one(self, query, projection=None):
        item = next((item for item in self.items if self.matches(item, query)), None)
        if not item:
            return None
        result = deepcopy(item)
        if projection and projection.get("_id") == 0:
            result.pop("_id", None)
        return result

    def find(self, query=None, projection=None):
        return Cursor(
            [deepcopy(item) for item in self.items if self.matches(item, query or {})]
        )

    async def insert_one(self, item):
        self.items.append(deepcopy(item))

    async def update_one(self, query, update):
        item = next((item for item in self.items if self.matches(item, query)), None)
        if item:
            item.update(deepcopy(update["$set"]))

    async def delete_one(self, query):
        self.items = [item for item in self.items if not self.matches(item, query)]


class Database:
    def __init__(self):
        self.nexus_projects = Collection()


def make_client(database, user):
    async def current_user():
        return user

    def require_owner(current_user):
        if not current_user.get("is_primary_owner"):
            raise HTTPException(403, "Global Owner access required.")

    app = FastAPI()
    app.include_router(
        create_nexus_projects_router(current_user, database, require_owner),
    )
    return TestClient(app)


def owner(user_id="owner-1", company_id="company-a"):
    return {
        "id": user_id,
        "is_primary_owner": True,
        "_active_company_id": company_id,
        "company_id": company_id,
    }


def test_project_creation_lists_scopes_and_supports_tasks_and_milestones():
    database = Database()
    client = make_client(database, owner())

    created = client.post(
        "/nexus/projects",
        json={
            "name": "  NEXUS  ",
            "scope": "personal",
        },
    )

    assert created.status_code == 201
    project = created.json()
    assert project["name"] == "NEXUS"
    assert project["scope"] == "personal"
    assert project["owner_id"] == "owner-1"
    assert client.get("/nexus/projects?scope=personal").json()[0]["id"] == project["id"]
    assert client.get("/nexus/projects?scope=company").json() == []

    task = client.post(
        f"/nexus/projects/{project['id']}/tasks",
        json={
            "title": "Build dashboard",
            "status": "Completed",
        },
    )
    assert task.status_code == 201
    assert task.json()["progress"] == 100

    milestone = client.post(
        f"/nexus/projects/{project['id']}/milestones",
        json={
            "title": "First release",
            "due_date": "2027-01-15",
        },
    )
    assert milestone.status_code == 201
    assert milestone.json()["milestones"][0]["title"] == "First release"


def test_company_projects_are_isolated_by_active_company():
    database = Database()
    client = make_client(database, owner())

    created = client.post(
        "/nexus/projects",
        json={
            "name": "Company roadmap",
            "scope": "company",
        },
    )

    assert created.status_code == 201
    assert created.json()["company_id"] == "company-a"
    other_company = make_client(database, owner(company_id="company-b"))
    assert other_company.get("/nexus/projects?scope=company").json() == []
    assert (
        other_company.put(
            f"/nexus/projects/{created.json()['id']}",
            json={"name": "Changed"},
        ).status_code
        == 404
    )


def test_project_records_are_isolated_by_owner_and_requires_owner_access():
    database = Database()
    client = make_client(database, owner())
    created = client.post("/nexus/projects", json={"name": "Private"})
    assert created.status_code == 201

    another_user = make_client(database, owner(user_id="owner-2"))
    assert another_user.get("/nexus/projects?scope=personal").json() == []
    assert (
        another_user.put(
            f"/nexus/projects/{created.json()['id']}",
            json={"name": "Changed"},
        ).status_code
        == 404
    )

    unauthorized = make_client(database, {"id": "worker", "is_primary_owner": False})
    assert (
        unauthorized.post("/nexus/projects", json={"name": "No access"}).status_code
        == 403
    )
