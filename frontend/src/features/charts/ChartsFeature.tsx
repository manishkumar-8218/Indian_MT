import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { apiFetch } from "../../shared/api";

interface CandlePoint {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oi: number;
}

export function ChartsFeature() {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const oiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const indSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);

  const [symbol, setSymbol] = useState("NIFTY");
  const [searchHits, setSearchHits] = useState<Array<{ symbol: string; segment: string }>>([]);
  const [timeframe, setTimeframe] = useState("5m");
  const [indicator, setIndicator] = useState("vwap");
  const [allCandles, setAllCandles] = useState<CandlePoint[]>([]);
  const [indValues, setIndValues] = useState<Array<number | null>>([]);
  const [replayIdx, setReplayIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  // Initialize Lightweight Charts v5 once
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "#FFFFFF" },
        textColor: "#111114",
        panes: { separatorColor: "#EFE3D4", separatorHoverColor: "#EA580C", enableResize: true },
      },
      grid: {
        vertLines: { color: "#F4EDE4" },
        horzLines: { color: "#F4EDE4" },
      },
      timeScale: { borderColor: "#EFE3D4", timeVisible: true },
      rightPriceScale: { borderColor: "#EFE3D4" },
      height: 520,
    });
    chartRef.current = chart;

    candleSeriesRef.current = chart.addSeries(
      CandlestickSeries,
      {
        upColor: "#24B47E",
        downColor: "#E5534B",
        borderVisible: false,
        wickUpColor: "#24B47E",
        wickDownColor: "#E5534B",
      },
      0
    );
    indSeriesRef.current = chart.addSeries(LineSeries, { color: "#E3A43A", lineWidth: 2 }, 0);
    volSeriesRef.current = chart.addSeries(
      HistogramSeries,
      { color: "#3B9AE1", priceFormat: { type: "volume" } },
      1
    );
    oiSeriesRef.current = chart.addSeries(LineSeries, { color: "#C586C0", lineWidth: 2 }, 2);

    const panes = chart.panes();
    if (panes.length >= 3) {
      panes[0].setHeight(330);
      panes[1].setHeight(95);
      panes[2].setHeight(95);
    }

    const onResize = () => {
      if (containerRef.current) {
        chart.applyOptions({ width: containerRef.current.clientWidth });
      }
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  async function loadChart(sym = symbol, tf = timeframe, ind = indicator) {
    const res = await apiFetch<{ candles: CandlePoint[]; indicators: Record<string, Array<number | null>> }>(
      `/market/candles?symbol=${encodeURIComponent(sym)}&timeframe=${tf}&indicators=${encodeURIComponent(ind)}`
    );
    const tail = res.candles.slice(-3000);
    setAllCandles(tail);
    const indArr = res.indicators[ind] || [];
    setIndValues(indArr.slice(-tail.length));
    setReplayIdx(null);
    setPlaying(false);
  }

  useEffect(() => {
    loadChart().catch(() => {});
  }, [symbol, timeframe, indicator]);

  // Render full or replay slice
  useEffect(() => {
    if (!candleSeriesRef.current || !volSeriesRef.current || !oiSeriesRef.current || !indSeriesRef.current) return;
    const slice = replayIdx === null ? allCandles : allCandles.slice(0, replayIdx);
    candleSeriesRef.current.setData(
      slice.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close }))
    );
    volSeriesRef.current.setData(
      slice.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? "rgba(36,180,126,0.5)" : "rgba(229,83,75,0.5)",
      }))
    );
    oiSeriesRef.current.setData(
      slice.map((c) => ({ time: c.time as UTCTimestamp, value: Math.max(0, c.oi) }))
    );
    const indPts = slice
      .map((c, idx) => {
        const v = indValues[idx];
        return v !== null && v !== undefined ? { time: c.time as UTCTimestamp, value: v } : null;
      })
      .filter((x): x is { time: UTCTimestamp; value: number } => x !== null);
    indSeriesRef.current.setData(indPts);
    if (replayIdx === null) chartRef.current?.timeScale().fitContent();
  }, [allCandles, indValues, replayIdx]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setReplayIdx((prev) => {
        const cur = prev ?? 1;
        if (cur >= allCandles.length) {
          setPlaying(false);
          return allCandles.length;
        }
        return cur + 1;
      });
    }, 250);
    return () => window.clearInterval(id);
  }, [playing, allCandles.length]);

  async function onSearchChange(val: string) {
    setSymbol(val.toUpperCase());
    if (val.trim().length >= 2) {
      const r = await apiFetch<{ symbols: Array<{ symbol: string; segment: string }> }>(
        `/market/search?q=${encodeURIComponent(val.trim())}`
      );
      setSearchHits(r.symbols);
    } else {
      setSearchHits([]);
    }
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="panel" style={{ padding: "8px 12px", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ position: "relative" }}>
          <input
            className="input mono"
            value={symbol}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Symbol (NIFTY, RELIANCE...)"
            style={{ width: 170 }}
          />
          {searchHits.length > 0 && (
            <div
              className="panel"
              style={{ position: "absolute", top: 32, left: 0, width: 220, maxHeight: 200, overflowY: "auto", zIndex: 30 }}
            >
              {searchHits.map((h) => (
                <div
                  key={`${h.segment}-${h.symbol}`}
                  onClick={() => {
                    setSymbol(h.symbol);
                    setSearchHits([]);
                  }}
                  style={{ padding: "5px 8px", cursor: "pointer", display: "flex", justifyContent: "space-between" }}
                >
                  <span className="mono">{h.symbol}</span>
                  <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>{h.segment}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 4 }}>
          {["1m", "3m", "5m", "15m", "1h", "1d"].map((tf) => (
            <button
              key={tf}
              className={`btn mono ${timeframe === tf ? "btn-primary" : ""}`}
              onClick={() => setTimeframe(tf)}
            >
              {tf}
            </button>
          ))}
        </div>

        <select className="select" value={indicator} onChange={(e) => setIndicator(e.target.value)}>
          <option value="vwap">Overlay: VWAP</option>
          <option value="ema:20">Overlay: EMA 20</option>
          <option value="sma:50">Overlay: SMA 50</option>
        </select>

        <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
          <button
            className="btn"
            onClick={() => {
              if (replayIdx === null) setReplayIdx(Math.max(20, Math.floor(allCandles.length * 0.6)));
              setPlaying((p) => !p);
            }}
          >
            {playing ? "Pause replay" : "Replay"}
          </button>
          {replayIdx !== null && (
            <button className="btn" onClick={() => { setPlaying(false); setReplayIdx(null); }}>
              Exit replay
            </button>
          )}
          <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)" }}>
            {allCandles.length} bars
          </span>
        </div>
      </div>

      <div className="panel" style={{ padding: 6 }}>
        <div ref={containerRef} style={{ width: "100%", minHeight: 520 }} />
      </div>
    </div>
  );
}
