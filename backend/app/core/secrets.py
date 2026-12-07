import json
import keyring

SERVICE_PREFIX = "indian_mt_broker"


class SecretVault:
    """OS-native encrypted credential storage (Windows Credential Locker / DPAPI via keyring)."""

    def save_credentials(self, profile_id: str, payload: dict[str, str]) -> None:
        keyring.set_password(SERVICE_PREFIX, profile_id, json.dumps(payload))

    def get_credentials(self, profile_id: str) -> dict[str, str]:
        raw = keyring.get_password(SERVICE_PREFIX, profile_id)
        if not raw:
            return {}
        try:
            data = json.loads(raw)
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def delete_credentials(self, profile_id: str) -> None:
        try:
            keyring.delete_password(SERVICE_PREFIX, profile_id)
        except Exception:
            pass
