import { useEffect, useState } from "react";
import { apiFetch, type BrokerProfile } from "../../shared/api";
import { formatBytesGB } from "../../shared/format";
import { UniversalDownloadCenter } from "./UniversalDownloadCenter";

interface DownloadJob {
  id: string;
  source: string;
  status: string;
  completed_chunks: number;
  total_chunks: number;
  rows_written: number;
  spec: { mode?: string; symbol?: string; asset_class?: string; interval?: string; from_date?: string; to_date?: string; underlyings?: string[] };
  checkpoint?: { phase?: string; queued?: number; discovered?: Record<string, { weekly?: number; monthly?: number; contracts?: number }> };
  error_text?: string | null;
}

interface CoverageData {
  underlying: Array<{ segment: string; timeframe: string; symbols: number; rows: number }>;
  options: Array<{ underlying: string; timeframe: string; expiries: number; rows: number }>;
  futures: Array<{ underlying: string; timeframe: string; expiries: number; rows: number }>;
  total_bytes: number;
}

export function DataVaultFeature() {
  const [brokers, setBrokers] = useState<BrokerProfile[]>([]);
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [coverage, setCoverage] = useState<CoverageData | null>(null);
  const [credModal, setCredModal] = useState<BrokerProfile | null>(null);
  const [credFields, setCredFields] = useState<Record<string, string>>({});
  const [dlForm, setDlForm] = useState({
    asset_class: "OPT",
    symbol: "NIFTY",
    exchange: "NFO",
    interval: "1m",
    from_date: "2025-01-01",
    to_date: "2025-03-01",
    instrument_key: "13",
    rolling_strike: "ATM",
    option_type: "CE",
  });
  const [statusMsg, setStatusMsg] = useState("");

  async function refresh() {
    const [b, d, c] = await Promise.all([
      apiFetch<{ brokers: BrokerProfile[] }>("/brokers"),
      apiFetch<{ jobs: DownloadJob[] }>("/downloads"),
      apiFetch<CoverageData>("/downloads/vault/coverage"),
    ]);
    setBrokers(b.brokers);
    setJobs(d.jobs);
    setCoverage(c);
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  useEffect(() => {
    if (!jobs.some((job) => job.status === "RUNNING" || job.status === "PENDING")) return;
    const timer = window.setInterval(() => refresh().catch(() => {}), 5000);
    return () => window.clearInterval(timer);
  }, [jobs]);

  async function toggleBroker(id: string, role: "data" | "exec") {
    await apiFetch(`/brokers/${id}/toggle`, {
      method: "POST",
      body: JSON.stringify({ role, active: true }),
    });
    setStatusMsg(`Switched active ${role} source to ${id}.`);
    await refresh();
  }

  async function saveCreds() {
    if (!credModal) return;
    await apiFetch(`/brokers/${credModal.id}/credentials`, {
      method: "POST",
      body: JSON.stringify({ credentials: credFields }),
    });
    setCredModal(null);
    setCredFields({});
    setStatusMsg("Credentials encrypted in Windows Credential Locker.");
    await refresh();
  }

  async function startDownload() {
    try {
      const res = await apiFetch<{ job_id: string }>("/downloads/broker", {
        method: "POST",
        body: JSON.stringify(dlForm),
      });
      setStatusMsg(`Started download job ${res.job_id}.`);
      await refresh();
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  async function resetHistoricalVault() {
    const confirmed = window.confirm("Delete all local historical candle data (spot, futures and options)? Broker credentials, strategies and order records will stay.");
    if (!confirmed) return;
    try {
      const result = await apiFetch<{ deleted_files: number; deleted_bytes: number }>("/downloads/vault/reset", { method: "POST" });
      setStatusMsg(`Deleted ${result.deleted_files.toLocaleString("en-IN")} historical files (${formatBytesGB(result.deleted_bytes)}).`);
      await refresh();
    } catch (e) {
      setStatusMsg(String(e));
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="panel" style={{ padding: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15 }}>Broker Data & Execution Switches</h3>
            <span style={{ color: "var(--text-secondary)", fontSize: 12 }}>
              Switch active API provider in one click. Credentials stay encrypted locally via Windows DPAPI.
            </span>
          </div>
          {coverage && (
            <div className="mono" style={{ fontSize: 12, color: "var(--accent-amber)" }}>
              Vault size: {formatBytesGB(coverage.total_bytes)}
            </div>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>
          {brokers.map((b) => (
            <div
              key={b.id}
              style={{
                border: `1px solid ${b.is_active_data ? "var(--accent-amber)" : "var(--border-hairline)"}`,
                background: "var(--bg-canvas)",
                padding: 12,
                borderRadius: 3,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>{b.label}</strong>
                <span
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: b.auth_status === "CONNECTED" ? "var(--tick-up)" : "var(--text-secondary)",
                  }}
                >
                  {b.auth_status}
                </span>
              </div>
              <div style={{ marginTop: 8, fontSize: 11, color: "var(--text-secondary)" }}>
                {b.capabilities?.supports_rolling_options ? "Rolling Options (IV+OI) · " : ""}
                {b.capabilities?.supports_expired_options ? "Expired F&O · " : ""}
                Orders {b.capabilities?.supports_orders ? "Ready" : "Off"}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
                <button
                  className={`btn ${b.is_active_data ? "btn-primary" : ""}`}
                  onClick={() => toggleBroker(b.id, "data")}
                >
                  {b.is_active_data ? "Data: ON" : "Use for Data"}
                </button>
                <button
                  className={`btn ${b.is_active_exec ? "btn-primary" : ""}`}
                  onClick={() => toggleBroker(b.id, "exec")}
                >
                  {b.is_active_exec ? "Exec: ON" : "Use for Exec"}
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    setCredModal(b);
                    setCredFields({});
                  }}
                >
                  Keys
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button className="btn" onClick={resetHistoricalVault} style={{ color: "#B91C1C", borderColor: "#FCA5A5" }}>Delete local historical data</button>
      </div>
      <UniversalDownloadCenter onStarted={(message) => { setStatusMsg(message); refresh().catch(() => {}); }} />
      {statusMsg && <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{statusMsg}</div>}
      {coverage && <div className="panel" style={{ padding: 12, display: "flex", gap: 18, flexWrap: "wrap", fontSize: 11 }}>
        <span><strong>Spot</strong> · {coverage.underlying.reduce((n, x) => n + x.symbols, 0).toLocaleString("en-IN")} symbol/timeframe groups</span>
        <span><strong>Futures</strong> · {coverage.futures?.reduce((n, x) => n + x.expiries, 0).toLocaleString("en-IN") ?? 0} expiry groups · {coverage.futures?.reduce((n, x) => n + x.rows, 0).toLocaleString("en-IN") ?? 0} bars</span>
        <span><strong>Options</strong> · {coverage.options.reduce((n, x) => n + x.expiries, 0).toLocaleString("en-IN")} expiry groups · {coverage.options.reduce((n, x) => n + x.rows, 0).toLocaleString("en-IN")} bars</span>
      </div>}

      <details className="panel" style={{ padding: 14 }}>
        <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Advanced · one instrument by key</summary>
        <div style={{ paddingTop: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Asset</div>
            <select
              className="select"
              style={{ width: "100%" }}
              value={dlForm.asset_class}
              onChange={(e) => setDlForm({ ...dlForm, asset_class: e.target.value })}
            >
              <option value="EQ">Equity</option>
              <option value="INDEX">Index</option>
              <option value="FUT">Futures</option>
              <option value="OPT">Options</option>
            </select>
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Symbol</div>
            <input
              className="input"
              style={{ width: "100%" }}
              value={dlForm.symbol}
              onChange={(e) => setDlForm({ ...dlForm, symbol: e.target.value.toUpperCase() })}
            />
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Key / SecurityId</div>
            <input
              className="input"
              style={{ width: "100%" }}
              value={dlForm.instrument_key}
              onChange={(e) => setDlForm({ ...dlForm, instrument_key: e.target.value })}
            />
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Interval</div>
            <select
              className="select"
              style={{ width: "100%" }}
              value={dlForm.interval}
              onChange={(e) => setDlForm({ ...dlForm, interval: e.target.value })}
            >
              <option value="1m">1m</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
            </select>
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>From</div>
            <input
              type="date"
              className="input"
              style={{ width: "100%" }}
              value={dlForm.from_date}
              onChange={(e) => setDlForm({ ...dlForm, from_date: e.target.value })}
            />
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>To</div>
            <input
              type="date"
              className="input"
              style={{ width: "100%" }}
              value={dlForm.to_date}
              onChange={(e) => setDlForm({ ...dlForm, to_date: e.target.value })}
            />
          </label>
          {dlForm.asset_class === "OPT" && (
            <label>
              <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Rolling Strike</div>
              <input
                className="input"
                style={{ width: "100%" }}
                value={dlForm.rolling_strike}
                onChange={(e) => setDlForm({ ...dlForm, rolling_strike: e.target.value })}
              />
            </label>
          )}
        </div>
        <div style={{ marginTop: 10, display: "flex", gap: 10, alignItems: "center" }}>
          <button className="btn btn-primary" onClick={startDownload}>
            Start download
          </button>
          {statusMsg && <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{statusMsg}</span>}
        </div>
        </div>
      </details>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <div className="panel" style={{ padding: 14 }}>
          <h4 style={{ margin: "0 0 8px", fontSize: 13 }}>Parquet Vault Coverage</h4>
          <table className="grid mono">
            <thead>
              <tr>
                <th>Bucket / Underlying</th>
                <th>TF</th>
                <th>Count</th>
                <th>Rows</th>
              </tr>
            </thead>
            <tbody>
              {coverage?.underlying.map((u, i) => (
                <tr key={`u-${i}`}>
                  <td>{u.segment}</td>
                  <td>{u.timeframe}</td>
                  <td>{u.symbols} sym</td>
                  <td>{u.rows.toLocaleString("en-IN")}</td>
                </tr>
              ))}
              {coverage?.options.map((o, i) => (
                <tr key={`o-${i}`}>
                  <td>{o.underlying} OPT</td>
                  <td>{o.timeframe}</td>
                  <td>{o.expiries} exp</td>
                  <td>{o.rows.toLocaleString("en-IN")}</td>
                </tr>
              ))}
              {coverage?.futures?.map((f, i) => (
                <tr key={`f-${i}`}>
                  <td>{f.underlying} FUT</td>
                  <td>{f.timeframe}</td>
                  <td>{f.expiries} exp</td>
                  <td>{f.rows.toLocaleString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel" style={{ padding: 14 }}>
          <h4 style={{ margin: "0 0 8px", fontSize: 13 }}>Download Queue</h4>
          <table className="grid mono">
            <thead>
              <tr>
                <th>Job</th>
                <th>Source</th>
                <th>Progress</th>
                <th>Rows</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td>
                    {j.spec.mode === "UPSTOX_BULK_SPOT" ? "Spot · selected NSE/BSE instruments" : j.spec.mode === "UPSTOX_BULK_FUTURES" ? "Futures · selected F&O underlyings" : j.spec.underlyings ? `Options · ${j.spec.underlyings.join(", ")}` : `${j.spec.symbol} (${j.spec.asset_class})`}
                  </td>
                  <td>{j.source}</td>
                  <td>
                    {j.status} {j.completed_chunks}/{j.total_chunks}
                    {j.checkpoint?.phase && <div style={{ fontSize: 10, color: "var(--text-secondary)" }}>{j.checkpoint.phase}{j.checkpoint.queued ? ` · ${j.checkpoint.queued.toLocaleString("en-IN")} contract jobs` : ""}</div>}
                    {j.checkpoint?.discovered && Object.entries(j.checkpoint.discovered).map(([symbol, count]) => (
                      <div key={symbol} style={{ fontSize: 10, color: "var(--text-secondary)" }}>
                        {symbol}: {count.weekly || 0} weekly · {count.monthly || 0} monthly
                      </div>
                    ))}
                    {j.error_text && <div style={{ color: "#B91C1C", fontSize: 10, maxWidth: 300 }}>{j.error_text}</div>}
                  </td>
                  <td>{j.rows_written.toLocaleString("en-IN")}</td>
                  <td>
                    {j.status === "RUNNING" ? (
                      <button
                        className="btn"
                        onClick={() => apiFetch(`/downloads/${j.id}/pause`, { method: "POST" }).then(refresh)}
                      >
                        Pause
                      </button>
                    ) : ["PAUSED", "FAILED", "DONE_WITH_ERRORS"].includes(j.status) ? (
                      <button
                        className="btn"
                        onClick={() => apiFetch(`/downloads/${j.id}/resume`, { method: "POST" }).then(refresh)}
                      >
                        {j.status === "PAUSED" ? "Resume" : "Retry / Resume"}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {credModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(255, 251, 246, 0.88)",
            display: "grid",
            placeItems: "center",
            zIndex: 50,
          }}
        >
          <div className="panel" style={{ width: 380, padding: 16 }}>
            <h4 style={{ margin: "0 0 10px" }}>Configure {credModal.label}</h4>
            {(credModal.capabilities?.required_fields || ["access_token"]).map((f) => (
              <label key={f} style={{ display: "block", marginBottom: 8 }}>
                <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{f}</div>
                <input
                  type="password"
                  className="input"
                  style={{ width: "100%" }}
                  value={credFields[f] || ""}
                  onChange={(e) => setCredFields({ ...credFields, [f]: e.target.value })}
                />
              </label>
            ))}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
              <button className="btn" onClick={() => setCredModal(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={saveCreds}>
                Save encrypted
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
