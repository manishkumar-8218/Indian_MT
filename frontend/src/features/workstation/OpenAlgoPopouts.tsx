import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  FlaskConical,
  KeyRound,
  Layers,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  TrendingUp,
  X,
} from "lucide-react";
import {
  apiFetch,
  execApi,
  oaApi,
  optionMarketApi,
  type BrokerProfile,
  type ExecutionStatus,
  type HistoricalOptionChainResponse,
  type OpenAlgoFeature,
  type OpenAlgoPlugin,
  type OpenAlgoStatus,
  type OptionContractTarget,
  type UnifiedExecutionMode,
} from "../../shared/api";
import { DEMO_OPTION_CHAIN, type DemoOptionRow } from "../../studio/templates";

const LIGHT_CARD: React.CSSProperties = {
  background: "#FFFFFF",
  border: "1px solid #EFE3D4",
  borderRadius: 12,
  boxShadow: "0 10px 28px rgba(180, 83, 9, 0.06)",
  padding: 14,
  color: "#111114",
};

const LIGHT_SUBCARD: React.CSSProperties = {
  background: "#FFFBF6",
  border: "1px solid #EFE3D4",
  borderRadius: 8,
  padding: 10,
};

/* --------------------------------------------------------------------------
 * 1. BROKER HUB POP-OUT (39 OpenAlgo Brokers + Upstox/Dhan/Angel Historical)
 * -------------------------------------------------------------------------- */
