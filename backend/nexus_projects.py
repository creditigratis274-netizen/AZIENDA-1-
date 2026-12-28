from copy import deepcopy
from datetime import datetime
from typing import Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field


class ProjectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=2000)
    category: str = Field(default="", max_length=80)
    icon: str = Field(default="", max_length=20)
    cover_image: str = Field(default="", max_length=2000)
    start_date: str = Field(default="", max_length=10)
    deadline: str = Field(default="", max_length=10)
    priority: Literal["Low", "Medium", "High"] = "Medium"
    status: Literal["Planning", "In progress", "On hold", "Completed", "Archived"] = (
        "Planning"
    )
    budget: float | None = Field(default=None, ge=0)
    github_url: str = Field(default="", max_length=500)
    documents: list[str] = Field(default_factory=list, max_length=100)
    notes: str = Field(default="", max_length=5000)
    members: list[str] = Field(default_factory=list, max_length=50)
    scope: Literal["personal", "company"] = "personal"


class ProjectUpdateIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=2000)
    category: str | None = Field(default=None, max_length=80)
    icon: str | None = Field(default=None, max_length=20)
    cover_image: str | None = Field(default=None, max_length=2000)
    start_date: str | None = Field(default=None, max_length=10)
    deadline: str | None = Field(default=None, max_length=10)
    priority: Literal["Low", "Medium", "High"] | None = None
    status: (
        Literal["Planning", "In progress", "On hold", "Completed", "Archived"] | None
    ) = None
    budget: float | None = Field(default=None, ge=0)
    github_url: str | None = Field(default=None, max_length=500)
    documents: list[str] | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=5000)
    members: list[str] | None = Field(default=None, max_length=50)


class TaskIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    status: Literal["Backlog", "To Do", "In Progress", "In Review", "Completed"] = (
        "To Do"
    )
    priority: Literal["Low", "Medium", "High"] = "Medium"
    due_date: str = Field(default="", max_length=10)
    notes: str = Field(default="", max_length=2000)
    checklist: list[str] = Field(default_factory=list, max_length=100)


class TaskUpdateIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    status: (
        Literal["Backlog", "To Do", "In Progress", "In Review", "Completed"] | None
    ) = None
    priority: Literal["Low", "Medium", "High"] | None = None
    due_date: str | None = Field(default=None, max_length=10)
    notes: str | None = Field(default=None, max_length=2000)
    checklist: list[str] | None = Field(default=None, max_length=100)


class MilestoneIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str = Field(min_length=1, max_length=160)
    due_date: str = Field(default="", max_length=10)
    completed: bool = False


class MilestoneUpdateIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str | None = Field(default=None, min_length=1, max_length=160)
    due_date: str | None = Field(default=None, max_length=10)
    completed: bool | None = None


def _now():
    return datetime.now(ZoneInfo("Africa/Johannesburg"))


def _public(project):
    result = deepcopy(project)
    result.pop("_id", None)
    return result


