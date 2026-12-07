"""CLI seeder for Indian MT 2-Year Parquet Data Vault."""

import argparse
from datetime import date, timedelta
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import get_settings
from app.adapters.storage.parquet_vault import ParquetVault
from app.adapters.storage.duckdb_query import VaultQueryService
from app.adapters.datasets.hf_equities import seed_hf_equities
from app.adapters.datasets.hf_options import seed_hf_options


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed Indian MT Parquet Data Vault from Hugging Face")
    parser.add_argument("--years", type=int, default=2, help="Number of years of 1-min data (default: 2)")
    parser.add_argument("--only", choices=["all", "equities", "options"], default="all")
    args = parser.parse_args()

    settings = get_settings()
    vault = ParquetVault(settings.vault_dir)
    ckpt_path = settings.state_dir / "seed_checkpoints.json"
    cutoff = date.today() - timedelta(days=365 * args.years)
    print(f"Vault Root: {settings.vault_dir}", flush=True)
    print(f"Cutoff Date: {cutoff.isoformat()} ({args.years} years)", flush=True)

    t0 = time.perf_counter()
    if args.only in ("all", "options"):
        print("\n--- Seeding Index Options (Pavan2pk + thetrademarkk) ---", flush=True)
        opt_stats = seed_hf_options(vault, ckpt_path, cutoff)
        print(f"Options done: {opt_stats}", flush=True)

    if args.only in ("all", "equities"):
        print("\n--- Seeding NSE Equities & Indices (xxparthparekhxx) ---", flush=True)
        eq_stats = seed_hf_equities(vault, settings.masters_dir, cutoff, ckpt_path)
        print(f"Equities done: {eq_stats}", flush=True)

    q = VaultQueryService(settings.vault_dir)
    summary = q.get_coverage_summary()
    gb = summary["total_bytes"] / (1024**3)
    print(f"\n=== VAULT SUMMARY ({time.perf_counter() - t0:.1f}s) | Disk: {gb:.2f} GB ===")
    for item in summary["underlying"]:
        print("  UNDERLYING:", item)
    for item in summary["options"]:
        print("  OPTIONS:   ", item)


if __name__ == "__main__":
    main()
