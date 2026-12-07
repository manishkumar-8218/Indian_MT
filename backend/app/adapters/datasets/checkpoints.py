import json
import os
from pathlib import Path
from typing import Any


class SeedCheckpoints:
    """Resumable JSON checkpoint store for dataset seeding jobs."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._data: dict[str, Any] = self._load()

    def _load(self) -> dict[str, Any]:
        if not self.path.exists():
            return {"completed": {}}
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except Exception:
            return {"completed": {}}

    def is_done(self, key: str) -> bool:
        return key in self._data.get("completed", {})

    def mark_done(self, key: str, meta: dict[str, Any] | None = None) -> None:
        self._data.setdefault("completed", {})[key] = meta or {"status": "done"}
        tmp = self.path.with_suffix(".tmp.json")
        tmp.write_text(json.dumps(self._data, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)
