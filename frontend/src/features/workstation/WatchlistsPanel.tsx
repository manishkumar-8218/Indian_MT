import { useEffect, useState } from "react";
import { LineChart, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import {
  apiFetch,
  syncApi,
  watchlistsApi,
  type WatchlistItem,
  type WatchlistRecord,
} from "../../shared/api";

const INDEX_SYMBOLS = new Set(["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY", "MIDCPNIFTY", "INDIAVIX", "BANKEX"]);

export function WatchlistsPanel({
  activeSymbol,
  onSelectSymbol,
  onOrderSymbol,
  onVaultUpdated,
  onClose,
}: {
  activeSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onOrderSymbol: (symbol: string, exchange: string, action: "BUY" | "SELL") => void;
  onVaultUpdated: () => void;
  onClose: () => void;
}) {
  const [watchlists, setWatchlists] = useState<WatchlistRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [newListName, setNewListName] = useState("");
  const [showNewForm, setShowNewForm] = useState(false);

  const [addInput, setAddInput] = useState("");
  const [suggestions, setSuggestions] = useState<Array<{ symbol: string; segment: string; exchange: string }>>([]);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [liveSyncOn, setLiveSyncOn] = useState(false);
  const [liveLastRun, setLiveLastRun] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function loadAll() {
    try {
      const [wlRes, liveRes] = await Promise.all([
        watchlistsApi.list(),
        syncApi.liveStatus().catch(() => ({ enabled: false, last_run_at: null })),
      ]);
      setWatchlists(wlRes.watchlists);
      if (wlRes.watchlists.length && !selectedId) {
        setSelectedId(wlRes.watchlists[0].id);
      }
      setLiveSyncOn(Boolean(liveRes.enabled));
      setLiveLastRun(liveRes.last_run_at || null);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    const q = addInput.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(() => {
      apiFetch<{ symbols: Array<{ symbol: string; segment: string; exchange: string }> }>(
        `/market/search?q=${encodeURIComponent(q)}`
      )
        .then((r) => setSuggestions(r.symbols || []))
        .catch(() => {});
    }, 180);
    return () => clearTimeout(t);
  }, [addInput]);

  const activeWl = watchlists.find((w) => w.id === selectedId) || watchlists[0] || null;

  async function createWatchlist() {
    const name = newListName.trim();
    if (!name) return;
    const res = await watchlistsApi.save({
      name,
      items: [{ symbol: "NIFTY", exchange: "NSE", asset_class: "INDEX" }],
    });
    setWatchlists((prev) => [...prev, res.watchlist]);
    setSelectedId(res.watchlist.id);
    setNewListName("");
    setShowNewForm(false);
  }

  async function deleteCurrentWatchlist() {
    if (!activeWl || watchlists.length <= 1) return;
    await watchlistsApi.remove(activeWl.id);
    const remaining = watchlists.filter((w) => w.id !== activeWl.id);
    setWatchlists(remaining);
    setSelectedId(remaining[0]?.id || "");
  }

  async function addSymbolToWatchlist(rawSym: string, exchHint?: string, segHint?: string) {
    if (!activeWl) return;
    const sym = rawSym.trim().toUpperCase();
    if (!sym) return;
    if (activeWl.items.some((i) => i.symbol.toUpperCase() === sym)) {
      setAddInput("");
      setSuggestions([]);
      return;
    }
    const isIdx = INDEX_SYMBOLS.has(sym) || Boolean(segHint?.includes("INDEX"));
    const item: WatchlistItem = {
      symbol: sym,
      exchange: exchHint || (sym === "SENSEX" || sym === "BANKEX" ? "BSE" : "NSE"),
      asset_class: isIdx ? "INDEX" : "EQ",
    };
    const updatedItems = [...activeWl.items, item];
    const saved = await watchlistsApi.save({
      id: activeWl.id,
      name: activeWl.name,
      items: updatedItems,
      auto_sync: activeWl.auto_sync,
    });
    setWatchlists((prev) => prev.map((w) => (w.id === saved.watchlist.id ? saved.watchlist : w)));
    setAddInput("");
    setSuggestions([]);
  }

  async function removeSymbol(sym: string) {
    if (!activeWl) return;
    const saved = await watchlistsApi.save({
      id: activeWl.id,
      name: activeWl.name,
      items: activeWl.items.filter((i) => i.symbol !== sym),
      auto_sync: activeWl.auto_sync,
    });
    setWatchlists((prev) => prev.map((w) => (w.id === saved.watchlist.id ? saved.watchlist : w)));
  }

  async function syncSingle(it: WatchlistItem) {
    setSyncing(it.symbol);
    setStatusMsg(null);
    try {
      const res = await syncApi.syncSymbol({
        symbol: it.symbol,
        asset_class: it.asset_class,
        exchange: it.exchange,
        include_daily: true,
        include_intraday_1m: true,
        include_live_today: true,
      });
      const r0 = res.synced?.[0];
      setStatusMsg(`Synced ${it.symbol} -> ${r0?.rows_merged ?? 0} candles updated in ZSTD Parquet Vault.`);
      onVaultUpdated();
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : `Sync failed for ${it.symbol}`);
    } finally {
      setSyncing(null);
    }
  }

  async function syncWholeWatchlist() {
    if (!activeWl) return;
    setSyncing("ALL");
    setStatusMsg(null);
    try {
      const res = await watchlistsApi.sync(activeWl.id);
      const okCount = res.results.filter((r) => !r.error).length;
      setStatusMsg(`Watchlist '${activeWl.name}' synced (${okCount}/${res.results.length} stocks updated in Parquet Vault).`);
      onVaultUpdated();
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "Watchlist sync failed");
    } finally {
      setSyncing(null);
    }
  }

  async function toggleLiveMarketSync() {
    if (!activeWl) return;
    try {
      const next = !liveSyncOn;
      await syncApi.toggleLive({
        enabled: next,
        interval_sec: 60,
        items: activeWl.items,
      });
      setLiveSyncOn(next);
      setStatusMsg(next ? "Live Market Auto-Sync ON (updates Vault 1m Parquet every 60s)." : "Live Market Auto-Sync stopped.");
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "Toggle Upstox data adapter ON in Brokers first.");
    }
  }

  return (
    <div
      className="panel"
      style={{
        padding: 14,
        borderColor: "#F97316",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        height: "100%",
        minHeight: 0,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div>
          <strong style={{ fontSize: 14 }}>Watchlists &amp; Daily/Live Vault Sync</strong>
          <div style={{ fontSize: 11, color: "#6B7280" }}>
            Multiple watchlists banayein aur 1-click me Upstox data ko Parquet Vault me update rakhein.
          </div>
        </div>
        <button className="btn" style={{ padding: "3px 8px" }} onClick={onClose}>
          <X size={13} />
        </button>
      </div>

      {/* Watchlist Tabs + Create */}
      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
        {watchlists.map((w) => {
          const active = activeWl?.id === w.id;
          return (
            <button
              key={w.id}
              onClick={() => setSelectedId(w.id)}
              style={{
                padding: "4px 10px",
                borderRadius: 7,
                border: active ? "1px solid #EA580C" : "1px solid #EFE3D4",
                background: active ? "#EA580C" : "#FFFBF6",
                color: active ? "#FFFFFF" : "#111114",
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {w.name} ({w.items.length})
            </button>
          );
        })}
        <button className="btn" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => setShowNewForm((v) => !v)}>
          <Plus size={12} /> New List
        </button>
        {watchlists.length > 1 && activeWl && (
          <button className="btn" style={{ padding: "4px 7px", color: "#DC2626" }} onClick={deleteCurrentWatchlist} title="Delete selected watchlist">
            <Trash2 size={12} />
          </button>
        )}
      </div>

      {showNewForm && (
        <div style={{ display: "flex", gap: 6 }}>
          <input
            className="input"
            style={{ flex: 1 }}
            value={newListName}
            onChange={(e) => setNewListName(e.target.value)}
            placeholder="Watchlist name (e.g. Bank Stocks, Intraday Setup)..."
          />
          <button className="btn btn-primary" onClick={createWatchlist}>Create</button>
        </div>
      )}

      {/* Add Symbol Box */}
      <div style={{ position: "relative" }}>
        <div style={{ display: "flex", gap: 6 }}>
          <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 6, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 8, padding: "4px 9px" }}>
            <Search size={13} color="#6B7280" />
            <input
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && addInput.trim()) addSymbolToWatchlist(addInput);
              }}
              placeholder="Add stock/index to this watchlist (e.g. TATAMOTORS, INFY)..."
              style={{ border: "none", background: "transparent", outline: "none", width: "100%", fontSize: 12 }}
            />
          </div>
          <button className="btn btn-primary" onClick={() => addSymbolToWatchlist(addInput)} disabled={!addInput.trim()}>
            <Plus size={13} /> Add
          </button>
        </div>
        {suggestions.length > 0 && (
          <div style={{ position: "absolute", top: 36, left: 0, right: 75, background: "#FFFFFF", border: "1px solid #F97316", borderRadius: 8, boxShadow: "0 10px 24px rgba(0,0,0,0.12)", zIndex: 40, maxHeight: 160, overflowY: "auto" }}>
            {suggestions.map((s) => (
              <button
                key={s.symbol + s.segment}
                onClick={() => addSymbolToWatchlist(s.symbol, s.exchange, s.segment)}
                style={{ width: "100%", textAlign: "left", padding: "6px 10px", border: "none", borderBottom: "1px solid #F4EDE4", background: "#FFFFFF", cursor: "pointer", display: "flex", justifyContent: "space-between", fontSize: 12 }}
              >
                <strong>{s.symbol}</strong>
                <span className="mono" style={{ fontSize: 10.5, color: "#EA580C" }}>{s.segment}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Sync Controls Strip */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "8px 10px", borderRadius: 8, background: "#FFF7ED", border: "1px solid #FED7AA" }}>
        <button className="btn btn-primary" style={{ padding: "5px 10px", fontSize: 11.5 }} onClick={syncWholeWatchlist} disabled={syncing !== null}>
          <RefreshCw size={12} /> {syncing === "ALL" ? "Updating Vault..." : "Sync Watchlist (Daily + Today)"}
        </button>
        <button
          className="btn"
          style={{
            padding: "5px 10px",
            fontSize: 11.5,
            borderColor: liveSyncOn ? "#059669" : "#EFE3D4",
            background: liveSyncOn ? "#ECFDF5" : "#FFFFFF",
            color: liveSyncOn ? "#065F46" : "#111114",
          }}
          onClick={toggleLiveMarketSync}
        >
          {liveSyncOn ? "Live Auto-Sync: ON (60s)" : "Auto-Sync Live Market: OFF"}
        </button>
      </div>

      {statusMsg && (
        <div className="mono" style={{ padding: "6px 9px", borderRadius: 6, background: "#ECFDF5", border: "1px solid #A7F3D0", fontSize: 11, color: "#065F46" }}>
          {statusMsg}
          {liveLastRun ? ` · Last auto-sync: ${liveLastRun.slice(11, 19)}` : ""}
        </div>
      )}

      {/* Watchlist Table */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        <table className="grid mono" style={{ fontSize: 11.5 }}>
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Type</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(activeWl?.items || []).map((it) => {
              const isCurr = activeSymbol === it.symbol;
              const orderExch = it.asset_class === "INDEX" ? `${it.exchange}_INDEX` : it.exchange;
              return (
                <tr key={it.symbol} style={{ background: isCurr ? "#FFF7ED" : "#FFFFFF" }}>
                  <td>
                    <button
                      onClick={() => onSelectSymbol(it.symbol)}
                      style={{ border: "none", background: "transparent", cursor: "pointer", fontWeight: 800, color: isCurr ? "#EA580C" : "#111114", fontSize: 12, padding: 0 }}
                    >
                      {it.symbol}
                    </button>
                  </td>
                  <td style={{ fontSize: 10.5, color: "#6B7280" }}>{it.exchange} · {it.asset_class}</td>
                  <td>
                    <div style={{ display: "flex", gap: 4, justifyContent: "flex-end" }}>
                      <button className="btn" style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => onSelectSymbol(it.symbol)} title="Load Chart">
                        <LineChart size={11} /> Chart
                      </button>
                      <button className="btn" style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => syncSingle(it)} disabled={syncing !== null} title="Sync Parquet Data">
                        {syncing === it.symbol ? "..." : "Sync"}
                      </button>
                      <button
                        style={{ padding: "2px 6px", fontSize: 10, borderRadius: 4, border: "1px solid #059669", background: "rgba(5,150,105,0.1)", color: "#059669", fontWeight: 700, cursor: "pointer" }}
                        onClick={() => onOrderSymbol(it.symbol, orderExch, "BUY")}
                      >
                        B
                      </button>
                      <button
                        style={{ padding: "2px 6px", fontSize: 10, borderRadius: 4, border: "1px solid #DC2626", background: "rgba(220,38,38,0.1)", color: "#DC2626", fontWeight: 700, cursor: "pointer" }}
                        onClick={() => onOrderSymbol(it.symbol, orderExch, "SELL")}
                      >
                        S
                      </button>
                      <button className="btn" style={{ padding: "2px 5px", fontSize: 10, color: "#6B7280" }} onClick={() => removeSymbol(it.symbol)}>
                        ×
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
