"""Startup task switches and invoiced delivery-note clean-up.

Uses only made-up records in a new temporary database, which is dropped at the
end. Never touches the existing company databases.
"""
import asyncio
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from motor.motor_asyncio import AsyncIOMotorClient

import server
from tenancy import ScopedDatabase

SWITCHES = dict(server.STARTUP_TASK_SWITCHES)
TASK_CALLS = {
    "startup_setup": {"seed", "initialize_multi_company", "initialize_workflow_indexes", "create_startup_feed_indexes"},
    "legacy_migration": {"legacy_migration"},
    "reminders": {"fleet_loop", "calendar_loop"},
    "delivery_note_cleanup": {"cleanup_loop"},
    "scheduled_backups": {"backup_loop"},
}


def clear_env(monkeypatch, recovery=False):
    monkeypatch.setenv("ERP_RUNTIME_ENV", "local" if recovery else "production")
    monkeypatch.setenv("ERP_LOCAL_RECOVERY_MODE", "true" if recovery else "false")
    for name in SWITCHES.values():
        monkeypatch.delenv(name, raising=False)


def test_all_tasks_off_when_switches_missing(monkeypatch):
    clear_env(monkeypatch)
    assert server.startup_task_states() == {task: False for task in SWITCHES}


@pytest.mark.parametrize("value", ["", "1", "yes", "on", "ture", "enabled", "false"])
def test_misspelled_or_other_values_stay_off(monkeypatch, value):
    clear_env(monkeypatch)
    for name in SWITCHES.values():
        monkeypatch.setenv(name, value)
    assert not any(server.startup_task_states().values())


@pytest.mark.parametrize("task", list(SWITCHES))
def test_each_switch_turns_on_only_its_own_task(monkeypatch, task):
    clear_env(monkeypatch)
    monkeypatch.setenv(SWITCHES[task], "true")
    states = server.startup_task_states()
    assert states[task] is True
    assert [t for t, on in states.items() if on] == [task]


def test_recovery_mode_keeps_every_task_off(monkeypatch):
    clear_env(monkeypatch, recovery=True)
    for name in SWITCHES.values():
        monkeypatch.setenv(name, "true")
    assert not any(server.startup_task_states().values())


def run_startup_recording(monkeypatch):
    calls = []

    def recorder(name):
        async def fake(*args, **kwargs):
            calls.append(name)
        return fake

    monkeypatch.setattr(server, "seed", recorder("seed"))
    monkeypatch.setattr(server, "initialize_multi_company", recorder("initialize_multi_company"))
    monkeypatch.setattr(server, "initialize_workflow_indexes", recorder("initialize_workflow_indexes"))
    monkeypatch.setattr(server, "create_startup_feed_indexes", recorder("create_startup_feed_indexes"))
    monkeypatch.setattr(server, "run_legacy_migration_in_background", recorder("legacy_migration"))
    monkeypatch.setattr(server, "scheduled_fleet_notification_loop", recorder("fleet_loop"))
    monkeypatch.setattr(server, "scheduled_calendar_reminder_loop", recorder("calendar_loop"))
    monkeypatch.setattr(server, "scheduled_invoiced_delivery_note_cleanup_loop", recorder("cleanup_loop"))
    monkeypatch.setattr(server, "scheduled_backup_loop", recorder("backup_loop"))
    monkeypatch.setattr(server, "backup_runtime_status", lambda: {"configured": True, "tools_available": True})
    monkeypatch.setattr(server, "backup_database_names", lambda: [])
    monkeypatch.setattr(server, "backup_configuration", lambda: {})

    async def go():
        await server.on_startup()
        await asyncio.sleep(0.05)

    asyncio.run(go())
    return set(calls)


def test_startup_runs_nothing_with_all_switches_off(monkeypatch):
    clear_env(monkeypatch)
    assert run_startup_recording(monkeypatch) == set()


def test_startup_runs_nothing_in_recovery_mode(monkeypatch):
    clear_env(monkeypatch, recovery=True)
    for name in SWITCHES.values():
        monkeypatch.setenv(name, "true")
    assert run_startup_recording(monkeypatch) == set()


@pytest.mark.parametrize("task", list(SWITCHES))
def test_startup_runs_only_the_enabled_task(monkeypatch, task):
    clear_env(monkeypatch)
    monkeypatch.setenv(SWITCHES[task], "true")
    assert run_startup_recording(monkeypatch) == TASK_CALLS[task]


