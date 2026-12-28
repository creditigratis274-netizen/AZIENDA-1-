import hashlib
import io
import logging
import os
import re
import uuid
import asyncio
import zipfile
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field


MAX_FILE_SIZE = 25 * 1024 * 1024
ALLOWED_TYPES = {
    ".pdf": ("application/pdf", b"%PDF-"),
    ".doc": ("application/msword", bytes.fromhex("D0CF11E0A1B11AE1")),
    ".xls": ("application/vnd.ms-excel", bytes.fromhex("D0CF11E0A1B11AE1")),
    ".docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", b"PK\x03\x04"),
    ".xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", b"PK\x03\x04"),
    ".csv": ("text/csv", None),
    ".jpg": ("image/jpeg", b"\xff\xd8\xff"),
    ".jpeg": ("image/jpeg", b"\xff\xd8\xff"),
    ".png": ("image/png", b"\x89PNG\r\n\x1a\n"),
}
DEFAULT_CATEGORIES = (
    "FILES FOR THE WORKERS",
    "STOCK CHECKING RECORDS",
    "PERSONAL",
)


class CategoryIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    parent_id: str | None = Field(default=None, max_length=80)
    restricted_to: list[str] = Field(default_factory=list, max_length=100)


class DocumentUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = Field(default=None, max_length=2000)
    folder_id: str | None = Field(default=None, max_length=80)
    category: str | None = Field(default=None, max_length=100)
    tags: list[str] | None = Field(default=None, max_length=30)
    related_company: str | None = Field(default=None, max_length=160)
    related_record_type: str | None = Field(default=None, max_length=40)
    related_record_id: str | None = Field(default=None, max_length=100)
    expires_at: str | None = Field(default=None, max_length=10)
    reminder_days: list[int] | None = Field(default=None, max_length=8)
    favorite: bool | None = None


class ShareIn(BaseModel):
    user_ids: list[str] = Field(max_length=100)


def _now():
    return datetime.now(timezone.utc).isoformat()


def _file_root():
    return Path(os.environ.get(
        "DOCUMENT_VAULT_STORAGE_DIR",
        Path(__file__).parent / "data" / "document-vault",
    )).resolve()


def _storage_path(company_id, storage_key):
    if not re.fullmatch(r"[a-f0-9]{32}\.[a-z0-9]{1,8}", storage_key or ""):
        raise HTTPException(500, "Document storage reference is invalid.")
    company_key = hashlib.sha256(company_id.encode("utf-8")).hexdigest()
    root = _file_root()
    path = (root / company_key / storage_key).resolve()
    if root not in path.parents:
        raise HTTPException(500, "Document storage reference is invalid.")
    return path


def _object_storage_configuration():
    bucket = os.environ.get("DOCUMENT_VAULT_S3_BUCKET")
    if not bucket:
        return None
    names = (
        "DOCUMENT_VAULT_S3_ENDPOINT_URL",
        "DOCUMENT_VAULT_S3_ACCESS_KEY_ID",
        "DOCUMENT_VAULT_S3_SECRET_ACCESS_KEY",
    )
    missing = [name for name in names if not os.environ.get(name)]
    if missing:
        raise HTTPException(503, "Private document object storage is not fully configured.")
    return {
        "bucket": bucket,
        "endpoint_url": os.environ["DOCUMENT_VAULT_S3_ENDPOINT_URL"],
        "access_key_id": os.environ["DOCUMENT_VAULT_S3_ACCESS_KEY_ID"],
        "secret_access_key": os.environ["DOCUMENT_VAULT_S3_SECRET_ACCESS_KEY"],
        "region": os.environ.get("DOCUMENT_VAULT_S3_REGION", "auto"),
    }


def _s3_client(configuration):
    import boto3

    return boto3.client(
        "s3",
        endpoint_url=configuration["endpoint_url"],
        region_name=configuration["region"],
        aws_access_key_id=configuration["access_key_id"],
        aws_secret_access_key=configuration["secret_access_key"],
    )


def _object_key(company_id, storage_key):
    company_key = hashlib.sha256(company_id.encode("utf-8")).hexdigest()
    return f"document-vault/{company_key}/{storage_key}"


