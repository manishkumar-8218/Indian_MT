import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../shared/api";

type Dataset = "spot" | "futures" | "options";
type CatalogRow = {
  symbol: string; underlying_symbol: string; exchange: string; segment: string; asset_class: string;
  instrument_type: string; instrument_key: string; underlying_key: string; expiry: string | null;
  strike_price?: number | null; lot_size?: number | null; contract_count?: number; expiries?: string[];
};
type CatalogResult = { total: number; items: CatalogRow[]; as_of: string };
type DownloadJob = { id: string; source: string; status: string; completed_chunks: number; total_chunks: number; rows_written: number; spec: { mode?: string; underlyings?: string[] }; checkpoint?: { phase?: string; last?: string; queued?: number }; error_text?: string };
const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export function UniversalDownloadCenter({ onStarted }: { onStarted: (message: string) => void }) {
  const [dataset, setDataset] = useState<Dataset>("spot");
  const [exchange, setExchange] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [catalog, setCatalog] = useState<CatalogResult | null>(null);
  const [selected, setSelected] = useState<Record<string, CatalogRow>>({});
  const [fromDate, setFromDate] = useState("2000-01-01");
  const [toDate, setToDate] = useState(localToday());
  const [expiryType, setExpiryType] = useState("ALL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [allListed, setAllListed] = useState(false);
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const pageSize = 50;
  const rows = catalog?.items ?? [];
  const selectedRows = useMemo(() => Object.values(selected), [selected]);
  const requestId = (row: CatalogRow) => `${row.underlying_symbol.toUpperCase()}|${row.exchange}|${row.underlying_key}`;
  const targetCount = allListed ? (catalog?.total ?? 0) : selectedRows.length;
  const monthsFromMinuteStart = (() => {
    const since = new Date(`${fromDate}T00:00:00`);
    const now = new Date();
    const startYear = Math.max(2022, since.getFullYear());
    return Math.max(0, (now.getFullYear() - startYear) * 12 + now.getMonth() - (startYear === since.getFullYear() ? since.getMonth() : 0) + 1);
  })();
  const spotCallsEstimate = targetCount * (monthsFromMinuteStart + 3);
  const currentContractCount = selectedRows.reduce((n, row) => n + (row.contract_count ?? 0), 0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setError("");
      apiFetch<CatalogResult>(`/downloads/catalog/upstox?dataset=${dataset}&exchange=${exchange}&search=${encodeURIComponent(search)}&offset=${page * pageSize}&limit=${pageSize}`)
        .then(setCatalog).catch((e) => setError(String(e)));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [dataset, exchange, search, page]);

  useEffect(() => {
    const refreshJobs = () => apiFetch<{ jobs: DownloadJob[] }>("/downloads").then((r) => setJobs(r.jobs.filter((j) => j.source === "upstox_v3").slice(0, 6))).catch(() => {});
    refreshJobs();
    const timer = window.setInterval(refreshJobs, 5000);
    return () => window.clearInterval(timer);
  }, []);

  function toggleRow(row: CatalogRow) {
    const id = requestId(row);
    setAllListed(false);
    setSelected((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id]; else next[id] = row;
      return next;
    });
  }

  function togglePage() {
    const allSelected = rows.length > 0 && rows.every((row) => selected[requestId(row)]);
    if (allSelected) {
      setSelected((prev) => {
        const next = { ...prev };
        rows.forEach((row) => delete next[requestId(row)]);
        return next;
      });
      setAllListed(false);
    } else {
      setSelected((prev) => ({ ...prev, ...Object.fromEntries(rows.map((row) => [requestId(row), row])) }));
    }
  }

  async function start(dailyUpdate: boolean, all = false) {
    setBusy(true); setError("");
    try {
      let result: { job_id: string };
      if (dataset === "spot") {
        result = await apiFetch<{ job_id: string }>("/downloads/spot/upstox", { method: "POST", body: JSON.stringify({
          exchange, search, instrument_keys: all ? [] : selectedRows.map((row) => row.instrument_key), from_date: fromDate, to_date: toDate, daily_update: dailyUpdate,
        }) });
      } else if (dataset === "options") {
        const roots = Object.fromEntries(selectedRows.map((row) => [row.exchange === "BSE" ? `${row.underlying_symbol.toUpperCase()}.BSE` : row.underlying_symbol.toUpperCase(), {
          instrument_key: row.underlying_key, exchange: row.exchange, asset_class: row.underlying_key.includes("_INDEX|") ? "INDEX" : "EQ",
        }]));
        result = await apiFetch<{ job_id: string }>("/downloads/options/upstox", { method: "POST", body: JSON.stringify({
          underlyings: Object.keys(roots), roots: all ? undefined : roots, all_listed: all, exchange, search, from_date: fromDate, to_date: toDate, expiry_type: expiryType, daily_update: dailyUpdate,
        }) });
      } else {
        const roots = Object.fromEntries(selectedRows.map((row) => [row.exchange === "BSE" ? `${row.underlying_symbol.toUpperCase()}.BSE` : row.underlying_symbol.toUpperCase(), {
          instrument_key: row.underlying_key, exchange: row.exchange, asset_class: row.underlying_key.includes("_INDEX|") ? "INDEX" : "EQ",
        }]));
        result = await apiFetch<{ job_id: string }>("/downloads/futures/upstox", { method: "POST", body: JSON.stringify({
          roots: all ? {} : roots, all_listed: all, exchange, search, from_date: fromDate, to_date: toDate, daily_update: dailyUpdate,
        }) });
      }
      onStarted(`${dailyUpdate ? "Daily update" : "Historical download"} queued · job ${result.job_id}`);
      setSelected({}); setAllListed(false);
      apiFetch<{ jobs: DownloadJob[] }>("/downloads").then((r) => setJobs(r.jobs.filter((j) => j.source === "upstox_v3").slice(0, 6))).catch(() => {});
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  const canStart = allListed || selectedRows.length > 0;
  const fullCount = dataset === "spot" ? (exchange === "ALL" ? "all matching NSE + BSE instruments" : `all matching ${exchange} instruments`) : `all matching ${exchange === "ALL" ? "NSE + BSE" : exchange} F&O underlyings`;
  function setDateRange(years: number | "max") {
    const end = new Date(`${localToday()}T12:00:00`);
    const start = new Date(end);
    if (years === "max") start.setFullYear(2000, 0, 1); else start.setFullYear(start.getFullYear() - years);
    setFromDate(start.toISOString().slice(0, 10));
    setToDate(localToday());
  }

  return <section className="panel" style={{ padding: 14 }}>
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
      <div><h3 style={{ margin: "0 0 5px", fontSize: 15 }}>Historical Data Downloader</h3>
        <div style={{ fontSize: 11, color: "var(--text-secondary)", maxWidth: 900 }}>Choose Spot, Futures or Options → set the date range → search and select instruments → Download. Example: Options + search NIFTY + Last 1 year + Weekly only.</div></div>
      <span className="mono" style={{ fontSize: 11, color: "var(--accent-amber)" }}>Daily bars · 1 minute bars · expiry-aware F&O</span>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8, marginTop: 12 }}>
      <label><div style={{ fontSize: 11, color: "var(--text-secondary)" }}>What to download</div><select className="select" style={{ width: "100%" }} value={dataset} onChange={(e) => { setDataset(e.target.value as Dataset); setPage(0); setSelected({}); setAllListed(false); }}>
        <option value="spot">Spot · listed stocks and indices</option><option value="futures">Futures · listed F&amp;O underlyings</option><option value="options">Options · all strikes and expiries</option>
      </select></label>
      <label><div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Exchange</div><select className="select" style={{ width: "100%" }} value={exchange} onChange={(e) => { setExchange(e.target.value); setPage(0); setSelected({}); setAllListed(false); }}>
        <option value="ALL">NSE + BSE</option><option value="NSE">NSE</option><option value="BSE">BSE</option>
      </select></label>
      <label><div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{dataset === "spot" ? "Data from" : "Expiry date from"}</div><input className="input" type="date" value={fromDate} max={toDate} onChange={(e) => setFromDate(e.target.value)} style={{ width: "100%" }} /></label>
      <label><div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{dataset === "spot" ? "Data to" : "Expiry date to"}</div><input className="input" type="date" value={toDate} min={fromDate} onChange={(e) => setToDate(e.target.value)} style={{ width: "100%" }} /></label>
      {dataset === "options" && <label><div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Expiry schedule</div><select className="select" style={{ width: "100%" }} value={expiryType} onChange={(e) => setExpiryType(e.target.value)}>
        <option value="ALL">Weekly + monthly</option><option value="WEEKLY">Weekly only</option><option value="MONTHLY">Monthly only</option>
      </select></label>}
      <label><div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Find an instrument</div><input className="input" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Symbol or company name" style={{ width: "100%" }} /></label>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
      <span style={{ fontSize: 10, color: "var(--text-secondary)" }}>{dataset === "spot" ? "Quick data range:" : "Quick expiry range:"}</span>
      <button className="btn" onClick={() => setDateRange(1)}>Last 1 year</button><button className="btn" onClick={() => setDateRange(3)}>Last 3 years</button><button className="btn" onClick={() => setDateRange("max")}>Maximum available</button>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", margin: "10px 0" }}>
      <button className="btn" onClick={togglePage} disabled={!rows.length}>{rows.length && rows.every((row) => selected[requestId(row)]) ? "Clear page" : "Select this page"}</button>
      <button className={`btn ${allListed ? "btn-primary" : ""}`} onClick={() => { setAllListed((v) => !v); setSelected({}); }}>All matching {fullCount}</button>
      <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>{catalog ? `${catalog.total.toLocaleString("en-IN")} entries · ${selectedRows.length} selected · page ${page + 1}` : "Loading catalog…"}</span>
      <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}><button className="btn" disabled={page === 0} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><button className="btn" disabled={!catalog || (page + 1) * pageSize >= catalog.total} onClick={() => setPage((v) => v + 1)}>Next</button></div>
    </div>
    <div style={{ maxHeight: 240, overflow: "auto", border: "1px solid var(--border-hairline)", borderRadius: 4 }}>
      {rows.map((row) => { const id = requestId(row); return <label key={id} style={{ display: "grid", gridTemplateColumns: "24px minmax(120px, 1fr) 56px minmax(160px, 1fr)", gap: 8, alignItems: "center", padding: "7px 10px", borderBottom: "1px solid var(--border-hairline)", fontSize: 11 }}>
        <input type="checkbox" checked={!!selected[id]} onChange={() => toggleRow(row)} />
        <span><strong>{row.underlying_symbol}</strong><span style={{ color: "var(--text-secondary)" }}> · {row.exchange}</span></span>
        <span>{row.asset_class}</span>
        <span style={{ color: "var(--text-secondary)" }}>{dataset === "spot" ? (row.segment.endsWith("INDEX") ? "Index spot" : "Listed equity spot") : `${row.contract_count ?? 0} current contracts · Exp ${row.expiries?.slice(0, 3).join(", ") || "—"}${(row.expiries?.length ?? 0) > 3 ? ` +${(row.expiries?.length ?? 0) - 3} more` : ""}`}</span>
      </label>; })}
      {!rows.length && <div style={{ padding: 14, color: "var(--text-secondary)", fontSize: 12 }}>{error || "No matching instruments."}</div>}
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
      <button className="btn btn-primary" disabled={!canStart || busy} onClick={() => start(false, allListed)}>{busy ? "Starting…" : `Download ${allListed ? "all matching" : selectedRows.length ? `${selectedRows.length} selected` : "selected data"}`}</button>
      <button className="btn" disabled={!canStart || busy} onClick={() => start(true, allListed)}>Daily update · check new data</button>
      <span style={{ fontSize: 10, color: "var(--text-secondary)" }}>Minute history: Upstox availability · daily history: earliest date supported by the instrument API. F&amp;O metadata and expiry dates come from Upstox.</span>
    </div>
    {canStart && <div style={{ padding: "8px 10px", marginTop: 8, borderRadius: 4, background: "var(--bg-canvas)", fontSize: 10, color: "var(--text-secondary)" }}>
      {dataset === "spot" ? `Rough spot estimate: about ${spotCallsEstimate.toLocaleString("en-IN")} historical requests (minute chunks + daily chunks), roughly ${Math.ceil(spotCallsEstimate / 4000)} hours at the published 2,000 requests / 30 minutes cap.` :
        `F&O expands into contract-level downloads. ${dataset === "options" ? "Historical option strikes and expiries can be much larger than the current catalog count." : `Current catalog has ${currentContractCount.toLocaleString("en-IN")} contracts for the selected underlyings; expired contracts add more.`} Jobs can be paused and resumed.`}
    </div>}
    {error && <div style={{ color: "#B91C1C", fontSize: 11, marginTop: 8 }}>{error}</div>}
    <details open={jobs.some((job) => ["PENDING", "RUNNING", "PAUSED", "FAILED", "DONE_WITH_ERRORS"].includes(job.status))} style={{ marginTop: 10, borderTop: "1px solid var(--border-hairline)", paddingTop: 8 }}>
      <summary style={{ cursor: "pointer", fontSize: 11, fontWeight: 700 }}>Download queue · {jobs.length} recent Upstox jobs</summary>
      <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
        {jobs.map((job) => <div key={job.id} style={{ display: "grid", gridTemplateColumns: "minmax(150px,1fr) auto auto", gap: 8, alignItems: "center", padding: 8, borderRadius: 4, background: "var(--bg-canvas)", fontSize: 10 }}>
          <div><strong>{job.spec.mode === "UPSTOX_OPTION_HISTORY" ? `Options · ${(job.spec.underlyings || []).slice(0, 3).join(", ")}` : job.spec.mode === "UPSTOX_BULK_FUTURES" ? "Futures · contract history" : job.spec.mode === "UPSTOX_BULK_SPOT" ? "Spot · NSE/BSE instruments" : "Historical contract import"}</strong>
            <div style={{ color: "var(--text-secondary)" }}>{job.status} · {job.completed_chunks.toLocaleString("en-IN")}/{job.total_chunks.toLocaleString("en-IN")} steps · {job.rows_written.toLocaleString("en-IN")} bars{job.checkpoint?.last ? ` · ${job.checkpoint.last}` : ""}</div>
            {job.error_text && <div style={{ color: "#B91C1C" }}>{job.error_text}</div>}</div>
          <span className="mono">{job.id}</span>
          {job.status === "RUNNING" ? <button className="btn" onClick={() => apiFetch(`/downloads/${job.id}/pause`, { method: "POST" }).then(() => apiFetch<{ jobs: DownloadJob[] }>("/downloads").then((r) => setJobs(r.jobs.filter((j) => j.source === "upstox_v3").slice(0, 6))))}>Pause</button> : ["PAUSED", "FAILED", "DONE_WITH_ERRORS"].includes(job.status) ? <button className="btn" onClick={() => apiFetch(`/downloads/${job.id}/resume`, { method: "POST" }).then(() => apiFetch<{ jobs: DownloadJob[] }>("/downloads").then((r) => setJobs(r.jobs.filter((j) => j.source === "upstox_v3").slice(0, 6)))).catch((e) => setError(String(e)))}>Resume</button> : <span />}
        </div>)}
        {!jobs.length && <span style={{ color: "var(--text-secondary)", fontSize: 10 }}>No Upstox download jobs yet.</span>}
      </div>
    </details>
  </section>;
}
