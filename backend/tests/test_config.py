from pathlib import Path
from app.core.config import Settings


def test_default_settings_resolve_under_indian_mt_data(monkeypatch):
    monkeypatch.delenv("INDIAN_MT_DATA_ROOT", raising=False)
    s = Settings()
    assert s.data_root == Path(r"D:\Manish ALL Code\indian mt\data")
    assert s.vault_dir == Path(r"D:\Manish ALL Code\indian mt\data\vault")
    assert s.underlying_vault_dir == Path(r"D:\Manish ALL Code\indian mt\data\vault\bars_underlying")
    assert s.options_vault_dir == Path(r"D:\Manish ALL Code\indian mt\data\vault\bars_options")
    assert s.seed_years == 2


def test_settings_respect_data_root_override(monkeypatch, tmp_path):
    monkeypatch.setenv("INDIAN_MT_DATA_ROOT", str(tmp_path))
    s = Settings()
    assert s.data_root == tmp_path
    assert s.vault_dir == tmp_path / "vault"
    s.ensure_data_dirs()
    assert s.underlying_vault_dir.is_dir()
    assert s.options_vault_dir.is_dir()
    assert s.masters_dir.is_dir()
    assert s.state_dir.is_dir()
