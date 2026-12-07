import { useEffect, useRef, useState, type MouseEvent } from "react";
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
import type { CandleBar, StudioTemplateMeta } from "./templates";

export type ChartDrawing = { id: string; kind: "horizontal" | "trendline"; points: Array<{ time: number; price: number }> };
export type ChartDrawTool = "horizontal" | "trendline" | null;

interface StudioChartsCanvasProps {
  candles: CandleBar[];
  indicatorValues: Array<number | null>;
  theme: StudioTemplateMeta["chartTheme"];
  height?: number;
  showOiPane?: boolean;
  drawTool?: ChartDrawTool;
  drawings?: ChartDrawing[];
  onDrawingsChange?: (drawings: ChartDrawing[]) => void;
}

export function StudioChartsCanvas({
  candles,
  indicatorValues,
  theme,
  height = 380,
  showOiPane = true,
  drawTool = null,
  drawings = [],
  onDrawingsChange,
}: StudioChartsCanvasProps) {
  const effectiveVolPane = candles.some((c) => c.volume > 0);
  const effectiveOiPane = showOiPane && candles.some((c) => c.oi > 0);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const indSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const oiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const [overlayTick, setOverlayTick] = useState(0);
  const [draftPoint, setDraftPoint] = useState<{ time: number; price: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: theme.bg },
        textColor: theme.text,
        panes: { separatorColor: theme.border, separatorHoverColor: theme.accent, enableResize: true },
      },
      grid: {
        vertLines: { color: theme.grid },
        horzLines: { color: theme.grid },
      },
      timeScale: { borderColor: theme.border, timeVisible: true, minBarSpacing: 0.005 },
      rightPriceScale: { borderColor: theme.border },
      height: el.clientHeight || height,
      width: el.clientWidth || 720,
    });
    chartRef.current = chart;

    candleSeriesRef.current = chart.addSeries(
      CandlestickSeries,
      {
        upColor: theme.up,
        downColor: theme.down,
        wickUpColor: theme.up,
        wickDownColor: theme.down,
        borderVisible: false,
      },
      0
    );
    indSeriesRef.current = chart.addSeries(LineSeries, { color: theme.accent, lineWidth: 2, visible: false }, 0);

    let nextPane = 1;
    if (effectiveVolPane) {
      volSeriesRef.current = chart.addSeries(
        HistogramSeries,
        { color: theme.vol, priceFormat: { type: "volume" } },
        nextPane++
      );
    } else {
      volSeriesRef.current = null;
    }

    if (effectiveOiPane) {
      oiSeriesRef.current = chart.addSeries(LineSeries, { color: theme.oi, lineWidth: 2 }, nextPane++);
    } else {
      oiSeriesRef.current = null;
    }

    const panes = chart.panes();
    if (panes.length === 2) {
      panes[0].setHeight(Math.round(height * 0.78));
      panes[1].setHeight(Math.round(height * 0.22));
    } else if (panes.length >= 3) {
      panes[0].setHeight(Math.round(height * 0.64));
      panes[1].setHeight(Math.round(height * 0.18));
      panes[2].setHeight(Math.round(height * 0.18));
    }

    const ro = new ResizeObserver(() => {
      if (el && chartRef.current) {
        chartRef.current.applyOptions({ width: el.clientWidth, height: el.clientHeight || height });
        const panes = chartRef.current.panes();
        if (panes.length === 2) {
          panes[0].setHeight(Math.round((el.clientHeight || height) * 0.78));
          panes[1].setHeight(Math.round((el.clientHeight || height) * 0.22));
        } else if (panes.length >= 3) {
          panes[0].setHeight(Math.round((el.clientHeight || height) * 0.64));
          panes[1].setHeight(Math.round((el.clientHeight || height) * 0.18));
          panes[2].setHeight(Math.round((el.clientHeight || height) * 0.18));
        }
        setOverlayTick((n) => n + 1);
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [theme.bg, theme.grid, theme.text, theme.border, theme.up, theme.down, theme.accent, theme.oi, theme.vol, height, effectiveVolPane, effectiveOiPane]);

  useEffect(() => {
    if (!candleSeriesRef.current) return;

    if (candles.length === 0) {
      candleSeriesRef.current.setData([]);
      volSeriesRef.current?.setData([]);
      indSeriesRef.current?.setData([]);
      oiSeriesRef.current?.setData([]);
      chartRef.current?.timeScale().fitContent();
      setOverlayTick((n) => n + 1);
      return;
    }

    candleSeriesRef.current.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    if (volSeriesRef.current && effectiveVolPane) {
      volSeriesRef.current.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? `${theme.up}55` : `${theme.down}55`,
        }))
      );
    }

    if (indSeriesRef.current) {
      const indData = candles
        .map((c, idx) => ({ time: c.time as UTCTimestamp, value: indicatorValues[idx] }))
        .filter((pt): pt is { time: UTCTimestamp; value: number } => pt.value !== null && pt.value !== undefined);
      indSeriesRef.current.applyOptions({ visible: indData.length > 0 });
      indSeriesRef.current.setData(indData);
    }

    if (oiSeriesRef.current && effectiveOiPane) {
      oiSeriesRef.current.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.oi })));
    }

    chartRef.current?.timeScale().fitContent();
    setOverlayTick((n) => n + 1);
  }, [candles, indicatorValues, theme.up, theme.down, effectiveVolPane, effectiveOiPane]);

  const chart = chartRef.current;
  const drawCoordinates = drawings.map((drawing) => ({
    drawing,
    points: drawing.points.map((point) => ({
      x: chart?.timeScale().timeToCoordinate(point.time as UTCTimestamp) ?? null,
      y: candleSeriesRef.current?.priceToCoordinate(point.price) ?? null,
    })),
  }));

  function placePoint(event: MouseEvent<SVGSVGElement>) {
    if (!drawTool || !onDrawingsChange || !containerRef.current || !chartRef.current || !candleSeriesRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const time = chartRef.current.timeScale().coordinateToTime(event.clientX - rect.left);
    const price = candleSeriesRef.current.coordinateToPrice(event.clientY - rect.top);
    if (time === null || price === null) return;
    const point = { time: Number(time), price };
    if (drawTool === "horizontal") {
      onDrawingsChange([...drawings, { id: crypto.randomUUID(), kind: "horizontal", points: [point] }]);
    } else if (!draftPoint) setDraftPoint(point);
    else {
      onDrawingsChange([...drawings, { id: crypto.randomUUID(), kind: "trendline", points: [draftPoint, point] }]);
      setDraftPoint(null);
    }
  }

  return <div style={{ position: "relative", width: "100%", height: "100%", minHeight: height }}>
    <div ref={containerRef} style={{ width: "100%", height: "100%", minHeight: height }} />
    <svg
      aria-label="Chart drawings"
      onClick={placePoint}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: drawTool ? "auto" : "none", cursor: drawTool ? "crosshair" : "default" }}
    >
      {drawCoordinates.map(({ drawing, points }) => {
        if (drawing.kind === "horizontal" && points[0]?.x !== null && points[0]?.y !== null) return <line key={drawing.id} x1={0} x2="100%" y1={points[0].y!} y2={points[0].y!} stroke={theme.accent} strokeWidth={1.5} strokeDasharray="6 4" />;
        if (drawing.kind === "trendline" && points.length === 2 && points.every((point) => point.x !== null && point.y !== null)) return <line key={drawing.id} x1={points[0].x!} y1={points[0].y!} x2={points[1].x!} y2={points[1].y!} stroke={theme.accent} strokeWidth={1.7} />;
        return null;
      })}
      {draftPoint && chart && candleSeriesRef.current && (() => {
        const x = chart.timeScale().timeToCoordinate(draftPoint.time as UTCTimestamp);
        const y = candleSeriesRef.current.priceToCoordinate(draftPoint.price);
        return x === null || y === null ? null : <circle cx={x} cy={y} r={4} fill={theme.accent} />;
      })()}
    </svg>
    <span key={overlayTick} style={{ display: "none" }} />
  </div>;
}