def test_proposed_live_settings_run_backups_only(monkeypatch):
    clear_env(monkeypatch)
    monkeypatch.setenv("ERP_ENABLE_SCHEDULED_BACKUPS", "true")
    for name in ("ERP_ENABLE_REMINDERS", "ERP_ENABLE_STARTUP_SETUP",
                 "ERP_ENABLE_LEGACY_MIGRATION", "ERP_ENABLE_DELIVERY_NOTE_CLEANUP"):
        monkeypatch.setenv(name, "false")
    assert run_startup_recording(monkeypatch) == {"backup_loop"}


# ---------------- Delivery-note clean-up (temporary database) ----------------

NOW = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
COMPANIES = [c["id"] for c in server.COMPANY_PROFILES]


def iso(dt):
    return dt.isoformat()


def made_up_orders(company):
    old = NOW - timedelta(days=7, minutes=1)
    recent = NOW - timedelta(days=6, hours=23, minutes=59)
    rows = {
        "old_invoiced": {"invoice_id": f"inv-{company}-1", "invoiced_at": iso(old)},
        "recent_invoiced": {"invoice_id": f"inv-{company}-2", "invoiced_at": iso(recent)},
        "old_no_invoice": {"invoiced_at": iso(old), "updated_at": iso(old)},
        "old_blank_invoice": {"invoice_id": "", "invoiced_at": iso(old)},
        "fallback_archived_old": {"invoice_id": f"inv-{company}-3", "archived_at": iso(old)},
        "fallback_updated_recent": {"invoice_id": f"inv-{company}-4", "updated_at": iso(recent)},
        "no_dates": {"invoice_id": f"inv-{company}-5"},
        "bad_date": {"invoice_id": f"inv-{company}-6", "invoiced_at": "not-a-date"},
    }
    return [{"id": f"{company}-{key}", "company_id": company, "reference": f"TEST-{key}", **extra}
            for key, extra in rows.items()]


EXPECTED_DELETED = {"old_invoiced", "fallback_archived_old"}


def snapshot(raw_db, names):
    async def take():
        out = {}
        for name in names:
            out[name] = sorted(
                await raw_db[name].find({}, {"_id": 0}).to_list(None),
                key=lambda d: str(d.get("id")),
            )
        return out
    return take()


def test_delivery_note_cleanup_on_made_up_records(monkeypatch):
    temp_name = f"support_tmp_cleanup_test_{uuid.uuid4().hex[:10]}"
    assert temp_name not in {os.environ.get("DB_NAME")}

    async def go():
        client = AsyncIOMotorClient(os.environ["MONGO_URL"])
        raw = client[temp_name]
        try:
            monkeypatch.setattr(server, "db", ScopedDatabase(client, raw))
            events = []

            async def record_event(trigger, record):
                events.append((trigger, record.get("id")))
            monkeypatch.setattr(server, "emit_workflow_event", record_event)

            for company in COMPANIES:
                await raw.orders.insert_many(made_up_orders(company))
                await raw.invoices.insert_many([
                    {"id": f"inv-{company}-{n}", "company_id": company, "total": 100 + n} for n in range(1, 7)
                ])
                await raw.payments.insert_one({"id": f"pay-{company}", "company_id": company,
                                               "invoice_id": f"inv-{company}-1", "amount": 101})
                await raw.journal_entries.insert_one({"id": f"je-{company}", "company_id": company,
                                                      "debit": 101, "credit": 101})
            protected = ["invoices", "payments", "journal_entries"]
            before = await snapshot(raw, protected)

            for company in COMPANIES:
                token = server.active_company_id.set(company)
                try:
                    deleted = await server.purge_expired_invoiced_delivery_notes(now=NOW)
                finally:
                    server.active_company_id.reset(token)
                assert deleted == len(EXPECTED_DELETED), company

            after = await snapshot(raw, protected)
            assert after == before, "invoices, payments or accounting records changed"

            remaining = {d["id"] for d in await raw.orders.find({}, {"id": 1}).to_list(None)}
            for company in COMPANIES:
                for order in made_up_orders(company):
                    key = order["id"][len(company) + 1:]
                    assert (order["id"] in remaining) == (key not in EXPECTED_DELETED), order["id"]

            audits = await raw.audit_log.find({}, {"_id": 0}).to_list(None)
            assert len(audits) == len(EXPECTED_DELETED) * len(COMPANIES)
            assert all(a["action"] == "automatically_deleted_after_invoice_retention" and a["before"] for a in audits)
            assert len(events) == len(EXPECTED_DELETED) * len(COMPANIES)
        finally:
            await client.drop_database(temp_name)
            client.close()

    asyncio.run(go())
