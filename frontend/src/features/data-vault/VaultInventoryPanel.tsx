import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Database, HardDrive, RefreshCw, Search, X } from "lucide-react";
import { vaultApi, type VaultInventoryItem, type VaultInventoryResponse } from "../../shared/api";

const PAGE_SIZE = 250;
const DATASETS = ["ALL", "SPOT", "FUTURES", "OPTIONS"] as const;
type DatasetFilter = typeof DATASETS[number];

function formatBytes(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const step = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** step).toFixed(step >= 3 ? 2 : 1)} ${units[step]}`;
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value || 0);
}

function formatTimestamp(timestamp: number | null) {
  if (timestamp == null) return "—";
  const date = new Date(timestamp / 1000);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
}

const fieldStyle = {
  minWidth: 0, height: 34, padding: "0 10px", borderRadius: 8,
  border: "1px solid #E9DCCF", background: "#FFFEFC", color: "#292524", fontSize: 12,
} as const;

export function VaultInventoryPanel({ onClose }: { onClose: () => void }) {
  const [dataset, setDataset] = useState<DatasetFilter>("ALL");
  const [assetClass, setAssetClass] = useState("ALL");
  const [exchange, setExchange] = useState("ALL");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [data, setData] = useState<VaultInventoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    vaultApi.inventory({
      dataset, asset_class: assetClass, exchange, search: debouncedSearch,
      limit: PAGE_SIZE, offset: page * PAGE_SIZE, refresh: refreshKey > 0,
    }).then((result) => {
      if (!cancelled) setData(result);
    }).catch((reason: unknown) => {
      if (!cancelled) {
        const message = reason instanceof Error ? reason.message : "Could not load vault inventory.";
        setError(/not found|404/i.test(message)
          ? "The running backend has not loaded the inventory route yet. Restart the backend, then press Refresh."
          : message);
      }
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [dataset, assetClass, exchange, debouncedSearch, page, refreshKey]);

  const range = useMemo(() => {
    if (!data || data.total_items === 0) return "0 records";
    const from = data.offset + 1;
    const to = Math.min(data.offset + data.items.length, data.total_items);
    return `${formatCount(from)}–${formatCount(to)} of ${formatCount(data.total_items)}`;
  }, [data]);

  const setFilter = (update: () => void) => {
    update();
    setPage(0);
  };

  return (
    <section aria-label="Parquet Vault inventory" style={{ flex: 1, height: "100%", minHeight: 0, display: "flex", flexDirection: "column", gap: 10 }}>
      <header className="panel" style={{ padding: "11px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
          <span style={{ width: 31, height: 31, borderRadius: 9, display: "grid", placeItems: "center", color: "#EA580C", background: "#FFF0E3", border: "1px solid #FED7AA", flexShrink: 0 }}><Database size={16} /></span>
          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: 14 }}>Parquet Vault</strong>
            <div style={{ fontSize: 11, color: "#78716C", marginTop: 2 }}>Downloaded instrument and contract coverage</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <button className="btn" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading} style={{ padding: "5px 8px", display: "inline-flex", alignItems: "center", gap: 5 }}><RefreshCw size={13} /> Refresh</button>
          <button className="btn" onClick={onClose} aria-label="Close Parquet Vault" style={{ padding: "5px 7px" }}><X size={14} /></button>
        </div>
      </header>

      <div className="panel" style={{ padding: 10, display: "grid", gap: 9 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }} aria-label="Dataset filter">
          {DATASETS.map((item) => {
            const active = dataset === item;
            return <button key={item} className="btn" onClick={() => setFilter(() => setDataset(item))} aria-pressed={active} style={{ padding: "5px 9px", borderColor: active ? "#EA580C" : undefined, background: active ? "#EA580C" : undefined, color: active ? "white" : undefined, fontSize: 11.5 }}>{item === "ALL" ? "All data" : item}</button>;
          })}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(180px, 1fr) 120px 100px", gap: 7 }}>
          <label style={{ ...fieldStyle, display: "flex", alignItems: "center", gap: 7 }}>
            <Search size={14} color="#78716C" />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search symbol, expiry, strike…" aria-label="Search vault inventory" style={{ border: 0, outline: 0, flex: 1, minWidth: 0, background: "transparent", fontSize: 12 }} />
          </label>
          <select aria-label="Filter by asset class" value={assetClass} onChange={(event) => setFilter(() => setAssetClass(event.target.value))} style={fieldStyle}>
            <option value="ALL">All assets</option><option value="INDEX">Indices</option><option value="STOCK">Stocks</option>
          </select>
          <select aria-label="Filter by exchange" value={exchange} onChange={(event) => setFilter(() => setExchange(event.target.value))} style={fieldStyle}>
            <option value="ALL">All exchanges</option><option value="NSE">NSE</option><option value="BSE">BSE</option>
          </select>
        </div>
      </div>

      <div className="panel" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        <div style={{ padding: "8px 11px", borderBottom: "1px solid #F0E5DA", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 11, color: "#78716C" }}>
          <span>{range}{loading ? " · Updating…" : ""}{data ? ` · ${formatCount(data.total_rows)} bars` : ""}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}><HardDrive size={12} /> {data ? formatBytes(data.total_bytes) : "—"} total · dates in IST</span>
        </div>
        <div style={{ overflow: "auto", flex: 1, minHeight: 0 }}>
          <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse", fontSize: 11.5, textAlign: "left" }}>
            <thead style={{ position: "sticky", top: 0, zIndex: 1, background: "#FFF7ED", color: "#7C2D12" }}>
              <tr>{["Dataset", "Instrument", "Exchange", "Timeframe", "Expiry / contract", "From (IST)", "To (IST)", "Bars"].map((label) => <th key={label} style={{ padding: "9px 8px", borderBottom: "1px solid #F0DCC8", fontWeight: 750, whiteSpace: "nowrap" }}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {(data?.items || []).map((item) => <InventoryRow key={rowKey(item)} item={item} />)}
            </tbody>
          </table>
          {!loading && !error && (!data || data.items.length === 0) && <div style={{ padding: 24, textAlign: "center", color: "#78716C", fontSize: 12 }}>No Parquet coverage matches these filters.</div>}
          {error && <div role="alert" style={{ padding: 18, color: "#B91C1C", fontSize: 12 }}>Could not load vault inventory. {error}</div>}
        </div>
        <footer style={{ padding: "7px 10px", borderTop: "1px solid #F0E5DA", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 10.5, color: "#78716C" }}>Use search and filters to inspect stored symbols, expiries and strikes.</span>
          <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
            <button className="btn" aria-label="Previous page" disabled={page === 0 || loading} onClick={() => setPage((value) => Math.max(0, value - 1))} style={{ padding: "4px 6px" }}><ChevronLeft size={14} /></button>
            <span style={{ fontSize: 10.5, color: "#57534E", minWidth: 56, textAlign: "center" }}>Page {page + 1} / {Math.max(1, Math.ceil((data?.total_items || 0) / PAGE_SIZE))}</span>
            <button className="btn" aria-label="Next page" disabled={!data || data.offset + data.items.length >= data.total_items || loading} onClick={() => setPage((value) => value + 1)} style={{ padding: "4px 6px" }}><ChevronRight size={14} /></button>
          </div>
        </footer>
      </div>
    </section>
  );
}

function rowKey(item: VaultInventoryItem) {
  return [item.dataset, item.exchange, item.symbol, item.timeframe, item.expiry, item.strike, item.option_type].join("|");
}

function InventoryRow({ item }: { item: VaultInventoryItem }) {
  const badgeColor = item.dataset === "OPTIONS" ? "#7C3AED" : item.dataset === "FUTURES" ? "#0369A1" : "#0F766E";
  const contract = item.dataset === "OPTIONS"
    ? `${item.expiry || "—"} · ${item.strike?.toLocaleString("en-IN", { maximumFractionDigits: 2 }) ?? "—"} ${item.option_type || ""}`
    : item.expiry || "—";
  return <tr>
    <td style={cellStyle}><span style={{ display: "inline-block", padding: "3px 6px", borderRadius: 5, background: `${badgeColor}12`, color: badgeColor, fontSize: 9.5, fontWeight: 800 }}>{item.dataset}</span></td>
    <td style={{ ...cellStyle, fontWeight: 750, color: "#292524", whiteSpace: "nowrap" }}>{item.symbol}<span style={{ marginLeft: 5, color: "#A8A29E", fontSize: 9.5, fontWeight: 500 }}>{item.asset_class}</span></td>
    <td style={cellStyle}>{item.exchange}</td>
    <td style={cellStyle}>{item.timeframe}</td>
    <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>{contract}</td>
    <td style={{ ...cellStyle, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{formatTimestamp(item.min_ts)}</td>
    <td style={{ ...cellStyle, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{formatTimestamp(item.max_ts)}</td>
    <td style={{ ...cellStyle, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatCount(item.rows)}</td>
  </tr>;
}

const cellStyle = { padding: "7px 8px", borderBottom: "1px solid #F3E8DC", color: "#57534E", whiteSpace: "nowrap" } as const;