export function BrokerHubPopout({
  oaStatus,
  execStatus,
  onRefreshStatus,
  onOpenInApp,
  onClose,
}: {
  oaStatus: OpenAlgoStatus | null;
  execStatus?: ExecutionStatus | null;
  onRefreshStatus: () => void;
  onOpenInApp: (route: string, title?: string) => void;
  onClose: () => void;
}) {
  const [plugins, setPlugins] = useState<OpenAlgoPlugin[]>([]);
  const [vaultBrokers, setVaultBrokers] = useState<BrokerProfile[]>([]);
  const [vaultGb, setVaultGb] = useState("6.18");
  const [search, setSearch] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [directProvider, setDirectProvider] = useState("upstox_v3");
  const [directLabel, setDirectLabel] = useState("My Upstox");
  const [directProfileId, setDirectProfileId] = useState("new");
  const [directCredentials, setDirectCredentials] = useState<Record<string, string>>({});
  const [directMsg, setDirectMsg] = useState("");
  const [dlSymbol, setDlSymbol] = useState("RELIANCE");
  const [dlInterval, setDlInterval] = useState("1m");
  const [dlFrom, setDlFrom] = useState("2025-01-01");
  const [dlTo, setDlTo] = useState("2025-02-01");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    oaApi.brokers().then((r) => setPlugins(r.brokers)).catch(() => { });
    apiFetch<{ brokers: BrokerProfile[] }>("/brokers").then((b) => setVaultBrokers(b.brokers)).catch(() => { });
    apiFetch<{ total_bytes: number }>("/downloads/vault/coverage")
      .then((c) => {
        if (c.total_bytes > 0) setVaultGb((c.total_bytes / 1024 ** 3).toFixed(2));
      })
      .catch(() => { });
  }, []);

  async function handleSaveKey() {
    if (!apiKeyInput.trim()) return;
    setBusy(true);
    try {
      const st = await oaApi.connectKey(apiKeyInput.trim());
      setApiKeyInput("");
      setMsg(
        st.broker_connected
          ? `Connected to ${st.broker_name?.toUpperCase()} via OpenAlgo!`
          : "OpenAlgo API key saved. Now click '1. OpenAlgo Account / Broker Login' to sign in to Upstox/broker."
      );
      onRefreshStatus();
    } catch (e: unknown) {
      setMsg(e instanceof Error ? e.message : "Failed saving key");
    } finally {
      setBusy(false);
    }
  }

  const requiredFields = vaultBrokers.find((broker) => broker.provider === directProvider)?.capabilities?.required_fields
    || (directProvider === "dhan_v2" ? ["access_token", "client_id"] : directProvider === "angel_smartapi" ? ["access_token", "api_key"] : ["access_token"]);
  const providerLabel = (provider: string) => provider === "upstox_v3" ? "Upstox" : provider === "dhan_v2" ? "Dhan" : provider === "angel_smartapi" ? "Angel One" : provider.replaceAll("_", " ");

  async function handleDirectConnect() {
    setBusy(true);
    setDirectMsg("");
    try {
      const connected = directProfileId === "new"
        ? await apiFetch<{ label: string; provider: string; auth_status: string }>("/brokers/connect", {
          method: "POST", body: JSON.stringify({ provider: directProvider, label: directLabel, credentials: directCredentials }),
        })
        : await apiFetch<{ label: string; provider: string; auth_status: string }>(`/brokers/${encodeURIComponent(directProfileId)}/credentials`, {
          method: "POST", body: JSON.stringify({ credentials: directCredentials }),
        });
      setDirectCredentials({});
      setDirectMsg(`${connected.label} connected and verified. Credentials are stored in the local encrypted credential vault.`);
      const b = await apiFetch<{ brokers: BrokerProfile[] }>("/brokers");
      setVaultBrokers(b.brokers);
      onRefreshStatus();
    } catch (e: unknown) {
      const raw = e instanceof Error ? e.message : "Connection failed";
      try {
        const parsed = JSON.parse(raw) as { detail?: string };
        setDirectMsg(parsed.detail || raw);
      } catch { setDirectMsg(raw); }
    } finally {
      setBusy(false);
    }
  }

  async function makeProfileActive(profile: BrokerProfile, role: "data" | "exec") {
    try {
      await apiFetch(`/brokers/${encodeURIComponent(profile.id)}/toggle`, { method: "POST", body: JSON.stringify({ role, active: true }) });
      const b = await apiFetch<{ brokers: BrokerProfile[] }>("/brokers");
      setVaultBrokers(b.brokers);
      setDirectMsg(`${profile.label} selected for ${role === "data" ? "market data" : "live orders"}.`);
    } catch (e: unknown) {
      setDirectMsg(e instanceof Error ? e.message : "Could not select account");
    }
  }

  async function verifySavedProfile(profile: BrokerProfile) {
    setBusy(true);
    setDirectMsg(`Checking ${profile.label}…`);
    try {
      await apiFetch(`/brokers/${encodeURIComponent(profile.id)}/verify`, { method: "POST" });
      setDirectMsg(`${profile.label} connection verified.`);
      const b = await apiFetch<{ brokers: BrokerProfile[] }>("/brokers");
      setVaultBrokers(b.brokers);
      onRefreshStatus();
    } catch (e: unknown) {
      const raw = e instanceof Error ? e.message : "Verification failed";
      try { setDirectMsg((JSON.parse(raw) as { detail?: string }).detail || raw); } catch { setDirectMsg(raw); }
      const b = await apiFetch<{ brokers: BrokerProfile[] }>("/brokers").catch(() => null);
      if (b) setVaultBrokers(b.brokers);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSandbox() {
    setBusy(true);
    try {
      const targetMode = !(oaStatus?.analyzer_mode ?? false);
      const nextExecMode: UnifiedExecutionMode = targetMode ? "SANDBOX_1CR" : "OPENALGO_LIVE";
      await execApi.setMode({ mode: nextExecMode });
      setMsg(`Unified Execution switched to ${targetMode ? "1Cr Sandbox" : "Live Capital"}`);
      onRefreshStatus();
    } catch (e: unknown) {
      setMsg(e instanceof Error ? e.message : "Connect OpenAlgo API key first");
    } finally {
      setBusy(false);
    }
  }

  async function handleVaultDownload() {
    setBusy(true);
    try {
      const sym = dlSymbol.trim().toUpperCase();
      const isIndex = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX", "INDIAVIX"].includes(sym);
      const exch = sym === "SENSEX" || sym === "BANKEX" ? "BSE" : "NSE";
      const res = await apiFetch<{ job_id: string; profile_id: string }>("/downloads/broker", {
        method: "POST",
        body: JSON.stringify({
          symbol: sym,
          asset_class: isIndex ? "INDEX" : "EQ",
          exchange: exch,
          interval: dlInterval,
          from_date: dlFrom,
          to_date: dlTo,
        }),
      });
      setMsg(`Parquet Vault Download started (${res.job_id}) via ${res.profile_id} for ${sym} (${dlInterval}).`);
    } catch (e: unknown) {
      setMsg(e instanceof Error ? e.message : "Toggle an active Data Adapter (Upstox/Dhan/Angel) and save credentials in Vault first.");
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickIncrementalSync() {
    setBusy(true);
    try {
      const sym = dlSymbol.trim().toUpperCase() || "RELIANCE";
      const isIndex = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX", "INDIAVIX"].includes(sym);
      const exch = sym === "SENSEX" || sym === "BANKEX" ? "BSE" : "NSE";
      const res = await apiFetch<{ synced: Array<{ rows_merged: number }> }>("/downloads/sync", {
        method: "POST",
        body: JSON.stringify({
          symbol: sym,
          asset_class: isIndex ? "INDEX" : "EQ",
          exchange: exch,
          include_daily: true,
          include_intraday_1m: true,
          include_live_today: true,
        }),
      });
      setMsg(`Updated ${sym} in ZSTD Parquet Vault (+${res.synced?.[0]?.rows_merged ?? 0} candles synced up to today).`);
    } catch (e: unknown) {
      setMsg(e instanceof Error ? e.message : "Save & toggle Upstox data adapter ON first.");
    } finally {
      setBusy(false);
    }
  }

  const filteredPlugins = plugins.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.id.toLowerCase().includes(search.toLowerCase())
  );

  const availCash = oaStatus?.funds && typeof oaStatus.funds.availablecash === "string"
    ? oaStatus.funds.availablecash
    : oaStatus?.funds && typeof oaStatus.funds.availablecash === "number"
      ? String(oaStatus.funds.availablecash)
      : null;

  return (
    <div style={{ ...LIGHT_CARD, borderColor: "#F97316", display: "flex", flexDirection: "column", gap: 12, minWidth: 0, maxWidth: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <KeyRound size={16} color="#EA580C" style={{ flexShrink: 0 }} />
          <strong style={{ fontSize: 14 }}>OpenAlgo Broker Hub (39 Live Brokers + Historical Vault)</strong>
        </div>
        <button className="btn" style={{ padding: "3px 8px", flexShrink: 0 }} onClick={onClose}>Close</button>
      </div>

      {/* Live Engine Status Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }} className="mono">
        <div style={LIGHT_SUBCARD}>
          <div style={{ fontSize: 10.5, color: "#6B7280" }}>OpenAlgo Engine</div>
          <div style={{ fontWeight: 700, color: oaStatus?.server_running ? "#059669" : "#DC2626", marginTop: 2 }}>
            {oaStatus?.server_running ? "ONLINE :5000" : "OFFLINE"} · {oaStatus?.ws_running ? "WS :8765" : "WS Down"}
          </div>
        </div>
        <div style={LIGHT_SUBCARD}>
          <div style={{ fontSize: 10.5, color: "#6B7280" }}>Live Broker Session</div>
          <div style={{ fontWeight: 700, color: oaStatus?.broker_connected ? "#059669" : "#EA580C", marginTop: 2 }}>
            {oaStatus?.broker_connected ? `CONNECTED (${oaStatus.broker_name?.toUpperCase()})` : "Not Linked Yet"}
            {availCash ? ` · ₹${availCash}` : ""}
          </div>
        </div>
        <div style={LIGHT_SUBCARD}>
          <div style={{ fontSize: 10.5, color: "#6B7280" }}>Unified Exec Mode</div>
          <div style={{ fontWeight: 700, color: execStatus?.kill_switch_triggered ? "#DC2626" : execStatus?.mode === "OPENALGO_LIVE" ? "#059669" : "#EA580C", marginTop: 2 }}>
            {execStatus?.kill_switch_triggered ? "KILL SWITCH" : execStatus?.mode || (oaStatus?.analyzer_mode ? "SANDBOX_1CR" : "PAPER")} · Vault {vaultGb} GB
          </div>
        </div>
      </div>

      <div style={{ ...LIGHT_SUBCARD, display: "grid", gap: 10, borderColor: "#FDBA74" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div>
            <strong style={{ fontSize: 13 }}>Connect a broker account</strong>
            <div style={{ color: "#78716C", fontSize: 11, marginTop: 2 }}>Choose broker → paste its access token → Connect &amp; verify. Each account stays listed independently.</div>
          </div>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#059669" }}>{vaultBrokers.filter((broker) => broker.is_connected).length} connected</span>
        </div>
        <div className="broker-connect-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: 8, alignItems: "end", minWidth: 0 }}>
          <label style={{ display: "grid", gap: 4, minWidth: 0, fontSize: 10.5, color: "#78716C" }}>Broker
            <select className="select" style={{ width: "100%", minWidth: 0, height: 36, boxSizing: "border-box" }} value={directProvider} onChange={(e) => { setDirectProvider(e.target.value); setDirectLabel(`My ${providerLabel(e.target.value)}`); setDirectProfileId("new"); setDirectCredentials({}); }}>
              <option value="upstox_v3">Upstox</option><option value="dhan_v2">Dhan</option><option value="angel_smartapi">Angel One</option>
            </select>
          </label>
          <label style={{ display: "grid", gap: 4, minWidth: 0, fontSize: 10.5, color: "#78716C" }}>Connect mode
            <select className="select" style={{ width: "100%", minWidth: 0, height: 36, boxSizing: "border-box" }} value={directProfileId} onChange={(e) => setDirectProfileId(e.target.value)}>
              <option value="new">Add account</option>
              {vaultBrokers.filter((broker) => broker.provider === directProvider).map((broker) => <option key={broker.id} value={broker.id}>Update · {broker.label}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: 4, minWidth: 0, fontSize: 10.5, color: "#78716C" }}>Account name
            <input className="input" style={{ width: "100%", minWidth: 0, height: 36, boxSizing: "border-box" }} value={directLabel} disabled={directProfileId !== "new"} onChange={(e) => setDirectLabel(e.target.value)} placeholder="My Upstox" />
          </label>
          {requiredFields.map((field) => <label key={field} style={{ display: "grid", gap: 4, minWidth: 0, fontSize: 10.5, color: "#78716C" }}>{field === "access_token" ? "Access token" : field === "api_key" ? "API key" : field === "client_id" ? "Client ID" : field.replaceAll("_", " ")}
            <input type="password" autoComplete="off" className="input mono" style={{ width: "100%", minWidth: 0, height: 36, boxSizing: "border-box" }} value={directCredentials[field] || ""} onChange={(e) => setDirectCredentials((current) => ({ ...current, [field]: e.target.value }))} placeholder={field === "access_token" ? "Paste broker access token" : `Enter ${field.replaceAll("_", " ")}`} />
          </label>)}
          <button className="btn btn-primary" style={{ height: 36, minWidth: 0, whiteSpace: "normal", justifyContent: "center" }} onClick={handleDirectConnect} disabled={busy || requiredFields.some((field) => !directCredentials[field]?.trim())}>
            <KeyRound size={13} /> {busy ? "Verifying…" : directProfileId === "new" ? "Connect & verify" : "Update & verify"}
          </button>
        </div>
        <div style={{ fontSize: 10.5, color: "#78716C" }}>Credentials are validated with a read-only account request and stored encrypted on this computer. Upstox needs only an access token here; API key/secret are for generating a token, not for pasting in place of one.</div>
        {directMsg && <div role="status" style={{ fontSize: 11, color: directMsg.toLowerCase().includes("connect") && directMsg.toLowerCase().includes("verified") ? "#047857" : "#9A3412", fontWeight: 600 }}>{directMsg}</div>}
        <div style={{ display: "grid", gap: 5 }}>
          {vaultBrokers.filter((broker) => broker.credentials_present).map((broker) => <div key={broker.id} style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", padding: "6px 8px", borderRadius: 7, border: broker.is_connected ? "1px solid #D1FAE5" : "1px solid #FED7AA", background: broker.is_connected ? "#F0FDF4" : "#FFFBEB", fontSize: 11 }}>
            <CheckCircle2 size={13} color={broker.is_connected ? "#059669" : "#D97706"} /><strong>{broker.label}</strong><span style={{ color: "#78716C" }}>{providerLabel(broker.provider)}</span><span style={{ color: broker.is_connected ? "#047857" : "#B45309", fontWeight: 700 }}>{broker.is_connected ? "Connected" : "Verify needed"}</span>
            <div style={{ marginLeft: "auto", display: "flex", gap: 5 }}>
              <button className="btn" style={{ padding: "3px 7px", fontSize: 10.5 }} onClick={() => verifySavedProfile(broker)} disabled={busy}>Verify</button>
              <button className="btn" style={{ padding: "3px 7px", fontSize: 10.5, borderColor: broker.is_active_data ? "#059669" : undefined }} onClick={() => makeProfileActive(broker, "data")}>{broker.is_active_data ? "Data active" : "Use for data"}</button>
              {broker.capabilities?.supports_orders && <button className="btn" style={{ padding: "3px 7px", fontSize: 10.5, borderColor: broker.is_active_exec ? "#059669" : undefined }} onClick={() => makeProfileActive(broker, "exec")}>{broker.is_active_exec ? "Default orders" : "Set default order account"}</button>}
            </div>
          </div>)}
        </div>
      </div>

      <details style={{ ...LIGHT_SUBCARD, background: "#FFFCF8", display: "grid", gap: 8 }}>
        <summary style={{ fontSize: 12, fontWeight: 700, color: "#9A3412", cursor: "pointer" }}>OpenAlgo connection (for 39 integrated broker plugins)</summary>
        <div style={{ fontSize: 11, color: "#78716C" }}>Use these steps only for a broker session managed inside OpenAlgo. Direct Upstox, Dhan and Angel One tokens connect in the form above. OpenAlgo uses its own API key, which is different from your broker access token.</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            className="btn btn-primary"
            onClick={() => onOpenInApp("/setup", "OpenAlgo Account Setup")}
          >
            1. OpenAlgo Setup / Sign-In
          </button>
          <button
            className="btn"
            onClick={() => onOpenInApp("/broker", "Connect Broker (39 Plugins)")}
          >
            2. Select &amp; Connect Broker
          </button>
          <button
            className="btn"
            onClick={() => onOpenInApp("/apikey", "OpenAlgo API Key")}
          >
            <KeyRound size={13} /> 3. View OpenAlgo API Key
          </button>
          <button className="btn" onClick={handleToggleSandbox} disabled={busy}>
            <FlaskConical size={13} /> Toggle 1Cr Sandbox / Live
          </button>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="password"
            className="input mono"
            style={{ flex: "1 1 200px", minWidth: 0 }}
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder="4. Paste OpenAlgo API Key here to sync Quote/Order drawers..."
          />
          <button className="btn btn-primary" style={{ flexShrink: 0 }} onClick={handleSaveKey} disabled={busy}>
            Link API Key
          </button>
        </div>
        {typeof window !== "undefined" && window.location.hostname === "localhost" && (
          <div style={{ fontSize: 10.5, color: "#9A3412", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <span>For Upstox/Zerodha external OAuth callbacks (`127.0.0.1:5000`), open via `127.0.0.1:5173` so cookies align.</span>
            <button
              className="btn"
              style={{ padding: "2px 8px", fontSize: 10.5 }}
              onClick={() => {
                window.location.href = window.location.href.replace("://localhost", "://127.0.0.1");
              }}
            >
              Switch to 127.0.0.1:5173
            </button>
          </div>
        )}
        {msg && <div className="mono" style={{ fontSize: 11, color: "#059669", fontWeight: 600 }}>{msg}</div>}
      </details>

      {/* 39 OpenAlgo Broker Plugins */}
      <details style={{ display: "grid", gap: 6, minWidth: 0 }}>
        <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 700, color: "#9A3412" }}>Browse {plugins.length} OpenAlgo broker integrations</summary>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 12 }}>All {plugins.length} OpenAlgo Broker Plugins</strong>
          <input
            className="input"
            style={{ width: 170, maxWidth: "100%", padding: "4px 8px" }}
            placeholder="Filter Upstox, Dhan..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5, maxHeight: 96, overflowY: "auto" }}>
          {filteredPlugins.map((plg) => {
            const isConn = oaStatus?.broker_name?.toLowerCase() === plg.id.toLowerCase();
            return (
              <button
                key={plg.id}
                onClick={() => onOpenInApp("/broker", `Connect ${plg.name}`)}
                className="mono"
                style={{
                  padding: "4px 8px",
                  borderRadius: 6,
                  border: isConn ? "1px solid #059669" : "1px solid #EFE3D4",
                  background: isConn ? "rgba(5,150,105,0.1)" : plg.id === "upstox" ? "#FFF7ED" : "#FFFFFF",
                  color: isConn ? "#065F46" : "#111114",
                  fontSize: 11,
                  fontWeight: plg.id === "upstox" || isConn ? 700 : 500,
                  cursor: "pointer",
                }}
                title={`${plg.name} (${plg.exchanges.join(", ")})`}
              >
                {plg.id}
              </button>
            );
          })}
        </div>
      </details>

      {/* Vault Historical Download Adapters & Quick Trigger */}
      <div style={{ ...LIGHT_SUBCARD, display: "flex", flexDirection: "column", gap: 7, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11.5, fontWeight: 700 }}>Historical Parquet Downloader (Upstox v3+ · Dhan v2 · Angel)</span>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }} className="mono">
            {vaultBrokers.map((vb) => (
              <span key={vb.id} style={{ fontSize: 10, padding: "2px 6px", borderRadius: 5, background: "#FFFFFF", border: "1px solid #EFE3D4" }}>
                {vb.label.split(" ")[0]}: <strong>{vb.is_active_data ? "ACTIVE" : vb.auth_status}</strong>
              </span>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }} className="mono">
          <input className="input" style={{ flex: "1 1 90px", minWidth: 0 }} value={dlSymbol} onChange={(e) => setDlSymbol(e.target.value)} placeholder="Symbol" />
          <select className="select" style={{ width: 64, flexShrink: 0 }} value={dlInterval} onChange={(e) => setDlInterval(e.target.value)}>
            <option value="1m">1m</option>
            <option value="1d">1d</option>
          </select>
          <input type="date" className="input" style={{ flex: "1 1 118px", minWidth: 0 }} value={dlFrom} onChange={(e) => setDlFrom(e.target.value)} />
          <input type="date" className="input" style={{ flex: "1 1 118px", minWidth: 0 }} value={dlTo} onChange={(e) => setDlTo(e.target.value)} />
          <button className="btn" style={{ flexShrink: 0 }} onClick={handleVaultDownload} disabled={busy}>
            <Download size={12} /> Sync Range
          </button>
          <button className="btn btn-primary" style={{ flexShrink: 0 }} onClick={handleQuickIncrementalSync} disabled={busy}>
            <RefreshCw size={12} /> Update Latest
          </button>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------
 * 2. LIVE QUOTES, MARGIN, CHARGES & EXECUTION ORDER TICKET POP-OUT
 * -------------------------------------------------------------------------- */
type OrderTicketMode = "placeorder" | "placesmartorder" | "optionsorder" | "splitorder" | "placegttorder" | "basketorder";

export function OrderTicketPopout({
  symbol,
  oaStatus,
  execStatus,
  onRefreshExec,
  prefill,
  onOrderDone,
  onClose,
  embedded = false,
}: {
  symbol: string;
  oaStatus: OpenAlgoStatus | null;
  execStatus?: ExecutionStatus | null;
  onRefreshExec?: () => void;
  prefill?: { symbol: string; exchange: string; action: "BUY" | "SELL" } | null;
  onOrderDone: () => void;
  onClose: () => void;
  embedded?: boolean;
}) {
  const [orderKind, setOrderKind] = useState<OrderTicketMode>("placeorder");
  const [symInput, setSymInput] = useState(prefill?.symbol || symbol);
  const [exchange, setExchange] = useState(prefill?.exchange || "NSE");
  const [action, setAction] = useState<"BUY" | "SELL">(prefill?.action || "BUY");
  const [qty, setQty] = useState(1);
  const [splitSize, setSplitSize] = useState(50);
  const [offset, setOffset] = useState("ATM");
  const [optType, setOptType] = useState<"CE" | "PE">("CE");
  const [product, setProduct] = useState<"MIS" | "NRML" | "CNC">("MIS");
  const [priceType, setPriceType] = useState<"MARKET" | "LIMIT" | "SL" | "SL-M">("MARKET");
  const [price, setPrice] = useState(100);
  const [triggerPrice, setTriggerPrice] = useState(0);
  const [gttTrigSl, setGttTrigSl] = useState(95);
  const [gttTrigTg, setGttTrigTg] = useState(110);
  const [gttType, setGttType] = useState<"SINGLE" | "OCO">("OCO");
  const [basketSym2, setBasketSym2] = useState("INFY");
  const [quote, setQuote] = useState<{ ltp?: number; open?: number; high?: number; low?: number; volume?: number } | null>(null);
  const [respText, setRespText] = useState("");
  const [brokerAccounts, setBrokerAccounts] = useState<BrokerProfile[]>([]);
  const [selectedBrokerAccount, setSelectedBrokerAccount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [maxLotsInput, setMaxLotsInput] = useState<number>(execStatus?.max_lots_per_order ?? 10);
  const [maxLossRsInput, setMaxLossRsInput] = useState<number>(Math.round((execStatus?.max_daily_loss_paise ?? 500000) / 100));

  useEffect(() => {
    apiFetch<{ brokers: BrokerProfile[] }>("/brokers").then((r) => {
      const connected = r.brokers.filter((broker) => broker.is_connected && broker.capabilities?.supports_orders);
      setBrokerAccounts(connected);
      setSelectedBrokerAccount((current) => connected.some((broker) => broker.id === current) ? current : connected[0]?.id || "");
    }).catch(() => setBrokerAccounts([]));
  }, []);

  useEffect(() => {
    if (execStatus) {
      setMaxLotsInput(execStatus.max_lots_per_order);
      setMaxLossRsInput(Math.round(execStatus.max_daily_loss_paise / 100));
    }
  }, [execStatus?.max_lots_per_order, execStatus?.max_daily_loss_paise]);

  async function saveRiskMode(nextMode?: UnifiedExecutionMode, resetKill = false) {
    try {
      await execApi.setMode({
        mode: nextMode || execStatus?.mode || "PAPER",
        max_lots_per_order: Math.max(1, maxLotsInput),
        max_daily_loss_paise: Math.max(100, Math.round(maxLossRsInput * 100)),
        reset_kill_switch: resetKill,
      });
      onRefreshExec?.();
      setRespText(resetKill ? "Kill switch reset & Risk Firewall updated." : "Unified Execution Mode & Risk Firewall updated.");
    } catch (e: unknown) {
      setRespText(e instanceof Error ? e.message : "Failed to update Risk Firewall");
    }
  }

  useEffect(() => {
    if (prefill) {
      setSymInput(prefill.symbol);
      setExchange(prefill.exchange);
      setAction(prefill.action);
    }
  }, [prefill]);

  async function fetchLiveQuote() {
    try {
      const res = await oaApi.read<{ status: string; data?: Record<string, number> }>("quotes", {
        symbol: symInput,
        exchange,
      });
      if (res.data) {
        setQuote(res.data);
        if (typeof res.data.ltp === "number" && res.data.ltp > 0) setPrice(res.data.ltp);
      } else {
        setRespText(JSON.stringify(res));
      }
    } catch (e: unknown) {
      setRespText(e instanceof Error ? e.message : "Connect Upstox/OpenAlgo API key for live quotes");
    }
  }

  async function fetchEstimate(kind: "margin" | "charges" | "depth") {
    try {
      if (kind === "depth") {
        const res = await oaApi.read<Record<string, unknown>>("depth", { symbol: symInput, exchange });
        setRespText(`Depth (${symInput}): ${JSON.stringify(res).slice(0, 260)}`);
      } else if (kind === "margin") {
        const res = await oaApi.read<Record<string, unknown>>("margin", {
          positions: [{ symbol: symInput, exchange, action, quantity: String(qty), product, pricetype: priceType, price: String(price), trigger_price: String(triggerPrice) }],
        });
        setRespText(`Margin Calc: ${JSON.stringify(res)}`);
      } else {
        const res = await oaApi.read<Record<string, unknown>>("charges", {
          symbol: symInput, exchange, action, product, quantity: Number(qty), price: Math.max(1, Number(price || quote?.ltp || 100)),
        });
        setRespText(`Est. Charges: ${JSON.stringify(res)}`);
      }
    } catch (e: unknown) {
      setRespText(e instanceof Error ? e.message : `Failed ${kind}`);
    }
  }

  async function submitOrder() {
    setSubmitting(true);
    setRespText("");
    try {
      let payload: Record<string, unknown> = {
        strategy: "IndianMT_Web",
        symbol: symInput,
        exchange,
        action,
        quantity: qty,
        pricetype: priceType,
        product,
        price: priceType === "MARKET" ? 0 : price,
        trigger_price: triggerPrice,
      };
      if (orderKind === "placesmartorder") {
        payload.position_size = action === "BUY" ? qty : -qty;
      } else if (orderKind === "optionsorder") {
        payload = {
          strategy: "IndianMT_Web",
          underlying: symInput,
          exchange: symInput === "SENSEX" ? "BSE_INDEX" : "NSE_INDEX",
          offset,
          option_type: optType,
          action,
          quantity: qty,
          pricetype: priceType,
          product: product === "CNC" ? "NRML" : product,
          price: priceType === "MARKET" ? 0 : price,
          trigger_price: triggerPrice,
        };
      } else if (orderKind === "splitorder") {
        payload.splitsize = splitSize;
      } else if (orderKind === "placegttorder") {
        payload = {
          strategy: "IndianMT_Web",
          trigger_type: gttType,
          exchange,
          symbol: symInput,
          action,
          product,
          quantity: qty,
          pricetype: priceType === "MARKET" ? "LIMIT" : priceType,
          price: Math.max(1, price),
          triggerprice_sl: gttTrigSl,
          stoploss: Math.max(1, gttTrigSl - 1),
          triggerprice_tg: gttTrigTg,
          target: gttTrigTg,
        };
      } else if (orderKind === "basketorder") {
        payload = {
          strategy: "IndianMT_Web",
          orders: [
            { symbol: symInput, exchange, action, quantity: qty, pricetype: priceType, product, price: priceType === "MARKET" ? 0 : price, trigger_price: 0 },
            { symbol: basketSym2.toUpperCase(), exchange, action: action === "BUY" ? "SELL" : "BUY", quantity: qty, pricetype: "MARKET", product, price: 0, trigger_price: 0 },
          ],
        };
      }

      const res = await execApi.order({
        action: orderKind,
        symbol: symInput,
        exchange,
        side: action,
        quantity: qty,
        product,
        order_type: priceType,
        price: priceType === "MARKET" ? 0 : price,
        trigger_price: triggerPrice,
        strategy: "IndianMT_Web",
        profile_id: execStatus?.mode === "PYTHON_LIVE" ? selectedBrokerAccount || undefined : undefined,
        payload: orderKind === "placeorder" ? {} : payload,
      });
      setRespText(`Unified Order (${execStatus?.mode || "PAPER"}): ${JSON.stringify(res)}`);
      onOrderDone();
    } catch (e: unknown) {
      setRespText(e instanceof Error ? e.message : "Order failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function emergencyAction(act: "cancelallorder" | "closeposition") {
    try {
      const res = await oaApi.execute(act, { strategy: "IndianMT_Web" });
      setRespText(`${act}: ${JSON.stringify(res)}`);
      onOrderDone();
    } catch (e: unknown) {
      setRespText(e instanceof Error ? e.message : "Action failed");
    }
  }

  const tabs: Array<{ id: OrderTicketMode; label: string }> = [
    { id: "placeorder", label: "Regular" },
    { id: "placesmartorder", label: "Smart Pos" },
    { id: "optionsorder", label: "Options Offset" },
    { id: "splitorder", label: "Split FreezeQty" },
    { id: "placegttorder", label: "GTT Trigger" },
    { id: "basketorder", label: "Basket" },
  ];

  const activeModeLabel =
    execStatus?.mode === "SANDBOX_1CR"
      ? "1Cr Sandbox"
      : execStatus?.mode === "OPENALGO_LIVE"
        ? `${oaStatus?.broker_name?.toUpperCase() || "Broker"} Live`
        : execStatus?.mode === "PYTHON_LIVE"
          ? "Direct Python"
          : execStatus?.mode === "RUST_LIVE"
            ? "Rust Live"
            : "Local Paper";

  return (
    <div style={embedded ? { display: "grid", gap: 10 } : { ...LIGHT_CARD, borderColor: "#EA580C", display: "grid", gap: 10 }}>
      {!embedded && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Send size={15} color="#EA580C" />
            <strong style={{ fontSize: 13.5 }}>Unified Order Ticket &amp; Risk Firewall</strong>
          </div>
          <button className="btn" style={{ padding: "3px 8px" }} onClick={onClose}>Close</button>
        </div>
      )}

      {/* Unified Mode + Risk Firewall Controls */}
      <div style={{ ...LIGHT_SUBCARD, display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", justifyContent: "space-between" }} className="mono">
        <select
          className="select"
          style={{ fontSize: 11, fontWeight: 700, padding: "3px 6px" }}
          value={execStatus?.mode || "PAPER"}
          onChange={(e) => saveRiskMode(e.target.value as UnifiedExecutionMode)}
        >
          <option value="PAPER">Local Paper</option>
          <option value="SANDBOX_1CR">1Cr Sandbox</option>
          <option value="OPENALGO_LIVE">Live ({oaStatus?.broker_name?.toUpperCase() || "Upstox"})</option>
          <option value="PYTHON_LIVE">Direct Python</option>
          <option value="RUST_LIVE">Rust Live</option>
        </select>
        {execStatus?.mode === "PYTHON_LIVE" && <select className="select" aria-label="Broker account for live order" style={{ minWidth: 190, fontSize: 11, padding: "3px 6px" }} value={selectedBrokerAccount} onChange={(e) => setSelectedBrokerAccount(e.target.value)}>
          <option value="">Select connected broker…</option>
          {brokerAccounts.map((broker) => <option key={broker.id} value={broker.id}>{broker.label} · {broker.provider.replaceAll("_", " ")}</option>)}
        </select>}
        <label style={{ fontSize: 10.5, display: "inline-flex", alignItems: "center", gap: 4 }}>
          MaxLots
          <input type="number" className="input" style={{ width: 48, padding: "2px 4px", fontSize: 11 }} value={maxLotsInput} onChange={(e) => setMaxLotsInput(Number(e.target.value))} />
        </label>
        <label style={{ fontSize: 10.5, display: "inline-flex", alignItems: "center", gap: 4 }}>
          MaxLoss₹
          <input type="number" className="input" style={{ width: 64, padding: "2px 4px", fontSize: 11 }} value={maxLossRsInput} onChange={(e) => setMaxLossRsInput(Number(e.target.value))} />
        </label>
        <button className="btn" style={{ padding: "2px 7px", fontSize: 10.5 }} onClick={() => saveRiskMode(undefined, Boolean(execStatus?.kill_switch_triggered))}>
          {execStatus?.kill_switch_triggered ? "Reset Kill + Save" : "Apply Risk"}
        </button>
      </div>
      {execStatus?.mode === "PYTHON_LIVE" && brokerAccounts.length === 0 && <div style={{ ...LIGHT_SUBCARD, color: "#9A3412", fontSize: 11 }}>Connect an Upstox, Dhan or Angel One account in Broker Connections to enable direct live orders.</div>}

      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {tabs.map((k) => (
          <button
            key={k.id}
            onClick={() => setOrderKind(k.id)}
            style={{
              padding: "4px 8px",
              borderRadius: 6,
              border: "1px solid #EFE3D4",
              background: orderKind === k.id ? "#EA580C" : "#FFFBF6",
              color: orderKind === k.id ? "#FFFFFF" : "#111114",
              fontSize: 11,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {k.label}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button
          onClick={() => setAction("BUY")}
          style={{
            padding: 8,
            borderRadius: 8,
            border: action === "BUY" ? "2px solid #059669" : "1px solid #EFE3D4",
            background: action === "BUY" ? "rgba(5,150,105,0.14)" : "#FFFFFF",
            color: "#059669",
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          BUY
        </button>
        <button
          onClick={() => setAction("SELL")}
          style={{
            padding: 8,
            borderRadius: 8,
            border: action === "SELL" ? "2px solid #DC2626" : "1px solid #EFE3D4",
            background: action === "SELL" ? "rgba(220,38,38,0.12)" : "#FFFFFF",
            color: "#DC2626",
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          SELL
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr 0.8fr", gap: 6 }}>
        <input className="input mono" value={symInput} onChange={(e) => setSymInput(e.target.value.toUpperCase())} placeholder="Symbol / Underlying" />
        <select className="select mono" value={exchange} onChange={(e) => setExchange(e.target.value)}>
          <option value="NSE">NSE</option>
          <option value="NSE_INDEX">NSE_INDEX</option>
          <option value="NFO">NFO</option>
          <option value="BSE">BSE</option>
          <option value="BSE_INDEX">BSE_INDEX</option>
          <option value="BFO">BFO</option>
          <option value="MCX">MCX</option>
        </select>
        <button className="btn" onClick={fetchLiveQuote}>
          <RefreshCw size={12} /> Quote
        </button>
      </div>

      {quote && (
        <div className="mono" style={{ ...LIGHT_SUBCARD, display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
          <span>LTP: <strong style={{ color: "#EA580C" }}>{quote.ltp ?? "-"}</strong></span>
          <span>H/L: {quote.high ?? "-"} / {quote.low ?? "-"}</span>
          <span>Vol: {quote.volume ?? "-"}</span>
        </div>
      )}

      {orderKind === "optionsorder" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
          <input className="input mono" value={offset} onChange={(e) => setOffset(e.target.value.toUpperCase())} placeholder="Offset (ATM, ITM1, OTM2)" />
          <select className="select mono" value={optType} onChange={(e) => setOptType(e.target.value as "CE" | "PE")}>
            <option value="CE">CE Call</option>
            <option value="PE">PE Put</option>
          </select>
        </div>
      )}

      {orderKind === "placegttorder" && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }} className="mono">
          <select className="select" value={gttType} onChange={(e) => setGttType(e.target.value as "SINGLE" | "OCO")}>
            <option value="OCO">OCO (SL + TGT)</option>
            <option value="SINGLE">SINGLE</option>
          </select>
          <input type="number" className="input" value={gttTrigSl} onChange={(e) => setGttTrigSl(Number(e.target.value))} placeholder="SL Trig" />
          <input type="number" className="input" value={gttTrigTg} onChange={(e) => setGttTrigTg(Number(e.target.value))} placeholder="TGT Trig" />
        </div>
      )}

      {orderKind === "basketorder" && (
        <div className="mono" style={{ fontSize: 11 }}>
          Hedge Pair Leg 2 Symbol: <input className="input" value={basketSym2} onChange={(e) => setBasketSym2(e.target.value)} style={{ width: 130 }} /> ({action === "BUY" ? "SELL" : "BUY"})
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
        <label style={{ fontSize: 11 }}>Qty <input type="number" className="input mono" style={{ width: "100%" }} value={qty} onChange={(e) => setQty(Number(e.target.value))} /></label>
        <label style={{ fontSize: 11 }}>Product
          <select className="select mono" style={{ width: "100%" }} value={product} onChange={(e) => setProduct(e.target.value as "MIS" | "NRML" | "CNC")}>
            <option value="MIS">MIS</option>
            <option value="NRML">NRML</option>
            <option value="CNC">CNC</option>
          </select>
        </label>
        <label style={{ fontSize: 11 }}>Type
          <select className="select mono" style={{ width: "100%" }} value={priceType} onChange={(e) => setPriceType(e.target.value as "MARKET" | "LIMIT" | "SL" | "SL-M")}>
            <option value="MARKET">MARKET</option>
            <option value="LIMIT">LIMIT</option>
            <option value="SL">SL</option>
            <option value="SL-M">SL-M</option>
          </select>
        </label>
      </div>

      {(priceType !== "MARKET" || orderKind === "splitorder") && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
          {priceType !== "MARKET" && <label style={{ fontSize: 11 }}>Price <input type="number" className="input mono" style={{ width: "100%" }} value={price} onChange={(e) => setPrice(Number(e.target.value))} /></label>}
          {orderKind === "splitorder" && <label style={{ fontSize: 11 }}>Split Size <input type="number" className="input mono" style={{ width: "100%" }} value={splitSize} onChange={(e) => setSplitSize(Number(e.target.value))} /></label>}
          {(priceType === "SL" || priceType === "SL-M") && <label style={{ fontSize: 11 }}>Trigger <input type="number" className="input mono" style={{ width: "100%" }} value={triggerPrice} onChange={(e) => setTriggerPrice(Number(e.target.value))} /></label>}
        </div>
      )}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => fetchEstimate("margin")}>Est. Margin</button>
        <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => fetchEstimate("charges")}>Fees &amp; STT</button>
        <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => fetchEstimate("depth")}>Market Depth</button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn btn-primary" style={{ flex: 1, justifyContent: "center" }} onClick={submitOrder} disabled={submitting}>
          {action} · [{activeModeLabel}]
        </button>
        <button className="btn" onClick={() => emergencyAction("cancelallorder")}>Cancel All</button>
        <button className="btn btn-danger" onClick={() => emergencyAction("closeposition")}>
          <ShieldAlert size={13} /> Flatten All
        </button>
      </div>

      {respText && (
        <div className="mono" style={{ fontSize: 11, padding: 8, borderRadius: 6, background: "#FFF7ED", border: "1px solid #FED7AA", color: "#9A3412", wordBreak: "break-word" }}>
          {respText}
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * 3. LIVE + HISTORICAL VAULT OPTION CHAIN & 1-CLICK CONTRACT CHART / ORDER
 * -------------------------------------------------------------------------- */
function stepIstTime(dateStr: string, timeStr: string, deltaMin: number): { d: string; t: string } {
  const cleanD = dateStr || "2024-11-28";
  const cleanT = timeStr || "09:30";
  const [hh, mm] = cleanT.split(":").map((x) => parseInt(x, 10) || 0);
  const total = Math.max(9 * 60 + 15, Math.min(15 * 60 + 29, hh * 60 + mm + deltaMin));
  const nh = String(Math.floor(total / 60)).padStart(2, "0");
  const nm = String(total % 60).padStart(2, "0");
  return { d: cleanD, t: `${nh}:${nm}` };
}

function normalizeExpiryIso(raw: string): string {
  const s = raw.trim().toUpperCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{2})([A-Z]{3})(\d{2,4})$/);
  if (!m) return raw;
  const months: Record<string, string> = {
    JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06",
    JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12",
  };
  const mm = months[m[2]];
  if (!mm) return raw;
  const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${yy}-${mm}-${m[1]}`;
}

export function OptionChainPopout({
  underlying,
  oaStatus,
  initialFocus,
  onPickStrikeOrder,
  onOpenOptionChart,
  onSelectUnderlyingChart,
  onClose,
}: {
  underlying: string;
  oaStatus: OpenAlgoStatus | null;
  initialFocus?: { mode?: "LIVE" | "HISTORICAL"; underlying?: string; expiry?: string; atIst?: string; highlightStrike?: number } | null;
  onPickStrikeOrder: (sym: string, exchange: string, action: "BUY" | "SELL") => void;
  onOpenOptionChart?: (contract: OptionContractTarget) => void;
  onSelectUnderlyingChart?: (sym: string) => void;
  onClose: () => void;
}) {
  const initSym = ["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY"].includes((initialFocus?.underlying || underlying).toUpperCase())
    ? (initialFocus?.underlying || underlying).toUpperCase()
    : "NIFTY";

  const [chainMode, setChainMode] = useState<"LIVE" | "HISTORICAL">(
    initialFocus?.mode || (oaStatus?.broker_connected ? "LIVE" : "HISTORICAL")
  );
  const [availUnderlyings, setAvailUnderlyings] = useState<string[]>(["NIFTY", "BANKNIFTY", "SENSEX"]);
  const [histUnderlying, setHistUnderlying] = useState<string>(initSym);
  const [histTf, setHistTf] = useState<"1m" | "1d">("1m");

  // Live OpenAlgo state
  const [expiry, setExpiry] = useState("27MAR25");
  const [expiries, setExpiries] = useState<string[]>(["27MAR25", "03APR25", "24APR25"]);
  const [liveRows, setLiveRows] = useState<DemoOptionRow[]>(DEMO_OPTION_CHAIN);
  const [chainSymbols, setChainSymbols] = useState<Record<string, { ce?: string; pe?: string }>>({});
  const [spotLtp, setSpotLtp] = useState<number>(25144.3);
  const [sourceTag, setSourceTag] = useState("Demo Ladder (Switch to Historical Vault for full expiries)");
  const [autoPoll, setAutoPoll] = useState(false);

  // Historical Vault Option Chain state
  const [histExpiries, setHistExpiries] = useState<Array<{ expiry: string; rows: number; min_date_ist: string; max_date_ist: string }>>([]);
  const [histExpiry, setHistExpiry] = useState<string>(initialFocus?.expiry || "");
  const [histDate, setHistDate] = useState<string>(initialFocus?.atIst ? initialFocus.atIst.slice(0, 10) : initialFocus?.expiry || "");
  const [histTime, setHistTime] = useState<string>(initialFocus?.atIst && initialFocus.atIst.length >= 16 ? initialFocus.atIst.slice(11, 16) : "09:30");
  const [histData, setHistData] = useState<HistoricalOptionChainResponse | null>(null);
  const [histLoading, setHistLoading] = useState(false);

  const uSym = ["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY"].includes(underlying.toUpperCase()) ? underlying.toUpperCase() : "NIFTY";

  useEffect(() => {
    optionMarketApi
      .underlyings()
      .then((r) => {
        if (r.underlyings?.length) setAvailUnderlyings(r.underlyings);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (!initialFocus) return;
    if (initialFocus.mode) setChainMode(initialFocus.mode);
    if (initialFocus.underlying) setHistUnderlying(initialFocus.underlying.toUpperCase());
    if (initialFocus.expiry) setHistExpiry(initialFocus.expiry);
    if (initialFocus.atIst) {
      setHistDate(initialFocus.atIst.slice(0, 10));
      if (initialFocus.atIst.length >= 16) setHistTime(initialFocus.atIst.slice(11, 16));
    }
  }, [initialFocus]);

  async function refreshLiveChain(overrideExpiry?: string) {
    if (!oaStatus?.broker_connected) {
      setLiveRows(DEMO_OPTION_CHAIN);
      setSourceTag("Offline / Token Expired — Switch to Historical Vault Chain above for full expiries");
      return;
    }
    try {
      const expRes = await oaApi.read<{ data?: string[] }>("expiry", {
        symbol: uSym,
        exchange: uSym === "SENSEX" ? "BFO" : "NFO",
        instrumenttype: "options",
      });
      const cleanExps = (expRes.data || []).map((e) => e.replace(/-/g, "")).slice(0, 10);
      if (cleanExps.length) setExpiries(cleanExps);

      const chosenRaw = overrideExpiry || expiry;
      const chosen = chosenRaw.replace(/-/g, "");
      const activeExp = cleanExps.length && !cleanExps.includes(chosen) ? cleanExps[0] : chosen;
      if (activeExp !== expiry) setExpiry(activeExp);

      const ch = await oaApi.read<{
        status: string;
        underlying_ltp?: number;
        chain?: Array<{
          strike: number;
          ce?: { symbol: string; ltp: number; oi?: number; implied_volatility?: number; delta?: number; greeks?: { iv?: number; delta?: number } };
          pe?: { symbol: string; ltp: number; oi?: number; implied_volatility?: number; delta?: number; greeks?: { iv?: number; delta?: number } };
        }>;
      }>("optionchain", {
        underlying: uSym,
        exchange: uSym === "SENSEX" ? "BSE_INDEX" : "NSE_INDEX",
        expiry_date: activeExp,
        strike_count: 10,
        with_greeks: true,
      });

      if (ch.status === "success" && ch.chain?.length) {
        setSpotLtp(ch.underlying_ltp || spotLtp);
        const symMap: Record<string, { ce?: string; pe?: string }> = {};
        setLiveRows(
          ch.chain.map((r) => {
            symMap[String(r.strike)] = { ce: r.ce?.symbol, pe: r.pe?.symbol };
            return {
              strike: r.strike,
              ceOiLakh: Number((((r.ce?.oi || 0) / 1e5) || 0).toFixed(1)),
              ceChgPct: 0,
              ceLtp: r.ce?.ltp || 0,
              iv: r.ce?.implied_volatility ?? r.pe?.implied_volatility ?? r.ce?.greeks?.iv ?? r.pe?.greeks?.iv ?? 0,
              deltaCe: r.ce?.delta ?? r.ce?.greeks?.delta ?? 0,
              peLtp: r.pe?.ltp || 0,
              peChgPct: 0,
              peOiLakh: Number((((r.pe?.oi || 0) / 1e5) || 0).toFixed(1)),
            };
          })
        );
        setChainSymbols(symMap);
        setSourceTag(`LIVE ${oaStatus.broker_name?.toUpperCase()} (${activeExp})`);
      } else {
        setSourceTag(`No strikes returned for ${uSym} ${activeExp}`);
      }
    } catch {
      setSourceTag("Broker Chain Unavailable — Showing Reference Chain");
    }
  }

  async function loadHistoricalChain(opts?: { exp?: string; date?: string; time?: string; sym?: string; tf?: "1m" | "1d" }) {
    const sym = (opts?.sym ?? histUnderlying).toUpperCase();
    const exp = opts?.exp ?? histExpiry;
    const d = opts?.date ?? histDate;
    const t = opts?.time ?? histTime;
    const tf = opts?.tf ?? histTf;
    const atIst = d ? `${d}T${t || "09:30"}` : undefined;
    setHistLoading(true);
    try {
      const res = await optionMarketApi.historicalChain({
        underlying: sym,
        expiry: exp || undefined,
        at_ist: atIst,
        strike_count: 14,
        timeframe: tf,
      });
      setHistData(res);
      if (res.expiries?.length) setHistExpiries(res.expiries);
      if (res.expiry && !exp) setHistExpiry(res.expiry);
      if (res.matched_ist && (!d || exp !== res.expiry)) {
        setHistDate(res.matched_ist.slice(0, 10));
        setHistTime(res.matched_ist.slice(11, 16));
      }
    } catch {
      /* ignore */
    } finally {
      setHistLoading(false);
    }
  }

  useEffect(() => {
    if (chainMode === "LIVE") refreshLiveChain();
  }, [chainMode, uSym, oaStatus?.broker_connected, expiry]);

  useEffect(() => {
    if (chainMode !== "LIVE" || !autoPoll) return;
    const t = setInterval(refreshLiveChain, 3000);
    return () => clearInterval(t);
  }, [chainMode, autoPoll, expiry, oaStatus?.broker_connected]);

  useEffect(() => {
    if (chainMode === "HISTORICAL") {
      loadHistoricalChain();
    }
  }, [chainMode, histUnderlying, histExpiry, histDate, histTime, histTf]);

  return (
    <div style={{ ...LIGHT_CARD, borderColor: "#F97316", display: "grid", gap: 9 }}>
      {/* HEADER WITH LIVE VS HISTORICAL MODE SWITCH */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Layers size={15} color="#EA580C" />
          <strong style={{ fontSize: 13.5 }}>Option Chain</strong>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              onClick={() => setChainMode("HISTORICAL")}
              style={{
                padding: "3px 8px",
                borderRadius: 6,
                border: "1px solid #EFE3D4",
                background: chainMode === "HISTORICAL" ? "#EA580C" : "#FFFBF6",
                color: chainMode === "HISTORICAL" ? "#FFFFFF" : "#111114",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Historical Vault ({histExpiries.length || "89"} Exp)
            </button>
            <button
              onClick={() => setChainMode("LIVE")}
              style={{
                padding: "3px 8px",
                borderRadius: 6,
                border: "1px solid #EFE3D4",
                background: chainMode === "LIVE" ? "#059669" : "#FFFBF6",
                color: chainMode === "LIVE" ? "#FFFFFF" : "#111114",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Live Broker Chain
            </button>
          </div>
        </div>
        <button className="btn" style={{ padding: "3px 8px" }} onClick={onClose}>Close</button>
      </div>

      {chainMode === "HISTORICAL" ? (
        <>
          {/* HISTORICAL REPLAY CONTROLS: UNDERLYING · EXPIRY · DATE · TIME STEP */}
          <div style={{ ...LIGHT_SUBCARD, display: "grid", gap: 7 }} className="mono">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {availUnderlyings.map((sym) => (
                  <button
                    key={sym}
                    onClick={() => {
                      setHistUnderlying(sym);
                      setHistExpiry("");
                      setHistDate("");
                      onSelectUnderlyingChart?.(sym);
                    }}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 6,
                      border: histUnderlying === sym ? "1px solid #EA580C" : "1px solid #EFE3D4",
                      background: histUnderlying === sym ? "#FFEDD5" : "#FFFFFF",
                      color: histUnderlying === sym ? "#9A3412" : "#111114",
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {sym}
                  </button>
                ))}
                {(["1m", "1d"] as const).map((tfChoice) => (
                  <button
                    key={tfChoice}
                    onClick={() => {
                      setHistTf(tfChoice);
                      setHistExpiry("");
                      setHistDate("");
                    }}
                    style={{
                      padding: "3px 7px",
                      borderRadius: 6,
                      border: "1px solid #EFE3D4",
                      background: histTf === tfChoice ? "#111114" : "#FFFBF6",
                      color: histTf === tfChoice ? "#FFFFFF" : "#4B5563",
                      fontSize: 10.5,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                    title={tfChoice === "1m" ? "1-Minute Intraday Expiries" : "Daily Historical Expiries (2001-2026)"}
                  >
                    {tfChoice === "1m" ? "1m Intra" : "1d Daily"}
                  </button>
                ))}
              </div>
              {onSelectUnderlyingChart && (
                <button
                  className="btn"
                  style={{ padding: "2px 8px", fontSize: 10.5, borderColor: "#F97316", color: "#9A3412" }}
                  onClick={() => onSelectUnderlyingChart(histUnderlying)}
                >
                  Open {histUnderlying} Spot Chart
                </button>
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1.25fr 1fr 0.75fr", gap: 6, fontSize: 11 }}>
              <label style={{ fontSize: 10 }}>
                Expiry ({histExpiries.length} in Vault)
                <select
                  className="select"
                  style={{ width: "100%", fontSize: 11 }}
                  value={histData?.expiry || histExpiry}
                  onChange={(e) => {
                    const nextExp = e.target.value;
                    setHistExpiry(nextExp);
                    setHistDate(nextExp);
                    setHistTime("09:30");
                  }}
                >
                  {histExpiries.map((ex) => (
                    <option key={ex.expiry} value={ex.expiry}>
                      {ex.expiry} ({ex.min_date_ist.slice(2)}→{ex.max_date_ist.slice(2)})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: 10 }}>
                Replay Date
                <input
                  type="date"
                  className="input"
                  style={{ width: "100%", fontSize: 11 }}
                  value={histDate}
                  onChange={(e) => setHistDate(e.target.value)}
                />
              </label>
              <label style={{ fontSize: 10 }}>
                Time IST
                <input
                  type="time"
                  className="input"
                  style={{ width: "100%", fontSize: 11 }}
                  value={histTime}
                  onChange={(e) => setHistTime(e.target.value)}
                />
              </label>
            </div>

            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {[
                  { lbl: "-15m", d: -15 },
                  { lbl: "-5m", d: -5 },
                  { lbl: "+5m", d: 5 },
                  { lbl: "+15m", d: 15 },
                ].map((s) => (
                  <button
                    key={s.lbl}
                    className="btn"
                    style={{ padding: "2px 7px", fontSize: 10.5 }}
                    onClick={() => {
                      const next = stepIstTime(histDate || histData?.expiry || "2024-11-28", histTime, s.d);
                      setHistDate(next.d);
                      setHistTime(next.t);
                    }}
                  >
                    {s.lbl}
                  </button>
                ))}
                {(["09:30", "12:00", "15:15"] as const).map((tm) => (
                  <button
                    key={tm}
                    className="btn"
                    style={{ padding: "2px 7px", fontSize: 10.5, background: histTime === tm ? "#FFEDD5" : "#FFFFFF" }}
                    onClick={() => setHistTime(tm)}
                  >
                    {tm}
                  </button>
                ))}
              </div>
              <span style={{ fontSize: 10.5, color: "#6B7280" }}>
                {histLoading ? "Loading Vault..." : `IST: ${histData?.matched_ist || "-"}`}
              </span>
            </div>
          </div>

          {/* SPOT · ATM · PCR SUMMARY STRIP */}
          <div className="mono" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, padding: "5px 9px", borderRadius: 7, background: "#FFF7ED", border: "1px solid #FED7AA", fontSize: 11 }}>
            <span>Spot: <strong style={{ color: "#EA580C" }}>{histData?.spot ? histData.spot.toLocaleString("en-IN") : "-"}</strong></span>
            <span>ATM: <strong>{histData?.atm_strike || "-"}</strong></span>
            <span>PCR: <strong style={{ color: (histData?.pcr ?? 0) >= 1 ? "#059669" : "#DC2626" }}>{histData?.pcr ?? "-"}</strong></span>
            <span style={{ color: "#6B7280" }}>Click Price → Opens Option Chart</span>
          </div>

          {/* HISTORICAL STRIKE LADDER */}
          <div style={{ overflowX: "auto", maxHeight: 350 }}>
            <table className="grid mono" style={{ fontSize: 10.8 }}>
              <thead>
                <tr>
                  <th>CE OI</th>
                  <th>IV%</th>
                  <th>Δ</th>
                  <th>CE LTP (Chart · Trade)</th>
                  <th style={{ textAlign: "center", background: "#FFEDD5", color: "#9A3412" }}>STRIKE</th>
                  <th>PE LTP (Chart · Trade)</th>
                  <th>Δ</th>
                  <th>PE OI</th>
                </tr>
              </thead>
              <tbody>
                {(histData?.chain || []).map((r) => {
                  const isAtm = histData?.atm_strike === r.strike;
                  const isHighlighted = initialFocus?.highlightStrike === r.strike;
                  const expClean = (histData?.expiry || histExpiry).replace(/-/g, "");
                  const ceSym = `${histUnderlying}${expClean}${r.strike}CE`;
                  const peSym = `${histUnderlying}${expClean}${r.strike}PE`;
                  const exch = histUnderlying === "SENSEX" ? "BFO" : "NFO";
                  return (
                    <tr key={r.strike} style={{ background: isHighlighted ? "#FFEDD5" : isAtm ? "#FFF7ED" : "#FFFFFF", outline: isHighlighted ? "2px solid #EA580C" : undefined }}>
                      <td style={{ color: "#059669" }}>{r.ce ? `${r.ce.oi_lakh}L` : "-"}</td>
                      <td>{r.ce?.iv ? r.ce.iv.toFixed(1) : r.pe?.iv ? r.pe.iv.toFixed(1) : "-"}</td>
                      <td>{r.ce ? r.ce.delta.toFixed(2) : "-"}</td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <button
                            onClick={() =>
                              onOpenOptionChart?.({
                                underlying: histUnderlying,
                                expiry: histData?.expiry || histExpiry,
                                strike: r.strike,
                                option_type: "CE",
                              })
                            }
                            style={{
                              border: "1px solid #FED7AA",
                              background: "#FFFBF6",
                              color: "#111114",
                              fontWeight: 800,
                              fontSize: 11,
                              borderRadius: 5,
                              padding: "1px 6px",
                              cursor: "pointer",
                            }}
                            title={`Open historical chart for ${histUnderlying} ${r.strike} CE`}
                          >
                            {r.ce ? `₹${r.ce.ltp.toFixed(1)}` : "-"} 📈
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(ceSym, exch, "BUY")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #059669", background: "rgba(5,150,105,0.1)", color: "#059669", cursor: "pointer", fontWeight: 700 }}
                          >
                            B
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(ceSym, exch, "SELL")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #DC2626", background: "rgba(220,38,38,0.1)", color: "#DC2626", cursor: "pointer", fontWeight: 700 }}
                          >
                            S
                          </button>
                        </div>
                      </td>
                      <td style={{ textAlign: "center", fontWeight: 800, background: isHighlighted ? "#F97316" : isAtm ? "#FED7AA" : "#FFFBF6", color: isHighlighted ? "#FFFFFF" : "#111114" }}>
                        {r.strike}
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <button
                            onClick={() =>
                              onOpenOptionChart?.({
                                underlying: histUnderlying,
                                expiry: histData?.expiry || histExpiry,
                                strike: r.strike,
                                option_type: "PE",
                              })
                            }
                            style={{
                              border: "1px solid #FED7AA",
                              background: "#FFFBF6",
                              color: "#111114",
                              fontWeight: 800,
                              fontSize: 11,
                              borderRadius: 5,
                              padding: "1px 6px",
                              cursor: "pointer",
                            }}
                            title={`Open historical chart for ${histUnderlying} ${r.strike} PE`}
                          >
                            {r.pe ? `₹${r.pe.ltp.toFixed(1)}` : "-"} 📈
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(peSym, exch, "BUY")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #059669", background: "rgba(5,150,105,0.1)", color: "#059669", cursor: "pointer", fontWeight: 700 }}
                          >
                            B
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(peSym, exch, "SELL")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #DC2626", background: "rgba(220,38,38,0.1)", color: "#DC2626", cursor: "pointer", fontWeight: 700 }}
                          >
                            S
                          </button>
                        </div>
                      </td>
                      <td>{r.pe ? r.pe.delta.toFixed(2) : "-"}</td>
                      <td style={{ color: "#DC2626" }}>{r.pe ? `${r.pe.oi_lakh}L` : "-"}</td>
                    </tr>
                  );
                })}
                {!histLoading && (!histData?.chain || histData.chain.length === 0) && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", padding: 14, color: "#6B7280" }}>
                      No historical option chain rows at this timestamp — pick an expiry or click 09:30 / 12:00.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span className="mono" style={{ fontSize: 11, color: "#374151" }}>{sourceTag}</span>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <select className="select mono" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
                {expiries.map((ex) => (
                  <option key={ex} value={ex}>{ex}</option>
                ))}
              </select>
              <button className={`btn ${autoPoll ? "btn-primary" : ""}`} style={{ padding: "4px 8px" }} onClick={() => setAutoPoll((v) => !v)}>
                {autoPoll ? "Live 3s ON" : "Auto-Refresh"}
              </button>
            </div>
          </div>

          <div className="mono" style={{ fontSize: 11, color: "#374151", display: "flex", justifyContent: "space-between" }}>
            <span>Underlying: <strong>{uSym}</strong></span>
            <span>Spot: <strong style={{ color: "#EA580C" }}>{spotLtp.toLocaleString("en-IN")}</strong></span>
          </div>

          <div style={{ overflowX: "auto", maxHeight: 330 }}>
            <table className="grid mono" style={{ fontSize: 11 }}>
              <thead>
                <tr>
                  <th>CE OI</th>
                  <th>IV%</th>
                  <th>Δ</th>
                  <th>CE LTP (Chart · Trade)</th>
                  <th style={{ textAlign: "center", background: "#FFEDD5", color: "#9A3412" }}>STRIKE</th>
                  <th>PE LTP (Chart · Trade)</th>
                  <th>PE OI</th>
                </tr>
              </thead>
              <tbody>
                {liveRows.map((r) => {
                  const isAtm = Math.abs(r.strike - spotLtp) < 35;
                  const ceSym = chainSymbols[String(r.strike)]?.ce || `${uSym}${expiry}${r.strike}CE`;
                  const peSym = chainSymbols[String(r.strike)]?.pe || `${uSym}${expiry}${r.strike}PE`;
                  const exch = uSym === "SENSEX" ? "BFO" : "NFO";
                  const isoExp = normalizeExpiryIso(expiry);
                  return (
                    <tr key={r.strike} style={{ background: isAtm ? "#FFF7ED" : "#FFFFFF" }}>
                      <td style={{ color: "#059669" }}>{r.ceOiLakh}L</td>
                      <td>{r.iv ? r.iv.toFixed(1) : "-"}</td>
                      <td>{r.deltaCe ? r.deltaCe.toFixed(2) : "-"}</td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <button
                            onClick={() => onOpenOptionChart?.({ underlying: uSym, expiry: isoExp, strike: r.strike, option_type: "CE" })}
                            style={{ border: "1px solid #FED7AA", background: "#FFFBF6", color: "#111114", fontWeight: 800, fontSize: 11, borderRadius: 5, padding: "1px 6px", cursor: "pointer" }}
                            title={`Open chart for ${uSym} ${r.strike} CE`}
                          >
                            {r.ceLtp.toFixed(1)} 📈
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(ceSym, exch, "BUY")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #059669", background: "rgba(5,150,105,0.1)", color: "#059669", cursor: "pointer", fontWeight: 700 }}
                          >
                            B
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(ceSym, exch, "SELL")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #DC2626", background: "rgba(220,38,38,0.1)", color: "#DC2626", cursor: "pointer", fontWeight: 700 }}
                          >
                            S
                          </button>
                        </div>
                      </td>
                      <td style={{ textAlign: "center", fontWeight: 800, background: isAtm ? "#FED7AA" : "#FFFBF6", color: "#111114" }}>
                        {r.strike}
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <button
                            onClick={() => onOpenOptionChart?.({ underlying: uSym, expiry: isoExp, strike: r.strike, option_type: "PE" })}
                            style={{ border: "1px solid #FED7AA", background: "#FFFBF6", color: "#111114", fontWeight: 800, fontSize: 11, borderRadius: 5, padding: "1px 6px", cursor: "pointer" }}
                            title={`Open chart for ${uSym} ${r.strike} PE`}
                          >
                            {r.peLtp.toFixed(1)} 📈
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(peSym, exch, "BUY")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #059669", background: "rgba(5,150,105,0.1)", color: "#059669", cursor: "pointer", fontWeight: 700 }}
                          >
                            B
                          </button>
                          <button
                            onClick={() => onPickStrikeOrder(peSym, exch, "SELL")}
                            style={{ padding: "1px 5px", fontSize: 10, borderRadius: 4, border: "1px solid #DC2626", background: "rgba(220,38,38,0.1)", color: "#DC2626", cursor: "pointer", fontWeight: 700 }}
                          >
                            S
                          </button>
                        </div>
                      </td>
                      <td style={{ color: "#DC2626" }}>{r.peOiLakh}L</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * 4. POSITIONS · ORDERBOOK · TRADEBOOK · HOLDINGS · GTT POP-OUT
 * -------------------------------------------------------------------------- */
type BookTab = "pending" | "executed" | "positionbook" | "orderbook" | "tradebook" | "holdings" | "gttorderbook" | "audit";

export function PortfolioBooksPopout({
  oaStatus,
  forcedTab,
  embedded = false,
  onClose,
}: {
  oaStatus: OpenAlgoStatus | null;
  forcedTab?: BookTab;
  embedded?: boolean;
  onClose: () => void;
}) {
  const [localTab, setLocalTab] = useState<BookTab>("positionbook");
  const tab = forcedTab || localTab;
  const setTab = (next: BookTab) => setLocalTab(next);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [fundsSummary, setFundsSummary] = useState<string>("");
  const [err, setErr] = useState("");

  async function loadBook(book: BookTab) {
    setErr("");
    if (book === "audit") {
      try {
        const res = await execApi.audit();
        setRows(
          res.audit.slice(0, 40).map((a) => ({
            mode: a.mode,
            symbol: a.payload?.symbol ?? a.payload?.underlying ?? a.payload?.action ?? "-",
            side: a.payload?.side ?? a.payload?.action ?? "-",
            qty: a.payload?.quantity ?? "-",
            status: a.response?.status ?? a.response?.orderid ?? a.response?.http_status ?? "-",
            time: a.created_at?.slice(11, 19) ?? "-",
          }))
        );
      } catch (e: unknown) {
        setErr(e instanceof Error ? e.message : "Failed to load unified audit log");
      }
      return;
    }
    if (!oaStatus?.apikey_configured) {
      setRows([]);
      setErr("Link OpenAlgo API key in Broker Hub for live Upstox/Sandbox books, or check Unified Audit.");
      return;
    }
    try {
      const apiBook =
        book === "pending" || book === "executed" ? "orderbook" : book;
      const [res, funds] = await Promise.all([
        oaApi.read<{ status: string; data?: Array<Record<string, unknown>> | { holdings?: Array<Record<string, unknown>>; orders?: Array<Record<string, unknown>> }; message?: string }>(apiBook, {}),
        oaApi.read<{ data?: Record<string, unknown> }>("funds", {}).catch(() => ({ data: undefined })),
      ]);
      if (funds.data) {
        setFundsSummary(`Cash: ₹${funds.data.availablecash ?? "-"} · Used Margin: ₹${funds.data.utiliseddebits ?? 0}`);
      }
      let extracted: Array<Record<string, unknown>> = [];
      if (Array.isArray(res.data)) extracted = res.data;
      else if (res.data && Array.isArray(res.data.orders)) extracted = res.data.orders;
      else if (res.data && Array.isArray(res.data.holdings)) extracted = res.data.holdings;

      if (book === "pending") {
        extracted = extracted.filter((r) => {
          const st = String(r.order_status ?? r.status ?? "").toLowerCase();
          return st.includes("open") || st.includes("pending") || st.includes("trigger") || st.includes("after");
        });
      } else if (book === "executed") {
        const execOrders = extracted.filter((r) => {
          const st = String(r.order_status ?? r.status ?? "").toLowerCase();
          return st.includes("complete") || st.includes("executed") || st.includes("filled") || st.includes("reject") || st.includes("cancel");
        });
        if (execOrders.length > 0) {
          extracted = execOrders;
        } else {
          const tb = await oaApi.read<{ data?: Array<Record<string, unknown>> }>("tradebook", {}).catch(() => ({ data: [] }));
          extracted = Array.isArray(tb.data) ? tb.data : [];
        }
      }
      setRows(extracted);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed to load book");
    }
  }

  async function cancelRow(row: Record<string, unknown>) {
    const orderid = String(row.orderid ?? row.id ?? "");
    if (!orderid) return;
    await oaApi.execute(tab === "gttorderbook" ? "cancelgttorder" : "cancelorder", {
      strategy: "IndianMT_Web",
      orderid,
    }).catch(() => { });
    loadBook(tab);
  }

  useEffect(() => {
    loadBook(tab);
  }, [tab, oaStatus?.apikey_configured]);

  const tabLabels: Record<BookTab, string> = {
    pending: "Pending Orders",
    executed: "Executed Orders",
    positionbook: "Positions",
    orderbook: "All Orders",
    tradebook: "TradeBook",
    holdings: "Holdings",
    gttorderbook: "GTT Orders",
    audit: "Unified Audit",
  };

  return (
    <div style={embedded ? { display: "grid", gap: 10 } : { ...LIGHT_CARD, borderColor: "#F97316", display: "grid", gap: 10 }}>
      {!embedded && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <TrendingUp size={15} color="#EA580C" />
            <strong style={{ fontSize: 13.5 }}>Live Account Books &amp; Funds</strong>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn" style={{ padding: "3px 8px" }} onClick={() => loadBook(tab)}>Refresh</button>
            <button className="btn" style={{ padding: "3px 8px" }} onClick={onClose}>Close</button>
          </div>
        </div>
      )}

      {fundsSummary && (
        <div className="mono" style={{ ...LIGHT_SUBCARD, fontSize: 11, color: "#065F46", borderColor: "#A7F3D0", background: "#ECFDF5", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span>{fundsSummary}</span>
          {embedded && <button className="btn" style={{ padding: "2px 7px", fontSize: 10.5 }} onClick={() => loadBook(tab)}>Refresh</button>}
        </div>
      )}

      {!forcedTab && (
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {(Object.keys(tabLabels) as Array<BookTab>).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: "1px solid #EFE3D4",
                background: tab === t ? "#EA580C" : "#FFFBF6",
                color: tab === t ? "#FFFFFF" : "#111114",
                fontSize: 11,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {tabLabels[t]}
            </button>
          ))}
        </div>
      )}

      {err ? (
        <div style={{ ...LIGHT_SUBCARD, fontSize: 11.5, color: "#9A3412" }}>{err}</div>
      ) : rows.length === 0 ? (
        <div style={{ ...LIGHT_SUBCARD, fontSize: 11.5, color: "#6B7280" }}>No rows in {tabLabels[tab]} right now.</div>
      ) : (
        <div style={{ maxHeight: embedded ? 420 : 220, overflow: "auto" }}>
          <table className="grid mono" style={{ fontSize: 11 }}>
            <thead>
              <tr>
                {Object.keys(rows[0]).slice(0, 6).map((col) => (
                  <th key={col}>{col}</th>
                ))}
                {(tab === "orderbook" || tab === "pending" || tab === "gttorderbook") && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 30).map((r, i) => (
                <tr key={i}>
                  {Object.keys(rows[0]).slice(0, 6).map((col) => (
                    <td key={col}>{String(r[col] ?? "-")}</td>
                  ))}
                  {(tab === "orderbook" || tab === "pending" || tab === "gttorderbook") && (
                    <td>
                      <button className="btn btn-danger" style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => cancelRow(r)}>Cancel</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * 5. ALL OPENALGO FEATURES & ANALYTICS SUITE LAUNCHER POP-OUT (IN-APP)
 * -------------------------------------------------------------------------- */
/* --------------------------------------------------------------------------
 * 5. GROUPED OPENALGO SUITE EXPLORER (GROUP -> TOOLS + HOW-TO-USE -> LAUNCH)
 * -------------------------------------------------------------------------- */
interface OaGroupMeta {
  id: string;
  title: string;
  subtitle: string;
  howToUse: string;
  routes: string[];
}

const OA_TOOL_GROUPS: OaGroupMeta[] = [
  {
    id: "charts_exec",
    title: "1. Charting & Fast Execution Terminals",
    subtitle: "OpenScript charts (102+ indicators), 1-click index scalping, semi-auto approval, aur ₹1 Cr Sandbox practice.",
    howToUse: "Chart Trading me indicator add karke chart par right-click/order lagayein, ya Sandbox me bina real risk strategy test karein.",
    routes: ["/trading", "/scalping", "/action-center", "/sandbox", "/sandbox/mypnl", "/sandbox/calculator", "/sandbox/commissions", "/analyzer", "/pnl-tracker", "/leverage"],
  },
  {
    id: "options_vol",
    title: "2. Options Analytics, Greeks & Payoff",
    subtitle: "Live Option Chain, GEX, Gamma Density, 3D Vol Surface, IV Smile, OI Tracker, Max Pain, Straddles & Payoff Builder.",
    howToUse: "Underlying (NIFTY/BANKNIFTY) aur expiry choose karke OI walls, Gamma flip levels aur payoff break-evens inspect karein.",
    routes: ["/optionchain", "/gex", "/strikeprofile", "/gammadensity", "/volsurface", "/ivsmile", "/ivchart", "/oitracker", "/oirange", "/oiprofile", "/maxpain", "/straddle", "/straddlepnl", "/arbitrage", "/strategybuilder", "/strategybuilder/portfolio"],
  },
  {
    id: "algo_ai",
    title: "3. Algo Automation, Flow & AI Agents",
    subtitle: "Drag-and-drop Flow workflows, Python Strategy Host, Multi-Leg RMS, Chartink / TradingView webhooks & OpenAlgo AI.",
    howToUse: "Flow me nodes connect karke rule banayein, ya TradingView/Chartink se JSON copy karke webhook alerts auto-execute karein.",
    routes: ["/flow", "/python", "/strategy", "/chartink", "/platforms", "/tradingview", "/gocharting", "/agent"],
  },
  {
    id: "hist_port",
    title: "4. Historify Vault & Portfolio Backtests",
    subtitle: "OpenAlgo Historify symbol scheduler, weighted Portfolio & SIP backtester, concentration grading & Sector RRG.",
    howToUse: "Portfolio/SIP Backtester me stocks & allocation weights daalkar historical equity curve, drawdown aur XIRR compare karein.",
    routes: ["/historify", "/historify/charts", "/portfolio-backtester", "/sip-backtester", "/portfolio-analyzer", "/sector-rotation"],
  },
  {
    id: "brokers_ops",
    title: "5. Brokers, Books, Alerts & System Telemetry",
    subtitle: "Dashboard, 39 broker plugins, API keys, Master Contracts, Positions/Orders/Holdings, Telegram/WhatsApp, Logs & Playground.",
    howToUse: "Yahan se broker session check karein, Telegram/WhatsApp alerts pair karein, aur API Playground se live REST v1 test karein.",
    routes: ["/dashboard", "/broker", "/setup", "/login", "/broker/config", "/master-contract", "/apikey", "/positions", "/orderbook", "/tradebook", "/holdings", "/profile", "/search/token", "/alerts", "/telegram", "/whatsapp", "/admin", "/admin/freeze", "/admin/holidays", "/admin/diagnostics", "/logs", "/health", "/playground", "/websocket/test"],
  },
];

export function OpenAlgoSuitePopout({
  onOpenInApp,
  onClose,
}: {
  onOpenInApp: (route: string, title?: string) => void;
  onClose: () => void;
}) {
  const [features, setFeatures] = useState<OpenAlgoFeature[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    oaApi.features().then((r) => setFeatures(r.features)).catch(() => { });
  }, []);

  const selectedGroup = OA_TOOL_GROUPS.find((g) => g.id === selectedGroupId) || null;
  const query = q.trim().toLowerCase();

  const groupTools = selectedGroup
    ? features.filter((f) => selectedGroup.routes.includes(f.route))
    : query
      ? features.filter(
        (f) =>
          f.name.toLowerCase().includes(query) ||
          f.desc.toLowerCase().includes(query) ||
          f.route.toLowerCase().includes(query)
      )
      : [];

  return (
    <div style={{ ...LIGHT_CARD, borderColor: "#F97316", display: "flex", flexDirection: "column", gap: 10, height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <CheckCircle2 size={16} color="#059669" />
          <strong style={{ fontSize: 14 }}>
            {selectedGroup ? selectedGroup.title : `OpenAlgo Suites (${OA_TOOL_GROUPS.length} Clean Groups · ${features.length} Tools)`}
          </strong>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {selectedGroup && (
            <button className="btn" style={{ padding: "3px 9px", fontSize: 11, borderColor: "#F97316", background: "#FFF7ED", color: "#9A3412" }} onClick={() => setSelectedGroupId(null)}>
              All 5 Groups
            </button>
          )}
          <button className="btn" style={{ padding: "3px 8px" }} onClick={onClose}>Close</button>
        </div>
      </div>

      {/* Quick Filter Input */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 8, padding: "5px 10px", flexShrink: 0 }}>
        <Search size={13} color="#6B7280" />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (e.target.value.trim()) setSelectedGroupId(null);
          }}
          placeholder="Search tool by name or purpose (e.g. GEX, Flow, Scalping, SIP, Webhook)..."
          style={{ border: "none", background: "transparent", outline: "none", fontSize: 12, width: "100%", color: "#111114" }}
        />
      </div>

      {/* Step 1: 5 Logical Group Cards OR Step 2: Tools Inside Selected Group / Search */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "grid", gap: 8, alignContent: "start" }}>
        {!selectedGroup && !query ? (
          OA_TOOL_GROUPS.map((grp) => {
            const cnt = features.filter((f) => grp.routes.includes(f.route)).length || grp.routes.length;
            return (
              <button
                key={grp.id}
                onClick={() => setSelectedGroupId(grp.id)}
                style={{
                  textAlign: "left",
                  ...LIGHT_SUBCARD,
                  background: "#FFFFFF",
                  borderColor: "#EFE3D4",
                  cursor: "pointer",
                  display: "grid",
                  gap: 5,
                  padding: 12,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong style={{ fontSize: 13, color: "#111114" }}>{grp.title}</strong>
                  <span className="mono" style={{ fontSize: 10.5, padding: "2px 8px", borderRadius: 6, background: "#FFF7ED", border: "1px solid #FED7AA", color: "#EA580C", fontWeight: 700 }}>
                    {cnt} Tools →
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: "#374151" }}>{grp.subtitle}</div>
                <div style={{ fontSize: 11, color: "#9A3412", background: "#FFFBF6", padding: "4px 8px", borderRadius: 6, border: "1px solid #F4EDE4" }}>
                  <strong>Use guide:</strong> {grp.howToUse}
                </div>
              </button>
            );
          })
        ) : (
          <>
            {selectedGroup && (
              <div style={{ fontSize: 11.5, color: "#9A3412", background: "#FFF7ED", padding: "7px 10px", borderRadius: 8, border: "1px solid #FED7AA" }}>
                <strong>Guide:</strong> {selectedGroup.howToUse}
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {groupTools.map((f) => (
                <button
                  key={f.route + f.name}
                  onClick={() => onOpenInApp(f.route, f.name)}
                  style={{
                    textAlign: "left",
                    ...LIGHT_SUBCARD,
                    background: "#FFFFFF",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    gap: 5,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center", gap: 6 }}>
                    <strong style={{ fontSize: 12, color: "#111114" }}>{f.name}</strong>
                    <span className="mono" style={{ fontSize: 10, color: "#EA580C", fontWeight: 700, flexShrink: 0 }}>Open →</span>
                  </div>
                  <div style={{ fontSize: 11, color: "#4B5563", lineHeight: 1.35 }}>{f.desc}</div>
                  <div className="mono" style={{ fontSize: 10, color: "#EA580C" }}>{f.route}</div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------
 * 6. SEAMLESS IN-APP OPENALGO WORKSPACE (NO EXTERNAL WINDOWS, WHITE + ORANGE)
 * -------------------------------------------------------------------------- */
const QUICK_OA_TABS: Array<{ route: string; label: string }> = [
  { route: "/dashboard", label: "Dashboard" },
  { route: "/trading", label: "OpenScript Charts" },
  { route: "/scalping", label: "Scalping" },
  { route: "/flow", label: "Flow Builder" },
  { route: "/python", label: "Python Host" },
  { route: "/strategy", label: "Strategy RMS" },
  { route: "/strategybuilder", label: "Payoff Builder" },
  { route: "/gex", label: "GEX" },
  { route: "/strikeprofile", label: "Strike Profile" },
  { route: "/gammadensity", label: "Gamma Density" },
  { route: "/volsurface", label: "Vol Surface" },
  { route: "/ivsmile", label: "IV Smile" },
  { route: "/ivchart", label: "IV Chart" },
  { route: "/oitracker", label: "OI Tracker" },
  { route: "/maxpain", label: "Max Pain" },
  { route: "/straddle", label: "Straddle" },
  { route: "/straddlepnl", label: "Straddle PnL" },
  { route: "/arbitrage", label: "Arbitrage" },
  { route: "/portfolio-backtester", label: "Portfolio Bt" },
  { route: "/sip-backtester", label: "SIP Bt" },
  { route: "/sector-rotation", label: "Sector RRG" },
  { route: "/historify", label: "Historify" },
  { route: "/sandbox", label: "1Cr Sandbox" },
  { route: "/action-center", label: "Action Center" },
  { route: "/alerts", label: "Alerts/TG/WA" },
  { route: "/admin", label: "Admin/Logs" },
  { route: "/broker", label: "Brokers (39)" },
  { route: "/setup", label: "Setup" },
];

export function OpenAlgoWorkspacePopout({
  route,
  title,
  fullCanvas,
  tabs,
  onSelectRoute,
  onToggleFullCanvas,
  onShowAllTools,
  onBackToWorkstation,
  onClose,
}: {
  route: string;
  title?: string;
  fullCanvas: boolean;
  tabs?: Array<{ route: string; label: string }>;
  onSelectRoute: (route: string, title?: string) => void;
  onToggleFullCanvas: () => void;
  onShowAllTools: () => void;
  onBackToWorkstation?: () => void;
  onClose: () => void;
}) {
  const [reloadNonce, setReloadNonce] = useState(0);
  const sep = route.includes("?") ? "&" : "?";
  const frameSrc = `/openalgo-ui${route}${sep}embed=1&r=${reloadNonce}`;
  const tabList = tabs && tabs.length > 0 ? tabs : QUICK_OA_TABS;

  return (
    <div
      style={{
        ...LIGHT_CARD,
        borderColor: fullCanvas ? "#EFE3D4" : "#EA580C",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        height: fullCanvas ? "100%" : 540,
        minHeight: fullCanvas ? 0 : 460,
        flex: fullCanvas ? 1 : undefined,
        padding: fullCanvas ? 10 : 10,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="mono" style={{ padding: "2px 7px", borderRadius: 6, background: "#EA580C", color: "#FFFFFF", fontSize: 10.5, fontWeight: 800 }}>
            OPENALGO SUITE
          </span>
          <strong style={{ fontSize: 13.5, color: "#111114" }}>{title || route}</strong>
          <span className="mono" style={{ fontSize: 10.5, color: "#6B7280" }}>{route}</span>
        </div>

        <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
          {onBackToWorkstation && (
            <button className="btn" style={{ padding: "3px 9px", fontSize: 11, borderColor: "#F97316", background: "#FFF7ED", color: "#9A3412" }} onClick={onBackToWorkstation}>
              Vault &amp; Backtest Canvas
            </button>
          )}
          <button className="btn" style={{ padding: "3px 8px", fontSize: 11 }} onClick={onShowAllTools}>
            All 64 Tools
          </button>
          <button className="btn" style={{ padding: "3px 7px" }} onClick={() => setReloadNonce((n) => n + 1)} title="Reload Module">
            <RefreshCw size={12} />
          </button>
          {!onBackToWorkstation && (
            <button className="btn" style={{ padding: "3px 8px", fontSize: 11 }} onClick={onToggleFullCanvas}>
              {fullCanvas ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              {fullCanvas ? "Split View" : "Full Width"}
            </button>
          )}
          <button className="btn" style={{ padding: "3px 7px" }} onClick={onClose} title="Close OpenAlgo View">
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Suite Module Navigation Strip */}
      <div style={{ display: "flex", gap: 5, overflowX: "auto", paddingBottom: 6, borderBottom: "1px solid #EFE3D4", flexShrink: 0 }}>
        {tabList.map((t) => {
          const active = route === t.route;
          return (
            <button
              key={t.route}
              onClick={() => onSelectRoute(t.route, t.label)}
              style={{
                padding: "4px 9px",
                borderRadius: 7,
                border: active ? "1px solid #EA580C" : "1px solid #EFE3D4",
                background: active ? "#EA580C" : "#FFFBF6",
                color: active ? "#FFFFFF" : "#111114",
                fontSize: 11,
                fontWeight: 600,
                cursor: "pointer",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <iframe
        key={frameSrc}
        src={frameSrc}
        title={title || "OpenAlgo In-App Workspace"}
        style={{
          flex: 1,
          width: "100%",
          minHeight: 0,
          border: "1px solid #EFE3D4",
          borderRadius: 8,
          background: "#FFFBF6",
        }}
      />
    </div>
  );
}
