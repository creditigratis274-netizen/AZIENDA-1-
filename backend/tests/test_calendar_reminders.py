import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

import server


def reminder_body(**overrides):
    return {
        "title": "Check monthly invoices",
        "description": "",
        "date": "2026-12-20",
        "start_time": "09:00",
        "end_time": "09:30",
        "category": "Business",
        "priority": "High",
        "timezone": "Africa/Johannesburg",
        "notification_minutes_before": 0,
        "recurrence": None,
        "scope": "personal",
        **overrides,
    }


class OrderLookup:
    def __init__(self, order):
        self.order = order

    async def find_one(self, query, projection=None):
        if self.order and query.get("id") == self.order.get("id"):
            return dict(self.order)
        return None


def test_calendar_reminder_resolves_open_order(monkeypatch):
    monkeypatch.setattr(server, "db", SimpleNamespace(orders=OrderLookup({
        "id": "order-1",
        "reference": "ORD-001",
        "customer_name": "Mario Rossi",
        "status": "To Send",
    })))
    body = server.CalendarReminderIn(**reminder_body(
        order_id="order-1",
        order_reference="wrong-reference",
        customer_name="Wrong customer",
    ))

    resolved = asyncio.run(server.resolve_calendar_order_link(body))

    assert resolved.order_id == "order-1"
    assert resolved.order_reference == "ORD-001"
    assert resolved.customer_name == "Mario Rossi"


def test_calendar_reminder_keeps_free_text_customer_without_order():
    body = server.CalendarReminderIn(**reminder_body(
        customer_name="  New customer  ",
    ))

    resolved = asyncio.run(server.resolve_calendar_order_link(body))

    assert resolved.order_id is None
    assert resolved.order_reference is None
    assert resolved.customer_name == "New customer"


def test_calendar_reminder_rejects_delivered_order(monkeypatch):
    monkeypatch.setattr(server, "db", SimpleNamespace(orders=OrderLookup({
        "id": "order-1",
        "reference": "ORD-001",
        "customer_name": "Mario Rossi",
        "status": "Delivered",
    })))
    body = server.CalendarReminderIn(**reminder_body(order_id="order-1"))

    with pytest.raises(server.HTTPException, match="open order"):
        asyncio.run(server.resolve_calendar_order_link(body))


def test_calendar_reminder_rejects_invalid_time_range_and_clock_format():
    with pytest.raises(ValidationError, match="End time must be later"):
        server.CalendarReminderIn(**reminder_body(end_time="09:00"))

    with pytest.raises(ValidationError, match="HH:MM"):
        server.CalendarReminderIn(**reminder_body(start_time="9:00"))


def test_calendar_schedule_respects_timezone_and_recurrence_end_date():
    reminder = server.CalendarReminderIn(**reminder_body(
        recurrence={"frequency": "weekly", "weekdays": [2], "end_date": "2026-12-23"},
    )).model_dump()
    reminder["notification_minutes_before"] = 15
    due = server.calendar_trigger_at("2026-12-16", "09:00", "Africa/Johannesburg", 15)

    assert due == "2026-12-16T06:45:00+00:00"
    assert server.next_calendar_occurrence(reminder, due) == "2026-12-23T06:45:00+00:00"
    assert server.next_calendar_occurrence(reminder, "2026-12-23T06:45:00+00:00") is None


def test_monthly_calendar_recurrence_handles_short_months():
    reminder = server.CalendarReminderIn(**reminder_body(
        date="2027-01-31",
        recurrence={"frequency": "monthly", "end_date": "2027-03-31"},
    )).model_dump()
    due = server.calendar_trigger_at("2027-01-31", "09:00", "Africa/Johannesburg")

    assert server.next_calendar_occurrence(reminder, due) == "2027-02-28T07:00:00+00:00"
    assert server.next_calendar_occurrence(reminder, "2027-02-28T07:00:00+00:00") == "2027-03-31T07:00:00+00:00"


class FakeCursor:
    def __init__(self, documents):
        self.documents = documents

    def sort(self, *_args):
        return self

    def limit(self, _limit):
        return self

    async def to_list(self, length):
        return self.documents[:length]