def _store_bytes(company_id, storage_key, content, mime_type):
    configuration = _object_storage_configuration()
    if configuration:
        _s3_client(configuration).put_object(
            Bucket=configuration["bucket"],
            Key=_object_key(company_id, storage_key),
            Body=content,
            ContentType=mime_type,
        )
        return
    path = _storage_path(company_id, storage_key)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.parent.chmod(0o700)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as stored_file:
        stored_file.write(content)


def _read_bytes(company_id, storage_key):
    configuration = _object_storage_configuration()
    if configuration:
        response = _s3_client(configuration).get_object(
            Bucket=configuration["bucket"],
            Key=_object_key(company_id, storage_key),
        )
        try:
            return response["Body"].read()
        finally:
            response["Body"].close()
    return _storage_path(company_id, storage_key).read_bytes()


def _delete_storage(company_id, storage_key):
    configuration = _object_storage_configuration()
    if configuration:
        _s3_client(configuration).delete_object(
            Bucket=configuration["bucket"],
            Key=_object_key(company_id, storage_key),
        )
        return
    _storage_path(company_id, storage_key).unlink(missing_ok=True)


def validate_file_content(filename, content):
    extension = Path(filename).suffix.lower()
    file_type = ALLOWED_TYPES.get(extension)
    if not file_type:
        raise HTTPException(415, "This file type is not supported.")
    mime_type, signature = file_type
    if extension == ".csv":
        if b"\x00" in content:
            raise HTTPException(415, "The CSV file does not contain valid text.")
        try:
            content.decode("utf-8-sig")
        except UnicodeDecodeError as error:
            raise HTTPException(415, "CSV files must use UTF-8 encoding.") from error
    elif not content.startswith(signature):
        raise HTTPException(415, "The file content does not match its extension.")
    if extension in {".docx", ".xlsx"}:
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                entries = set(archive.namelist())
        except zipfile.BadZipFile as error:
            raise HTTPException(415, "The Office document archive is invalid.") from error
        expected = "word/document.xml" if extension == ".docx" else "xl/workbook.xml"
        if "[Content_Types].xml" not in entries or expected not in entries:
            raise HTTPException(415, "The Office document structure is invalid.")
    return extension, mime_type