def create_nexus_projects_router(get_current_user, database, require_owner):
    router = APIRouter(prefix="/nexus/projects", tags=["nexus-projects"])
    projects = database.nexus_projects

    def authorize(user):
        require_owner(user)
        if not user.get("id"):
            raise HTTPException(401, "Authenticated owner identity is required.")

    def query_for_scope(user, scope):
        if scope == "personal":
            return {"owner_id": user["id"], "scope": "personal"}
        company_id = user.get("_active_company_id") or user.get("company_id")
        if not company_id:
            raise HTTPException(
                403, "An active company is required for company projects."
            )
        return {
            "owner_id": user["id"],
            "scope": "company",
            "company_id": company_id,
        }

    async def get_project(project_id, user):
        authorize(user)
        company_id = user.get("_active_company_id") or user.get("company_id")
        query = {
            "id": project_id,
            "owner_id": user["id"],
            "$or": [
                {"scope": "personal"},
                {"scope": "company", "company_id": company_id},
            ],
        }
        project = await projects.find_one(query, {"_id": 0})
        if not project:
            raise HTTPException(404, "Project not found.")
        return project

    def activity(project, message):
        entries = project.get("activity", [])
        entries.insert(
            0,
            {
                "id": uuid4().hex,
                "message": message,
                "created_at": _now().isoformat(),
            },
        )
        return entries[:100]

    def update_progress(project):
        tasks = project.get("tasks", [])
        if tasks:
            project["progress"] = round(
                sum(task.get("status") == "Completed" for task in tasks)
                * 100
                / len(tasks)
            )

    @router.get("")
    async def list_projects(
        scope: Literal["personal", "company"] = Query("personal"),
        user=Depends(get_current_user),
    ):
        authorize(user)
        items = (
            await projects.find(
                query_for_scope(user, scope),
                {"_id": 0},
            )
            .sort([("updated_at", -1)])
            .limit(500)
            .to_list(500)
        )
        return items

    @router.get("/intelligence")
    async def project_intelligence(
        scope: Literal["personal", "company"] = Query("personal"),
        user=Depends(get_current_user),
    ):
        authorize(user)
        items = await projects.find(
            query_for_scope(user, scope),
            {"_id": 0},
        ).to_list(500)
        today = _now().date().isoformat()
        at_risk = [
            {"project": item["name"], "deadline": item["deadline"]}
            for item in items
            if item.get("deadline")
            and item["deadline"] < today
            and item.get("status") != "Completed"
        ]
        overdue_tasks = [
            {
                "task": task["title"],
                "project": item["name"],
                "due_date": task["due_date"],
            }
            for item in items
            for task in item.get("tasks", [])
            if task.get("due_date")
            and task["due_date"] < today
            and task.get("status") != "Completed"
        ]
        return {
            "summary": (
                f"{len(items)} projects, {sum(len(item.get('tasks', [])) for item in items)} tasks, "
                f"{len(at_risk)} projects and {len(overdue_tasks)} tasks overdue."
            ),
            "facts": {"at_risk": at_risk, "overdue_tasks": overdue_tasks},
        }

    @router.post("", status_code=201)
    async def create_project(body: ProjectIn, user=Depends(get_current_user)):
        authorize(user)
        payload = body.model_dump()
        payload["name"] = payload["name"].strip()
        if not payload["name"]:
            raise HTTPException(422, "Project name cannot be blank.")
        scope = payload.pop("scope")
        project = {
            **payload,
            "id": uuid4().hex,
            "scope": scope,
            "owner_id": user["id"],
            "company_id": (
                user.get("_active_company_id") or user.get("company_id")
                if scope == "company"
                else None
            ),
            "progress": 0,
            "tasks": [],
            "milestones": [],
            "activity": [],
            "created_at": _now().isoformat(),
            "updated_at": _now().isoformat(),
        }
        if scope == "company" and not project["company_id"]:
            raise HTTPException(
                403, "An active company is required for company projects."
            )
        project["activity"] = activity(project, "Project created")
        await projects.insert_one(project)
        return _public(project)

    @router.put("/{project_id}")
    async def update_project(
        project_id: str,
        body: ProjectUpdateIn,
        user=Depends(get_current_user),
    ):
        project = await get_project(project_id, user)
        changes = body.model_dump(exclude_unset=True, exclude_none=True)
        if "name" in changes:
            changes["name"] = changes["name"].strip()
            if not changes["name"]:
                raise HTTPException(422, "Project name cannot be blank.")
        project.update(changes)
        project["updated_at"] = _now().isoformat()
        project["activity"] = activity(project, "Project updated")
        await projects.update_one(
            {"id": project_id, "owner_id": user["id"]},
            {
                "$set": {
                    key: project[key]
                    for key in (*changes.keys(), "updated_at", "activity")
                }
            },
        )
        return _public(project)

    @router.delete("/{project_id}")
    async def delete_project(project_id: str, user=Depends(get_current_user)):
        await get_project(project_id, user)
        await projects.delete_one({"id": project_id, "owner_id": user["id"]})
        return {"ok": True}

    @router.post("/{project_id}/tasks", status_code=201)
    async def create_task(
        project_id: str, body: TaskIn, user=Depends(get_current_user)
    ):
        project = await get_project(project_id, user)
        task = {
            **body.model_dump(),
            "title": body.title.strip(),
            "id": uuid4().hex,
            "completed": body.status == "Completed",
            "created_at": _now().isoformat(),
            "updated_at": _now().isoformat(),
        }
        if not task["title"]:
            raise HTTPException(422, "Task title cannot be blank.")
        project.setdefault("tasks", []).append(task)
        update_progress(project)
        project["activity"] = activity(project, f"Task created: {task['title']}")
        project["updated_at"] = _now().isoformat()
        await projects.update_one(
            {"id": project_id, "owner_id": user["id"]},
            {
                "$set": {
                    "tasks": project["tasks"],
                    "progress": project["progress"],
                    "activity": project["activity"],
                    "updated_at": project["updated_at"],
                }
            },
        )
        return _public(project)

    @router.put("/{project_id}/tasks/{task_id}")
    async def update_task(
        project_id: str,
        task_id: str,
        body: TaskUpdateIn,
        user=Depends(get_current_user),
    ):
        project = await get_project(project_id, user)
        task = next(
            (item for item in project.get("tasks", []) if item["id"] == task_id), None
        )
        if not task:
            raise HTTPException(404, "Task not found.")
        changes = body.model_dump(exclude_unset=True, exclude_none=True)
        task.update(changes)
        if "status" in changes:
            task["completed"] = changes["status"] == "Completed"
        task["updated_at"] = _now().isoformat()
        update_progress(project)
        project["activity"] = activity(project, f"Task updated: {task['title']}")
        project["updated_at"] = _now().isoformat()
        await projects.update_one(
            {"id": project_id, "owner_id": user["id"]},
            {
                "$set": {
                    "tasks": project["tasks"],
                    "progress": project["progress"],
                    "activity": project["activity"],
                    "updated_at": project["updated_at"],
                }
            },
        )
        return _public(project)

    @router.post("/{project_id}/milestones", status_code=201)
    async def create_milestone(
        project_id: str,
        body: MilestoneIn,
        user=Depends(get_current_user),
    ):
        project = await get_project(project_id, user)
        milestone = {
            **body.model_dump(),
            "title": body.title.strip(),
            "id": uuid4().hex,
        }
        if not milestone["title"]:
            raise HTTPException(422, "Milestone title cannot be blank.")
        project.setdefault("milestones", []).append(milestone)
        project["activity"] = activity(
            project, f"Milestone created: {milestone['title']}"
        )
        project["updated_at"] = _now().isoformat()
        await projects.update_one(
            {"id": project_id, "owner_id": user["id"]},
            {
                "$set": {
                    "milestones": project["milestones"],
                    "activity": project["activity"],
                    "updated_at": project["updated_at"],
                }
            },
        )
        return _public(project)

    @router.put("/{project_id}/milestones/{milestone_id}")
    async def update_milestone(
        project_id: str,
        milestone_id: str,
        body: MilestoneUpdateIn,
        user=Depends(get_current_user),
    ):
        project = await get_project(project_id, user)
        milestone = next(
            (
                item
                for item in project.get("milestones", [])
                if item["id"] == milestone_id
            ),
            None,
        )
        if not milestone:
            raise HTTPException(404, "Milestone not found.")
        changes = body.model_dump(exclude_unset=True, exclude_none=True)
        milestone.update(changes)
        project["activity"] = activity(
            project, f"Milestone updated: {milestone['title']}"
        )
        project["updated_at"] = _now().isoformat()
        await projects.update_one(
            {"id": project_id, "owner_id": user["id"]},
            {
                "$set": {
                    "milestones": project["milestones"],
                    "activity": project["activity"],
                    "updated_at": project["updated_at"],
                }
            },
        )
        return _public(project)

    return router
