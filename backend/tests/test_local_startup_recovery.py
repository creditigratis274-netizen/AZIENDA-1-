import asyncio

import server


def test_local_recovery_mode_requires_local_runtime_and_explicit_opt_in(monkeypatch):
    monkeypatch.delenv("ERP_RUNTIME_ENV", raising=False)
    monkeypatch.delenv("ERP_LOCAL_RECOVERY_MODE", raising=False)
    assert not server.local_recovery_mode_enabled()

    monkeypatch.setenv("ERP_RUNTIME_ENV", "preview")
    monkeypatch.setenv("ERP_LOCAL_RECOVERY_MODE", "true")
    assert not server.local_recovery_mode_enabled()

    monkeypatch.setenv("ERP_RUNTIME_ENV", "local")
    monkeypatch.setenv("ERP_LOCAL_RECOVERY_MODE", "false")
    assert not server.local_recovery_mode_enabled()

    monkeypatch.setenv("ERP_LOCAL_RECOVERY_MODE", "true")
    assert server.local_recovery_mode_enabled()


def test_local_recovery_startup_skips_initialization_migrations_and_jobs(monkeypatch):
    monkeypatch.setenv("ERP_RUNTIME_ENV", "local")
    monkeypatch.setenv("ERP_LOCAL_RECOVERY_MODE", "true")

    def forbidden(*args, **kwargs):
        raise AssertionError("Database-writing startup work must not run in local recovery mode")

    for name in (
        "seed",
        "initialize_multi_company",
        "initialize_workflow_indexes",
        "create_startup_feed_indexes",
        "run_legacy_migration_in_background",
        "scheduled_fleet_notification_loop",
        "scheduled_calendar_reminder_loop",
        "scheduled_invoiced_delivery_note_cleanup_loop",
        "scheduled_backup_loop",
        "backup_runtime_status",
    ):
        monkeypatch.setattr(server, name, forbidden)

    asyncio.run(server.on_startup())
    health = asyncio.run(server.api_health())

    assert health == {"status": "ok", "local_recovery_mode": True}