def create_document_vault_router(get_current_user, database, base_database):
    router = APIRouter(prefix="/document-vault", tags=["document-vault"])

    def role(user):
        return user.get("_active_role") or user.get("role") or "user"

    def is_admin(user):
        return role(user) in {"owner", "admin"}

    async def supported_category(name):
        if any(name.casefold() == category.casefold() for category in DEFAULT_CATEGORIES):
            return True
        return bool(await database.document_vault_categories.find_one(
            {"name": {"$regex": f"^{re.escape(name)}$", "$options": "i"}},
            {"_id": 0, "id": 1},
        ))

    async def can_access_folder(folder, user, seen=None):
        if not folder:
            return True
        seen = seen or set()
        if folder["id"] in seen:
            return False
        seen.add(folder["id"])
        if is_admin(user):
            return True
        restricted_to = folder.get("restricted_to", [])
        if restricted_to and user["id"] not in restricted_to:
            return False
        parent_id = folder.get("parent_id")
        if not parent_id:
            return True
        parent = await database.document_vault_folders.find_one(
            {"id": parent_id}, {"_id": 0},
        )
        return bool(parent) and await can_access_folder(parent, user, seen)

    def public_document(doc):
        result = {key: value for key, value in doc.items() if key != "storage_key"}
        result["versions"] = [
            {key: value for key, value in version.items() if key != "storage_key"}
            for version in doc.get("versions", [])
        ]
        return result

    async def get_document(document_id, user):
        doc = await database.document_vault_docs.find_one(
            {"id": document_id, "deleted_at": None}, {"_id": 0},
        )
        if not doc:
            raise HTTPException(404, "Document not found.")
        folder = None
        if doc.get("folder_id"):
            folder = await database.document_vault_folders.find_one(
                {"id": doc["folder_id"]}, {"_id": 0},
            )
        if not await can_access_folder(folder, user) and user["id"] not in doc.get("shared_with", []):
            raise HTTPException(404, "Document not found.")
        return doc

    async def audit(action, user, document_id=None, details=None):
        await database.document_vault_audit.insert_one({
            "id": uuid.uuid4().hex,
            "user_id": user["id"],
            "user_name": user.get("name") or user.get("username") or "",
            "action": action,
            "document_id": document_id,
            "details": details or {},
            "created_at": _now(),
        })

    async def sync_expiration_reminders(doc, changes, user):
        company_id = user.get("_active_company_id") or user.get("company_id")
        await base_database.calendar_reminders.delete_many({
            "company_id": company_id,
            "document_vault_document_id": doc["id"],
            "document_vault_expiration": True,
        })
        expires_at = changes.get("expires_at", doc.get("expires_at"))
        offsets = changes.get("reminder_days", doc.get("reminder_days", []))
        if not expires_at or not offsets:
            return
        expiry_date = datetime.strptime(expires_at, "%Y-%m-%d").date()
        if expiry_date < datetime.now(timezone.utc).date():
            return
        zone = ZoneInfo("Africa/Johannesburg")
        event_time = datetime.combine(expiry_date, time(9, 0), tzinfo=zone)
        for offset in sorted(set(offsets), reverse=True):
            trigger_at = (event_time - timedelta(days=offset)).astimezone(timezone.utc)
            reminder = {
                "id": uuid.uuid4().hex,
                "company_id": company_id,
                "user_id": user["id"],
                "title": f"Document expires: {changes.get('name', doc['name'])}",
                "description": f"Expiration reminder for {changes.get('name', doc['name'])}.",
                "date": expires_at,
                "start_time": "09:00",
                "end_time": "09:15",
                "category": "Business",
                "priority": "High",
                "timezone": "Africa/Johannesburg",
                "notification_minutes_before": offset * 1440,
                "recurrence": None,
                "scope": "personal",
                "project_id": None,
                "status": "active",
                "created_at": _now(),
                "updated_at": _now(),
                "notification_status": "pending",
                "next_occurrence_at": trigger_at.isoformat(),
                "document_vault_document_id": doc["id"],
                "document_vault_expiration": True,
            }
            await base_database.calendar_reminders.insert_one(reminder)

    async def save_upload(upload, company_id):
        filename = Path(upload.filename or "").name.strip()
        if not filename or len(filename) > 240:
            raise HTTPException(422, "A valid file name is required.")
        content = await upload.read(MAX_FILE_SIZE + 1)
        if not content:
            raise HTTPException(422, f"{filename} is empty.")
        if len(content) > MAX_FILE_SIZE:
            raise HTTPException(413, f"{filename} exceeds the 25 MB file limit.")
        extension, mime_type = validate_file_content(filename, content)
        storage_key = f"{uuid.uuid4().hex}{extension}"
        try:
            await asyncio.to_thread(_store_bytes, company_id, storage_key, content, mime_type)
        except OSError as error:
            logging.exception("Document Vault storage write failed")
            raise HTTPException(503, "Private document storage is unavailable.") from error
        except HTTPException:
            raise
        except Exception as error:
            logging.exception("Private object storage write failed")
            raise HTTPException(503, "Private document storage is unavailable.") from error
        return filename, content, extension, mime_type, storage_key

    @router.get("/categories")
    async def categories(user=Depends(get_current_user)):
        counts = {}
        cursor = database.document_vault_docs.find(
            {"deleted_at": None}, {"_id": 0, "category": 1, "folder_id": 1, "shared_with": 1},
        )
        async for item in cursor:
            folder = None
            if item.get("folder_id"):
                folder = await database.document_vault_folders.find_one(
                    {"id": item["folder_id"]}, {"_id": 0},
                )
            if not await can_access_folder(folder, user) and user["id"] not in item.get("shared_with", []):
                continue
            category_name = item.get("category") or DEFAULT_CATEGORIES[0]
            counts[category_name] = (
                counts.get(category_name, 0) + 1
            )
        custom = await database.document_vault_categories.find(
            {}, {"_id": 0, "name": 1},
        ).sort([("name", 1)]).to_list(500)
        names = [*DEFAULT_CATEGORIES, *[
            item["name"] for item in custom
            if item.get("name") and item["name"] not in DEFAULT_CATEGORIES
        ]]
        return {"items": [{"name": name, "count": counts.get(name, 0)} for name in names]}

    @router.post("/categories", status_code=201)
    async def create_category(body: CategoryIn, user=Depends(get_current_user)):
        if not is_admin(user):
            raise HTTPException(403, "Only a company administrator can create document categories.")
        name = body.name.strip()
        if not name:
            raise HTTPException(422, "Category name cannot be blank.")
        if len(name) > 80:
            raise HTTPException(422, "Category names cannot exceed 80 characters.")
        if await supported_category(name):
            raise HTTPException(409, "A document category with this name already exists.")
        category = {
            "id": uuid.uuid4().hex,
            "name": name,
            "created_by": user["id"],
            "created_at": _now(),
        }
        await database.document_vault_categories.insert_one(category)
        await audit("category_created", user, details={"category": name})
        category.pop("_id", None)
        return category

    @router.get("/folders")
    async def folders(user=Depends(get_current_user)):
        items = await database.document_vault_folders.find(
            {}, {"_id": 0},
        ).sort([("name", 1)]).to_list(500)
        visible = []
        for item in items:
            if await can_access_folder(item, user):
                visible.append(item)
        return {"items": visible}

    @router.post("/folders", status_code=201)
    async def create_folder(body: FolderIn, user=Depends(get_current_user)):
        name = body.name.strip()
        if not name:
            raise HTTPException(422, "Folder name cannot be blank.")
        parent = None
        if body.parent_id:
            parent = await database.document_vault_folders.find_one(
                {"id": body.parent_id}, {"_id": 0},
            )
            if not parent or not await can_access_folder(parent, user):
                raise HTTPException(404, "Parent folder not found.")
        if body.restricted_to and not is_admin(user):
            raise HTTPException(403, "Only a company administrator can restrict a folder.")
        company_id = user.get("_active_company_id") or user.get("company_id")
        for user_id in body.restricted_to:
            member = await base_database.users.find_one(
                {"id": user_id}, {"_id": 0, "company_roles": 1, "company_ids": 1},
            )
            if not member or (
                member.get("company_roles", {}).get(company_id) not in {"owner", "admin", "user"}
                and company_id not in member.get("company_ids", [])
            ):
                raise HTTPException(422, "Restricted users must belong to this company.")
        folder = {
            "id": uuid.uuid4().hex,
            "name": name,
            "parent_id": body.parent_id,
            "restricted_to": list(dict.fromkeys(body.restricted_to)),
            "created_by": user["id"],
            "created_at": _now(),
        }
        await database.document_vault_folders.insert_one(folder)
        await audit("folder_created", user, details={"folder_id": folder["id"]})
        folder.pop("_id", None)
        return folder

    @router.get("/documents")
    async def list_documents(
        folder_id: str | None = None,
        category: str | None = None,
        search: str | None = None,
        favorite: bool | None = None,
        shared: bool | None = None,
        sort: str = "modified",
        user=Depends(get_current_user),
    ):
        query = {"deleted_at": None}
        if folder_id:
            query["folder_id"] = folder_id
        if category:
            query["category"] = category
        if favorite is not None:
            query["favorite"] = favorite
        if shared is True:
            query["shared_with"] = user["id"]
        if search:
            terms = [term for term in search.strip().split() if term][:8]
            if terms:
                query["$and"] = [{
                    "$or": [
                        {"name": {"$regex": re.escape(term), "$options": "i"}},
                        {"description": {"$regex": re.escape(term), "$options": "i"}},
                        {"tags": {"$regex": re.escape(term), "$options": "i"}},
                    ],
                } for term in terms]
        sort_field = {"name": "name", "created": "created_at"}.get(sort, "updated_at")
        direction = 1 if sort == "name" else -1
        items = await database.document_vault_docs.find(query, {"_id": 0}).sort(
            [(sort_field, direction)],
        ).limit(500).to_list(500)
        visible = []
        for item in items:
            folder = None
            if item.get("folder_id"):
                folder = await database.document_vault_folders.find_one(
                    {"id": item["folder_id"]}, {"_id": 0},
                )
            if (
                await can_access_folder(folder, user)
                or user["id"] in item.get("shared_with", [])
            ):
                visible.append(public_document(item))
        return {"items": visible}

    @router.get("/stats")
    async def stats(user=Depends(get_current_user)):
        docs = database.document_vault_docs.find(
            {"deleted_at": None}, {
                "_id": 0,
                "size": 1,
                "expires_at": 1,
                "favorite": 1,
                "shared_with": 1,
                "folder_id": 1,
                "created_at": 1,
            },
        )
        docs = await docs.to_list(None)
        visible = []
        for item in docs:
            folder = None
            if item.get("folder_id"):
                folder = await database.document_vault_folders.find_one(
                    {"id": item["folder_id"]}, {"_id": 0},
                )
            if await can_access_folder(folder, user) or user["id"] in item.get("shared_with", []):
                visible.append(item)
        today = datetime.now(timezone.utc).date()
        expiring = [
            item for item in visible
            if item.get("expires_at")
            and 0 <= (datetime.fromisoformat(item["expires_at"]).date() - today).days <= 30
        ]
        recent_cutoff = (today - timedelta(days=7)).isoformat()
        return {
            "total": len(visible),
            "recent": sum(str(item.get("created_at", ""))[:10] >= recent_cutoff for item in visible),
            "favorites": sum(bool(item.get("favorite")) for item in visible),
            "shared": sum(user["id"] in item.get("shared_with", []) for item in visible),
            "attention": sum(
                bool(item.get("expires_at"))
                and datetime.fromisoformat(item["expires_at"]).date() < today
                for item in visible
            ),
            "expiring": len(expiring),
            "storage_bytes": sum(item.get("size", 0) for item in visible),
        }

    @router.post("/upload", status_code=201)
    async def upload_documents(
        files: list[UploadFile] = File(...),
        folder_id: str | None = Form(default=None),
        category: str = Form(default=DEFAULT_CATEGORIES[0]),
        user=Depends(get_current_user),
    ):
        if not files or len(files) > 20:
            raise HTTPException(422, "Choose between 1 and 20 files.")
        if not await supported_category(category):
            raise HTTPException(422, "Choose a supported document category.")
        folder = None
        if folder_id:
            folder = await database.document_vault_folders.find_one(
                {"id": folder_id}, {"_id": 0},
            )
            if not folder or not await can_access_folder(folder, user):
                raise HTTPException(404, "Destination folder not found.")
        company_id = user.get("_active_company_id") or user.get("company_id")
        if not company_id:
            raise HTTPException(403, "A company workspace is required.")
        created = []
        stored_keys = []
        try:
            for upload in files:
                filename, content, extension, mime_type, storage_key = await save_upload(
                    upload, company_id,
                )
                stored_keys.append(storage_key)
                doc = {
                    "id": uuid.uuid4().hex,
                    "name": filename,
                    "storage_key": storage_key,
                    "mime_type": mime_type,
                    "extension": extension.lstrip("."),
                    "size": len(content),
                    "folder_id": folder_id,
                    "category": category,
                    "description": "",
                    "tags": [],
                    "related_company": "",
                    "related_record_type": "",
                    "related_record_id": "",
                    "expires_at": None,
                    "reminder_days": [],
                    "favorite": False,
                    "owner_id": user["id"],
                    "owner_name": user.get("name") or user.get("username") or "",
                    "shared_with": [],
                    "version": 1,
                    "versions": [{
                        "version": 1,
                        "storage_key": storage_key,
                        "name": filename,
                        "mime_type": mime_type,
                        "extension": extension.lstrip("."),
                        "size": len(content),
                        "uploaded_by": user["id"],
                        "uploaded_at": _now(),
                    }],
                    "created_at": _now(),
                    "updated_at": _now(),
                    "deleted_at": None,
                }
                await database.document_vault_docs.insert_one(doc)
                created.append(doc)
                await audit("uploaded", user, doc["id"], {"name": filename})
                doc.pop("_id", None)
        except Exception:
            for storage_key in stored_keys:
                try:
                    await asyncio.to_thread(_delete_storage, company_id, storage_key)
                except Exception:
                    logging.exception("Failed to clean up incomplete document upload")
            for item in created:
                try:
                    await database.document_vault_docs.delete_one({"id": item["id"]})
                except Exception:
                    logging.exception("Failed to roll back incomplete document metadata")
            raise
        return {"items": [public_document(item) for item in created]}

    @router.get("/documents/{document_id}")
    async def document_details(document_id: str, user=Depends(get_current_user)):
        doc = await get_document(document_id, user)
        await audit("viewed", user, document_id)
        return public_document(doc)

    @router.put("/documents/{document_id}")
    async def update_document(
        document_id: str,
        body: DocumentUpdateIn,
        user=Depends(get_current_user),
    ):
        doc = await get_document(document_id, user)
        if not is_admin(user) and doc.get("owner_id") != user["id"]:
            raise HTTPException(403, "Only the uploader or a company administrator can edit this document.")
        changes = body.model_dump(exclude_unset=True)
        if "name" in changes:
            changes["name"] = changes["name"].strip()
            if not changes["name"]:
                raise HTTPException(422, "Document name cannot be blank.")
        if "category" in changes and not await supported_category(changes["category"]):
            raise HTTPException(422, "Choose a supported document category.")
        if "tags" in changes:
            changes["tags"] = list(dict.fromkeys(
                tag.strip()[:40] for tag in (changes["tags"] or []) if tag.strip()
            ))
        if "folder_id" in changes and changes["folder_id"]:
            folder = await database.document_vault_folders.find_one(
                {"id": changes["folder_id"]}, {"_id": 0},
            )
            if not folder or not await can_access_folder(folder, user):
                raise HTTPException(404, "Destination folder not found.")
        if changes.get("expires_at"):
            try:
                datetime.strptime(changes["expires_at"], "%Y-%m-%d")
            except ValueError as error:
                raise HTTPException(422, "Expiration date must use YYYY-MM-DD.") from error
        if "reminder_days" in changes and any(
            not isinstance(day, int) or day < 0 or day > 365 for day in changes["reminder_days"]
        ):
            raise HTTPException(422, "Reminder offsets must be between 0 and 365 days.")
        changes["updated_at"] = _now()
        await database.document_vault_docs.update_one(
            {"id": document_id}, {"$set": changes},
        )
        if {"expires_at", "reminder_days", "name"} & changes.keys():
            await sync_expiration_reminders(doc, changes, user)
        await audit("updated", user, document_id, {"fields": sorted(changes)})
        return public_document(await get_document(document_id, user))

    @router.post("/documents/{document_id}/versions", status_code=201)
    async def upload_version(
        document_id: str,
        file: UploadFile = File(...),
        user=Depends(get_current_user),
    ):
        doc = await get_document(document_id, user)
        if not is_admin(user) and doc.get("owner_id") != user["id"]:
            raise HTTPException(403, "Only the uploader or a company administrator can upload a version.")
        company_id = user.get("_active_company_id") or user.get("company_id")
        filename, content, extension, mime_type, storage_key = await save_upload(file, company_id)
        version = doc.get("version", 1) + 1
        entry = {
            "version": version,
            "storage_key": storage_key,
            "name": filename,
            "mime_type": mime_type,
            "extension": extension.lstrip("."),
            "size": len(content),
            "uploaded_by": user["id"],
            "uploaded_at": _now(),
        }
        try:
            await database.document_vault_docs.update_one(
                {"id": document_id},
                {"$set": {
                    "storage_key": storage_key,
                    "mime_type": mime_type,
                    "extension": extension.lstrip("."),
                    "size": len(content),
                    "version": version,
                    "updated_at": _now(),
                }, "$push": {"versions": entry}},
            )
        except Exception:
            try:
                await asyncio.to_thread(_delete_storage, company_id, storage_key)
            except Exception:
                logging.exception("Failed to clean up incomplete version upload")
            raise
        await audit("version_uploaded", user, document_id, {"version": version, "name": filename})
        return public_document(await get_document(document_id, user))

    @router.get("/documents/{document_id}/content")
    async def document_content(document_id: str, user=Depends(get_current_user)):
        doc = await get_document(document_id, user)
        company_id = user.get("_active_company_id") or user.get("company_id")
        try:
            content = await asyncio.to_thread(_read_bytes, company_id, doc["storage_key"])
        except FileNotFoundError as error:
            logging.exception("Private document file is missing from local storage")
            raise HTTPException(
                503,
                "The document file is missing from this server's private storage. "
                "Configure shared persistent storage for all backend instances.",
            ) from error
        except Exception as error:
            logging.exception("Private document read failed")
            raise HTTPException(503, "Private document storage is unavailable.") from error
        await audit("downloaded", user, document_id)
        filename = quote(doc["name"].replace('"', "").replace("\r", "").replace("\n", ""))
        return StreamingResponse(
            iter([content]),
            media_type=doc["mime_type"],
            headers={
                "Content-Disposition": f"inline; filename*=UTF-8''{filename}",
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    @router.get("/documents/{document_id}/history")
    async def document_history(document_id: str, user=Depends(get_current_user)):
        doc = await get_document(document_id, user)
        records = await database.document_vault_audit.find(
            {"document_id": document_id}, {"_id": 0},
        ).sort([("created_at", -1)]).limit(100).to_list(100)
        versions = [
            {key: value for key, value in version.items() if key != "storage_key"}
            for version in doc.get("versions", [])
        ]
        return {"versions": versions, "access": records}

    @router.get("/documents/{document_id}/versions/{version_number}/content")
    async def version_content(
        document_id: str,
        version_number: int,
        user=Depends(get_current_user),
    ):
        doc = await get_document(document_id, user)
        version = next(
            (item for item in doc.get("versions", []) if item.get("version") == version_number),
            None,
        )
        if not version:
            raise HTTPException(404, "Document version not found.")
        company_id = user.get("_active_company_id") or user.get("company_id")
        try:
            content = await asyncio.to_thread(
                _read_bytes, company_id, version["storage_key"],
            )
        except FileNotFoundError as error:
            logging.exception("Private document version is missing from local storage")
            raise HTTPException(
                503,
                "The document version is missing from this server's private storage. "
                "Configure shared persistent storage for all backend instances.",
            ) from error
        except Exception as error:
            logging.exception("Private document version read failed")
            raise HTTPException(503, "Private document storage is unavailable.") from error
        await audit("version_downloaded", user, document_id, {"version": version_number})
        version_name = version.get("name") or doc["name"]
        filename = quote(version_name.replace('"', "").replace("\r", "").replace("\n", ""))
        return StreamingResponse(
            iter([content]),
            media_type=version.get("mime_type") or doc["mime_type"],
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    @router.post("/documents/{document_id}/share")
    async def share_document(
        document_id: str,
        body: ShareIn,
        user=Depends(get_current_user),
    ):
        if not is_admin(user):
            raise HTTPException(403, "Only a company administrator can share documents.")
        doc = await get_document(document_id, user)
        company_id = user.get("_active_company_id") or user.get("company_id")
        recipients = []
        for recipient_id in dict.fromkeys(body.user_ids):
            recipient = await base_database.users.find_one(
                {"id": recipient_id}, {"_id": 0, "company_roles": 1, "company_ids": 1},
            )
            if not recipient or (
                recipient.get("company_roles", {}).get(company_id) not in {"owner", "admin", "user"}
                and company_id not in recipient.get("company_ids", [])
            ):
                raise HTTPException(422, "Every recipient must belong to this company.")
            recipients.append(recipient_id)
        await database.document_vault_docs.update_one(
            {"id": doc["id"]},
            {"$set": {"shared_with": recipients, "updated_at": _now()}},
        )
        await audit("shared", user, document_id, {"recipient_count": len(recipients)})
        return {"ok": True, "shared_with": recipients}

    @router.post("/intelligence/search")
    async def intelligence_search(body: dict, user=Depends(get_current_user)):
        query = str(body.get("query") or "").strip()[:240]
        if not query:
            raise HTTPException(422, "Enter a search query.")
        terms = [term for term in query.split() if len(term) > 1][:8]
        clauses = [{
            "$or": [
                {"name": {"$regex": re.escape(term), "$options": "i"}},
                {"description": {"$regex": re.escape(term), "$options": "i"}},
                {"tags": {"$regex": re.escape(term), "$options": "i"}},
                {"category": {"$regex": re.escape(term), "$options": "i"}},
            ],
        } for term in terms]
        items = await database.document_vault_docs.find(
            {"deleted_at": None, "$and": clauses}, {"_id": 0},
        ).limit(20).to_list(20)
        results = []
        for item in items:
            try:
                doc = await get_document(item["id"], user)
            except HTTPException as error:
                if error.status_code == 404:
                    continue
                raise
            results.append({
                "id": doc["id"],
                "name": doc["name"],
                "category": doc.get("category"),
                "matched_fields": [
                    field for field in ("name", "description", "tags", "category")
                    if any(term.casefold() in str(doc.get(field) or "").casefold() for term in terms)
                ],
            })
        await audit("intelligence_search", user, details={"query": query})
        return {
            "items": results,
            "notice": "Search uses document names, tags and descriptions only. Document contents are not sent to an AI service.",
        }

    @router.get("/audit")
    async def audit_history(user=Depends(get_current_user)):
        if not is_admin(user):
            raise HTTPException(403, "Only a company administrator can view the audit log.")
        items = await database.document_vault_audit.find(
            {}, {"_id": 0},
        ).sort([("created_at", -1)]).limit(200).to_list(200)
        return {"items": items}

    return router