class FakeCollection:
    def __init__(self, documents=None):
        self.documents = documents or []

    def find(self, query, _projection=None):
        results = []
        for document in self.documents:
            if document.get("status") != query.get("status"):
                continue
            due_limit = query["next_occurrence_at"]["$lte"]
            if not document.get("next_occurrence_at") or document["next_occurrence_at"] > due_limit:
                continue
            lease = document.get("dispatch_lease_until")
            if lease and lease > due_limit:
                continue
            results.append(document.copy())
        return FakeCursor(results)

    async def find_one(self, query, _projection=None):
        document = next((item for item in self.documents if self._matches(item, query)), None)
        return document.copy() if document else None

    async def insert_one(self, document):
        self.documents.append(document.copy())
        return SimpleNamespace(inserted_id=document.get("id"))

    async def update_one(self, query, update, upsert=False):
        document = next((item for item in self.documents if self._matches(item, query)), None)
        if document is None:
            if upsert:
                self.documents.append(update["$setOnInsert"].copy())
                return SimpleNamespace(modified_count=1, matched_count=0)
            return SimpleNamespace(modified_count=0, matched_count=0)
        document.update(update.get("$set", {}))
        for key, value in update.get("$addToSet", {}).items():
            document.setdefault(key, [])
            if value not in document[key]:
                document[key].append(value)
        return SimpleNamespace(modified_count=1, matched_count=1)

    async def delete_one(self, query):
        document = next((item for item in self.documents if self._matches(item, query)), None)
        if not document:
            return SimpleNamespace(deleted_count=0)
        self.documents.remove(document)
        return SimpleNamespace(deleted_count=1)

    @staticmethod
    def _matches(document, query):
        for key, expected in query.items():
            if key == "$or":
                if not any(FakeCollection._matches(document, option) for option in expected):
                    return False
            elif isinstance(expected, dict):
                if "$lte" in expected and document.get(key) and document[key] > expected["$lte"]:
                    return False
                if "$exists" in expected and ((key in document) is not expected["$exists"]):
                    return False
            elif document.get(key) != expected:
                return False
        return True


def test_scheduler_persists_one_notification_per_occurrence(monkeypatch):
    reminder = server.CalendarReminderIn(**reminder_body(
        notification_minutes_before=15,
    )).model_dump()
    reminder["recurrence"] = None
    reminder.update({
        "id": "reminder-1",
        "company_id": "company-1",
        "user_id": "user-1",
        "status": "active",
        "next_occurrence_at": "2026-12-16T06:45:00+00:00",
    })
    reminders = FakeCollection([reminder])
    notifications = FakeCollection()
    monkeypatch.setattr(server, "base_db", SimpleNamespace(
        calendar_reminders=reminders,
        notifications=notifications,
    ))
    current_time = datetime(2026, 12, 16, 6, 45, tzinfo=timezone.utc)

    asyncio.run(server.dispatch_due_calendar_reminders(current_time))
    asyncio.run(server.dispatch_due_calendar_reminders(current_time))

    assert len(notifications.documents) == 1
    assert notifications.documents[0]["title"] == "REMINDER: Check monthly invoices"
    assert notifications.documents[0]["scheduled_at"] == "2026-12-16T07:00:00+00:00"
    assert reminder["notification_status"] == "delivered"
    assert reminder["next_occurrence_at"] is None


def test_calendar_reminder_create_edit_complete_and_delete(monkeypatch):
    collection = FakeCollection()
    monkeypatch.setattr(server, "base_db", SimpleNamespace(calendar_reminders=collection))
    monkeypatch.setattr(server, "require_global_owner", lambda _user: None)

    user = {"id": "owner-1", "company_id": "company-1"}
    company_token = server.active_company_id.set("company-1")
    try:
        created = asyncio.run(server.create_calendar_reminder(
            server.CalendarReminderIn(**reminder_body()),
            idempotency_key="create-once",
            user=user,
        ))
        retried = asyncio.run(server.create_calendar_reminder(
            server.CalendarReminderIn(**reminder_body()),
            idempotency_key="create-once",
            user=user,
        ))
        updated = asyncio.run(server.update_calendar_reminder(
            created["id"],
            server.CalendarReminderIn(**reminder_body(
                title="Updated invoice review",
                date="2026-12-21",
            )),
            user,
        ))
        completed = asyncio.run(server.complete_calendar_reminder(
            created["id"],
            server.CalendarReminderCompleteIn(),
            user,
        ))
        deleted = asyncio.run(server.delete_calendar_reminder(created["id"], user))
    finally:
        server.active_company_id.reset(company_token)

    assert updated["title"] == "Updated invoice review"
    assert updated["date"] == "2026-12-21"
    assert retried["id"] == created["id"]
    assert completed == {"ok": True}
    assert deleted == {"ok": True}
    assert collection.documents == []
