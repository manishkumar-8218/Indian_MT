from app.adapters.storage.sqlite_state import SQLiteStateStore


def test_sqlite_state_broker_toggles_and_download_checkpoints(tmp_path):
    store = SQLiteStateStore(tmp_path / "indian_mt.db")

    store.upsert_broker_profile("upstox_main", "upstox_v3", "Upstox Plus")
    store.upsert_broker_profile("dhan_main", "dhan_v2", "DhanHQ v2")

    # 1-click toggle active data broker cleanly switches active flag
    store.set_active_broker("upstox_main", role="data", active=True)
    profiles = {p["id"]: p for p in store.list_broker_profiles()}
    assert profiles["upstox_main"]["is_active_data"] is True
    assert profiles["dhan_main"]["is_active_data"] is False

    store.set_active_broker("dhan_main", role="data", active=True)
    profiles = {p["id"]: p for p in store.list_broker_profiles()}
    assert profiles["dhan_main"]["is_active_data"] is True
    assert profiles["upstox_main"]["is_active_data"] is False

    # Download job persistence & checkpoint resume
    job_id = store.create_download_job(
        source="dhan_v2",
        spec={"underlying": "NIFTY", "from": "2025-01-01", "to": "2025-03-01"},
        total_chunks=4,
    )
    store.update_download_progress(job_id, status="PAUSED", completed_chunks=2, rows_written=12500, checkpoint={"next_idx": 2})
    job = store.get_download_job(job_id)
    assert job is not None
    assert job["status"] == "PAUSED"
    assert job["completed_chunks"] == 2
    assert job["rows_written"] == 12500
    assert job["checkpoint"]["next_idx"] == 2
