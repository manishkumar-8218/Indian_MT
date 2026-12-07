import { useEffect, useState } from "react";
import { Check, ExternalLink, LayoutTemplate, Monitor } from "lucide-react";
import { apiFetch, type BacktestRunResponse, type BrokerProfile } from "../shared/api";
import { formatINR } from "../shared/format";
import {
  BespokeDeskView,
  BlueprintComparisonView,
  GridMatrixView,
  KagazBroadsheetView,
  PulseMinimalView,
} from "./TemplatePreviews";
import { SovereignMinimalView } from "./SovereignMinimalView";
import {
  DEMO_BACKTEST,
  STUDIO_TEMPLATES,
  generateDemoCandles,
  type CandleBar,
  type TemplateId,
} from "./templates";
import "./studio.css";

interface TemplateStudioProps {
  onExitStudio?: () => void;
}

export function TemplateStudio({ onExitStudio }: TemplateStudioProps) {
  const [selectedTpl, setSelectedTpl] = useState<TemplateId>(() => {
    const t = new URLSearchParams(window.location.search).get("tpl");
    return STUDIO_TEMPLATES.some((x) => x.id === t) ? (t as TemplateId) : "sovereign-minimal";
  });
  const [viewMode, setViewMode] = useState<"PREVIEW" | "BLUEPRINT">("PREVIEW");
  const [dataSource, setDataSource] = useState<"LIVE" | "DEMO">("LIVE");
  const [symbol, setSymbol] = useState("NIFTY");
  const [timeframe, setTimeframe] = useState("5m");
  const [loadingLive, setLoadingLive] = useState(false);
  const [pickedNotice, setPickedNotice] = useState<string | null>(null);

  const [candles, setCandles] = useState<CandleBar[]>(() => generateDemoCandles("NIFTY").candles);
  const [indicatorValues, setIndicatorValues] = useState<Array<number | null>>(() => generateDemoCandles("NIFTY").vwap);
  const [vaultGb, setVaultGb] = useState("6.18");
  const [brokers, setBrokers] = useState([
    { provider: "upstox_v3", label: "Upstox v3 + Plus", status: "Ready for Key" },
    { provider: "dhan_v2", label: "DhanHQ v2 (+ Rolling)", status: "Ready for Key" },
    { provider: "angel_smartapi", label: "Angel One SmartAPI", status: "Ready for Key" },
  ]);
  const [btSummary, setBtSummary] = useState({
    run_id: DEMO_BACKTEST.run_id,
    total_trades: DEMO_BACKTEST.metrics.total_trades,
    win_rate_pct: DEMO_BACKTEST.metrics.win_rate_pct,
    net_inr: formatINR(DEMO_BACKTEST.metrics.net_paise),
    charges_inr: formatINR(DEMO_BACKTEST.metrics.total_charges_paise),
    profit_factor: DEMO_BACKTEST.metrics.profit_factor,
    max_dd_inr: formatINR(DEMO_BACKTEST.metrics.max_drawdown_paise),
  });
  const [trades, setTrades] = useState(DEMO_BACKTEST.trades);

  useEffect(() => {
    if (dataSource === "DEMO") {
      const demo = generateDemoCandles(symbol);
      setCandles(demo.candles);
      setIndicatorValues(demo.vwap);
      setTrades(DEMO_BACKTEST.trades);
      setBtSummary({
        run_id: DEMO_BACKTEST.run_id,
        total_trades: DEMO_BACKTEST.metrics.total_trades,
        win_rate_pct: DEMO_BACKTEST.metrics.win_rate_pct,
        net_inr: formatINR(DEMO_BACKTEST.metrics.net_paise),
        charges_inr: formatINR(DEMO_BACKTEST.metrics.total_charges_paise),
        profit_factor: DEMO_BACKTEST.metrics.profit_factor,
        max_dd_inr: formatINR(DEMO_BACKTEST.metrics.max_drawdown_paise),
      });
      return;
    }

    let cancelled = false;
    setLoadingLive(true);
    apiFetch<{ candles: CandleBar[]; indicators: Record<string, Array<number | null>> }>(
      `/market/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&indicators=vwap`
    )
      .then((res) => {
        if (cancelled) return;
        if (res.candles && res.candles.length > 0) {
          setCandles(res.candles.slice(-220));
          const vw = res.indicators?.vwap || [];
          setIndicatorValues(vw.slice(-220));
        }
      })
      .catch(() => {
        if (cancelled) return;
        const demo = generateDemoCandles(symbol);
        setCandles(demo.candles);
        setIndicatorValues(demo.vwap);
      })
      .finally(() => {
        if (!cancelled) setLoadingLive(false);
      });

    apiFetch<{ total_bytes: number }>("/downloads/vault/coverage")
      .then((cov) => {
        if (!cancelled && cov.total_bytes > 0) setVaultGb((cov.total_bytes / 1024 ** 3).toFixed(2));
      })
      .catch(() => {});

    apiFetch<{ brokers: BrokerProfile[] }>("/brokers")
      .then((b) => {
        if (!cancelled && b.brokers?.length) {
          setBrokers(b.brokers.map((x) => ({ provider: x.provider, label: x.label, status: x.auth_status })));
        }
      })
      .catch(() => {});

    apiFetch<{ runs: Array<{ id: string }> }>("/backtests")
      .then((r) => {
        if (!cancelled && r.runs?.length > 0) {
          return apiFetch<BacktestRunResponse>(`/backtests/${r.runs[0].id}`).then((detail) => {
            if (cancelled) return;
            setBtSummary({
              run_id: detail.run_id,
              total_trades: detail.metrics.total_trades,
              win_rate_pct: detail.metrics.win_rate_pct,
              net_inr: formatINR(detail.metrics.net_paise),
              charges_inr: formatINR(detail.metrics.total_charges_paise),
              profit_factor: detail.metrics.profit_factor,
              max_dd_inr: formatINR(detail.metrics.max_drawdown_paise),
            });
            setTrades(
              detail.trades.slice(0, 8).map((t) => ({
                leg_id: t.leg_id,
                side: t.side,
                option_type: t.option_type,
                strike: Math.round(t.strike_paise / 100),
                entry: t.entry_paise / 100,
                exit: t.exit_paise / 100,
                qty: t.qty,
                net: t.net_paise / 100,
                reason: t.exit_reason,
              }))
            );
          });
        }
        return undefined;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [dataSource, symbol, timeframe]);

  const meta = STUDIO_TEMPLATES.find((t) => t.id === selectedTpl) || STUDIO_TEMPLATES[0];

  const shared = {
    meta,
    symbol,
    onSelectSymbol: setSymbol,
    timeframe,
    onSelectTimeframe: setTimeframe,
    candles,
    indicatorValues,
    dataSource,
    loadingLive,
    backtestSummary: btSummary,
    trades,
    vaultGb,
    brokers,
  };

  return (
    <div className="studio-shell">
      <div className="studio-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 13, letterSpacing: "-0.01em", color: "#EA580C" }}>
            UI Design Studio
          </strong>
          <div className="studio-pill-group">
            {STUDIO_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                className={`studio-tab-btn ${selectedTpl === tpl.id ? "active" : ""}`}
                onClick={() => {
                  setSelectedTpl(tpl.id);
                  setPickedNotice(null);
                }}
              >
                {tpl.name}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div className="studio-pill-group">
            <button
              className={`studio-toggle-btn ${dataSource === "LIVE" ? "live-on" : ""}`}
              style={{ border: "none" }}
              onClick={() => setDataSource("LIVE")}
            >
              ● Live Vault ({vaultGb} GB)
            </button>
            <button
              className={`studio-toggle-btn ${dataSource === "DEMO" ? "demo-on" : ""}`}
              style={{ border: "none" }}
              onClick={() => setDataSource("DEMO")}
            >
              Demo Mode
            </button>
          </div>

          <button
            className="studio-toggle-btn"
            onClick={() => setViewMode((v) => (v === "PREVIEW" ? "BLUEPRINT" : "PREVIEW"))}
          >
            {viewMode === "PREVIEW" ? <LayoutTemplate size={13} /> : <Monitor size={13} />}
            {viewMode === "PREVIEW" ? "Show Layout Blueprint" : "Show Interactive Preview"}
          </button>

          <button
            className="studio-toggle-btn"
            onClick={() =>
              window.open(
                `${window.location.origin}/?studio=1&tpl=${selectedTpl}`,
                "indian_mt_preview_window",
                "width=1520,height=920,noopener,noreferrer"
              )
            }
          >
            <ExternalLink size={13} /> Separate Window
          </button>

          <button
            className="studio-toggle-btn select-on"
            onClick={() =>
              setPickedNotice(
                `Selected "${meta.name}" (${meta.modeLabel}). Chat me bol do: "Apply ${meta.name}" — main poora production frontend is layout par rebuild kar dunga!`
              )
            }
          >
            <Check size={13} /> Pick This Design
          </button>

          {onExitStudio && (
            <button className="studio-toggle-btn" onClick={onExitStudio}>
              Classic App
            </button>
          )}
        </div>
      </div>

      {pickedNotice && (
        <div
          style={{
            background: "#ECFDF5",
            borderBottom: "1px solid #059669",
            color: "#065F46",
            padding: "7px 14px",
            fontSize: 12.5,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>{pickedNotice}</span>
          <button
            onClick={() => setPickedNotice(null)}
            style={{ background: "transparent", border: "none", color: "#065F46", cursor: "pointer", fontWeight: 600 }}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="studio-body">
        {viewMode === "BLUEPRINT" ? (
          <BlueprintComparisonView meta={meta} />
        ) : selectedTpl === "sovereign-minimal" ? (
          <SovereignMinimalView
            {...shared}
            onApplyLiveBacktest={(detail) => {
              setBtSummary({
                run_id: detail.run_id,
                total_trades: detail.metrics.total_trades,
                win_rate_pct: detail.metrics.win_rate_pct,
                net_inr: formatINR(detail.metrics.net_paise),
                charges_inr: formatINR(detail.metrics.total_charges_paise),
                profit_factor: detail.metrics.profit_factor,
                max_dd_inr: formatINR(detail.metrics.max_drawdown_paise),
              });
              setTrades(
                detail.trades.slice(0, 12).map((t) => ({
                  leg_id: t.leg_id,
                  side: t.side,
                  option_type: t.option_type,
                  strike: Math.round(t.strike_paise / 100),
                  entry: t.entry_paise / 100,
                  exit: t.exit_paise / 100,
                  qty: t.qty,
                  net: t.net_paise / 100,
                  reason: t.exit_reason,
                }))
              );
            }}
          />
        ) : selectedTpl === "bespoke-desk" ? (
          <BespokeDeskView {...shared} />
        ) : selectedTpl === "kagaz-broadsheet" ? (
          <KagazBroadsheetView {...shared} />
        ) : selectedTpl === "grid-matrix" ? (
          <GridMatrixView {...shared} />
        ) : (
          <PulseMinimalView {...shared} />
        )}
      </div>
    </div>
  );
}
