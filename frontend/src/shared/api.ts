export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`/api/v1${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!resp.ok) {
    const text = await resp.text();
    if (resp.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new CustomEvent("imt:auth-required"));
    }
    throw new Error(text || `HTTP ${resp.status}`);
  }
  return resp.json() as Promise<T>;
}

export const authApi = {
  status: () => apiFetch<{ configured: boolean; authenticated: boolean }>("/auth/status"),
  setup: (username: string, password: string) => apiFetch<{ ok: boolean; authenticated: boolean; username: string }>("/auth/setup", { method: "POST", body: JSON.stringify({ username, password }) }),
  login: (username: string, password: string) => apiFetch<{ ok: boolean; authenticated: boolean; username: string }>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => apiFetch<{ ok: boolean; authenticated: boolean }>("/auth/logout", { method: "POST" }),
};

export interface BrokerProfile {
  id: string;
  provider: string;
  label: string;
  is_active_data: boolean;
  is_active_exec: boolean;
  auth_status: string;
  credentials_present?: boolean;
  is_connected?: boolean;
  capabilities: {
    supports_expired_options?: boolean;
    supports_rolling_options?: boolean;
    supports_orders?: boolean;
    display_name?: string;
    required_fields?: string[];
  };
}

export interface DailyBreakdownRow {
  date: string;
  expiry: string;
  is_expiry_day: boolean;
  open_spot_paise?: number;
  close_spot_paise?: number;
  trades: number;
  gross_paise: number;
  charges_paise: number;
  net_paise: number;
  max_profit_paise: number;
  max_loss_paise: number;
  exit_reasons: string[];
}

export interface BacktestTradeRow {
  strategy_id: string;
  leg_id: string;
  side: "BUY" | "SELL";
  option_type: "CE" | "PE";
  strike_paise: number;
  expiry: string;
  qty: number;
  entry_ts_us: number;
  exit_ts_us: number;
  entry_time_ist?: string;
  exit_time_ist?: string;
  entry_spot_paise?: number;
  exit_spot_paise?: number;
  entry_paise: number;
  exit_paise: number;
  gross_paise: number;
  charges_paise: number;
  net_paise: number;
  max_profit_paise?: number;
  max_profit_time_ist?: string;
  max_loss_paise?: number;
  max_loss_time_ist?: string;
  entry_reason: string;
  exit_reason: string;
  trigger_note?: string;
}

export interface BacktestRunResponse {
  run_id: string;
  id?: string;
  dag_id?: string | null;
  created_at?: string;
  duration_ms: number;
  snapshot?: Record<string, unknown>;
  metrics: {
    total_trades: number;
    wins: number;
    losses: number;
    win_rate_pct: number;
    gross_paise: number;
    total_charges_paise: number;
    net_paise: number;
    profit_factor: number;
    max_drawdown_paise: number;
    return_to_dd_ratio?: number;
    expectancy_paise?: number;
    avg_win_paise?: number;
    avg_loss_paise?: number;
    max_win_streak?: number;
    max_loss_streak?: number;
    sharpe_ratio?: number;
    sortino_ratio?: number;
    total_days?: number;
    win_days?: number;
    loss_days?: number;
    day_win_rate_pct?: number;
    best_day_paise?: number;
    worst_day_paise?: number;
    avg_day_paise?: number;
    daily_breakdown?: DailyBreakdownRow[];
  };
  trades: BacktestTradeRow[];
  equity: Array<{ ts_utc_us: number; net_paise: number }>;
}

export const backtestApi = {
  optionsCoverage: () =>
    apiFetch<{ underlyings: Record<string, { expiries: number; rows: number; min_date: string; max_date: string }> }>("/backtests/options-coverage"),
  listRuns: () =>
    apiFetch<{ runs: Array<{ id: string; dag_id: string | null; metrics: BacktestRunResponse["metrics"]; duration_ms: number; created_at: string }> }>("/backtests"),
  getRun: (runId: string) => apiFetch<BacktestRunResponse>(`/backtests/${encodeURIComponent(runId)}`),
  run: (body: Record<string, unknown>) =>
    apiFetch<BacktestRunResponse>("/backtests/run", { method: "POST", body: JSON.stringify(body) }),
};

export interface OptionContractTarget {
  underlying: string;
  expiry: string;
  strike: number;
  option_type: "CE" | "PE";
  entry_time_ist?: string;
  exit_time_ist?: string;
  entry_price?: number;
  exit_price?: number;
}

export interface HistoricalOptionSideQuote {
  ltp: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  oi: number;
  oi_lakh: number;
  iv: number;
  delta: number;
}

export interface HistoricalOptionChainResponse {
  underlying: string;
  expiry: string;
  timeframe?: string;
  requested_ist?: string;
  match_status?: "exact" | "previous" | "first_available";
  matched_ts_utc_us?: number;
  matched_ist?: string;
  spot: number;
  atm_strike: number;
  strike_step?: number;
  total_ce_oi?: number;
  total_pe_oi?: number;
  pcr?: number;
  expiries: Array<{ expiry: string; rows: number; min_date_ist: string; max_date_ist: string }>;
  chain: Array<{
    strike: number;
    strike_paise: number;
    ce: HistoricalOptionSideQuote | null;
    pe: HistoricalOptionSideQuote | null;
  }>;
}

export const optionMarketApi = {
  underlyings: () =>
    apiFetch<{ underlyings: string[] }>("/market/option-underlyings"),
  expiries: (underlying: string, timeframe = "1m") =>
    apiFetch<{ underlying: string; timeframe: string; expiries: Array<{ expiry: string; rows: number; min_date_ist: string; max_date_ist: string }> }>(
      `/market/option-expiries?underlying=${encodeURIComponent(underlying)}&timeframe=${encodeURIComponent(timeframe)}`
    ),
  historicalChain: (p: { underlying: string; expiry?: string; at_ist?: string; strike_count?: number; timeframe?: string }) => {
    const qs = new URLSearchParams({ underlying: p.underlying });
    if (p.expiry) qs.set("expiry", p.expiry);
    if (p.at_ist) qs.set("at_ist", p.at_ist);
    if (p.strike_count !== undefined) qs.set("strike_count", String(p.strike_count));
    if (p.timeframe) qs.set("timeframe", p.timeframe);
    return apiFetch<HistoricalOptionChainResponse>(`/market/historical-option-chain?${qs.toString()}`);
  },
  optionCandles: (p: { underlying: string; expiry: string; strike: number; option_type: "CE" | "PE"; timeframe: string; indicators?: string; limit?: number; start_ist?: string; end_ist?: string }) => {
    const qs = new URLSearchParams({
      underlying: p.underlying,
      expiry: p.expiry,
      strike: String(p.strike),
      option_type: p.option_type,
      timeframe: p.timeframe,
      indicators: p.indicators || "none",
    });
    if (p.limit) qs.set("limit", String(p.limit));
    if (p.start_ist) qs.set("start_ist", p.start_ist);
    if (p.end_ist) qs.set("end_ist", p.end_ist);
    return apiFetch<{
      symbol: string;
      candles: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number; oi: number }>;
      indicators: Record<string, Array<number | null>>;
    }>(`/market/option-candles?${qs.toString()}`);
  },
};

export interface OpenAlgoStatus {
  base_url: string;
  ws_url: string;
  server_running: boolean;
  ws_running: boolean;
  apikey_configured: boolean;
  broker_connected: boolean;
  broker_name: string | null;
  analyzer_mode: boolean | null;
  funds: Record<string, unknown> | null;
  broker_plugins_count: number;
}

export interface OpenAlgoPlugin {
  id: string;
  name: string;
  broker_type: string;
  leverage_config: boolean;
  exchanges: string[];
}

export interface OpenAlgoFeature {
  category: string;
  name: string;
  route: string;
  desc: string;
  url: string;
}

export type UnifiedExecutionMode =
  | "PAPER"
  | "SANDBOX_1CR"
  | "OPENALGO_LIVE"
  | "PYTHON_LIVE"
  | "RUST_LIVE";

export interface ExecutionStatus {
  mode: UnifiedExecutionMode;
  max_daily_loss_paise: number;
  max_lots_per_order: number;
  lot_size: number;
  max_orders_per_minute: number;
  kill_switch_triggered: boolean;
}

export const execApi = {
  status: () => apiFetch<ExecutionStatus>("/execution/status"),
  setMode: (body: {
    mode: UnifiedExecutionMode;
    max_daily_loss_paise?: number;
    max_lots_per_order?: number;
    lot_size?: number;
    max_orders_per_minute?: number;
    reset_kill_switch?: boolean;
  }) => apiFetch<{ ok: boolean } & ExecutionStatus>("/execution/mode", { method: "POST", body: JSON.stringify(body) }),
  order: (body: {
    action?: string;
    symbol: string;
    exchange: string;
    side: "BUY" | "SELL";
    quantity: number;
    product: string;
    order_type: string;
    price: number;
    trigger_price: number;
    strategy?: string;
    profile_id?: string;
    payload?: Record<string, unknown>;
  }) => apiFetch<Record<string, unknown>>("/execution/order", { method: "POST", body: JSON.stringify(body) }),
  audit: () =>
    apiFetch<{
      audit: Array<{
        id: string;
        session_id: string;
        client_order_id: string;
        mode: string;
        payload: Record<string, unknown>;
        response: Record<string, unknown>;
        created_at: string;
      }>;
    }>("/execution/audit"),
  killSwitch: () => apiFetch<Record<string, unknown>>("/execution/kill-switch", { method: "POST" }),
};

export interface WatchlistItem {
  symbol: string;
  exchange: string;
  asset_class: "EQ" | "INDEX" | "FUT" | "OPT";
}

export interface WatchlistRecord {
  id: string;
  name: string;
  items: WatchlistItem[];
  auto_sync: boolean;
  updated_at: string;
}

export interface VaultInventoryItem {
  dataset: "SPOT" | "FUTURES" | "OPTIONS";
  asset_class: "STOCK" | "INDEX";
  exchange: string;
  symbol: string;
  timeframe: string;
  expiry: string | null;
  strike: number | null;
  option_type: "CE" | "PE" | null;
  rows: number;
  min_ts: number | null;
  max_ts: number | null;
}

export interface VaultInventoryResponse {
  items: VaultInventoryItem[];
  total_items: number;
  total_rows: number;
  total_bytes: number;
  limit: number;
  offset: number;
}

export const vaultApi = {
  inventory: (params: {
    dataset?: string;
    asset_class?: string;
    exchange?: string;
    search?: string;
    limit?: number;
    offset?: number;
    refresh?: boolean;
  } = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== "") query.set(key, String(value));
    });
    return apiFetch<VaultInventoryResponse>(`/downloads/vault/inventory?${query.toString()}`);
  },
};

export const watchlistsApi = {
  list: () => apiFetch<{ watchlists: WatchlistRecord[] }>("/watchlists"),
  save: (body: { id?: string; name: string; items: WatchlistItem[]; auto_sync?: boolean }) =>
    apiFetch<{ ok: boolean; watchlist: WatchlistRecord }>("/watchlists", { method: "POST", body: JSON.stringify(body) }),
  remove: (id: string) => apiFetch<{ ok: boolean }>(`/watchlists/${encodeURIComponent(id)}`, { method: "DELETE" }),
  sync: (id: string) => apiFetch<{ ok: boolean; results: Array<Record<string, unknown>> }>(`/watchlists/${encodeURIComponent(id)}/sync`, { method: "POST" }),
};

export const syncApi = {
  syncSymbol: (body: { symbol: string; asset_class?: string; exchange?: string; include_daily?: boolean; include_intraday_1m?: boolean; include_live_today?: boolean }) =>
    apiFetch<{ ok: boolean; synced: Array<{ symbol: string; rows_merged: number; coverage: Record<string, unknown> }> }>("/downloads/sync", { method: "POST", body: JSON.stringify(body) }),
  symbolCoverage: (symbol: string) =>
    apiFetch<{ symbol: string; timeframes: Record<string, { rows: number; min_date_ist: string; max_date_ist: string }> }>(`/downloads/vault/symbol?symbol=${encodeURIComponent(symbol)}`),
  liveStatus: () =>
    apiFetch<{ enabled: boolean; interval_sec: number; symbols: WatchlistItem[]; last_run_at: string | null; last_summary: Array<Record<string, unknown>> | null }>("/downloads/live-sync/status"),
  toggleLive: (body: { enabled: boolean; interval_sec?: number; items?: WatchlistItem[] }) =>
    apiFetch<{ enabled: boolean; interval_sec: number; symbols: WatchlistItem[] }>("/downloads/live-sync", { method: "POST", body: JSON.stringify(body) }),
};

export const oaApi = {
  status: () => apiFetch<OpenAlgoStatus>("/oa/status"),
  connectKey: (apikey: string) =>
    apiFetch<OpenAlgoStatus>("/oa/connect", { method: "POST", body: JSON.stringify({ apikey }) }),
  disconnectKey: () => apiFetch<{ ok: boolean }>("/oa/connect", { method: "DELETE" }),
  brokers: () => apiFetch<{ count: number; brokers: OpenAlgoPlugin[] }>("/oa/brokers"),
  features: () => apiFetch<{ count: number; features: OpenAlgoFeature[] }>("/oa/features"),
  read: <T = Record<string, unknown>>(endpoint: string, payload: Record<string, unknown> = {}) =>
    apiFetch<T>(`/oa/v1/${endpoint}`, { method: "POST", body: JSON.stringify(payload) }),
  execute: <T = Record<string, unknown>>(action: string, payload: Record<string, unknown>) =>
    apiFetch<T>(`/oa/execute/${action}`, { method: "POST", body: JSON.stringify(payload) }),
};
