from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application & Data Vault configuration loaded from env (`INDIAN_MT_*`)."""

    model_config = SettingsConfigDict(env_prefix="INDIAN_MT_", extra="ignore")

    data_root: Path = Path(r"D:\Manish ALL Code\indian mt\data")
    seed_years: int = 2
    openalgo_dir: Path = Path(r"D:\Manish ALL Code\indian mt\openalgo")
    openalgo_url: str = "http://127.0.0.1:5000"
    openalgo_ws_url: str = "ws://127.0.0.1:8765"

    @property
    def vault_dir(self) -> Path:
        return self.data_root / "vault"

    @property
    def underlying_vault_dir(self) -> Path:
        return self.vault_dir / "bars_underlying"

    @property
    def options_vault_dir(self) -> Path:
        return self.vault_dir / "bars_options"

    @property
    def masters_dir(self) -> Path:
        return self.data_root / "masters"

    @property
    def state_dir(self) -> Path:
        return self.data_root / "state"

    def ensure_data_dirs(self) -> None:
        for d in (
            self.data_root,
            self.vault_dir,
            self.underlying_vault_dir,
            self.options_vault_dir,
            self.masters_dir,
            self.state_dir,
        ):
            d.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    s = Settings()
    s.ensure_data_dirs()
    return s
