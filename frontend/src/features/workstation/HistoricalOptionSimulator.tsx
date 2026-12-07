import { useEffect, useMemo, useState } from "react";
import { Activity, FastForward, Pause, Play, Square, Trash2 } from "lucide-react";
import { optionMarketApi, type HistoricalOptionChainResponse } from "../../shared/api";

type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number; oi: number };
type SimLeg = {
  id: string; underlying: string; expiry: string; strike: number; option_type: "CE" | "PE";
  side: "BUY" | "SELL"; qty: number; entry: number; entryTs: number; bars: Candle[];
  closeTs?: number; closePrice?: number; stopLossPnl?: number; targetPnl?: number; delta: number;
};
type ExpiryMeta = { expiry: string; rows: number; min_date_ist: string; max_date_ist: string };
const IST = "+05:30";
const card: React.CSSProperties = { background: "white", border: "1px solid #EFE3D4", borderRadius: 10, padding: 12 };
const control: React.CSSProperties = { border: "1px solid #E9DCCF", borderRadius: 7, background: "white", padding: "6px 8px", color: "#292524", fontSize: 12 };

function localTs(date: string, time: string) {
  return Math.floor(new Date(`${date}T${time}:00${IST}`).getTime() / 1000);
}

function quoteAt(leg: SimLeg, at: number): number | null {
  let value: number | null = null;
  for (const bar of leg.bars) {
    if (bar.time > at) break;
    value = bar.close;
  }
  return value;
}

function legPnl(leg: SimLeg, at: number): number {
  if (at < leg.entryTs) return 0;
  const price = leg.closeTs !== undefined && at >= leg.closeTs
    ? leg.closePrice ?? leg.entry
    : quoteAt(leg, at) ?? leg.entry;
  const direction = leg.side === "BUY" ? 1 : -1;
  return (price - leg.entry) * direction * leg.qty;
}

export function HistoricalOptionSimulator({ initialUnderlying = "NIFTY" }: { initialUnderlying?: string }) {
  const [underlying, setUnderlying] = useState(initialUnderlying.toUpperCase());
  const [expiry, setExpiry] = useState("");
  const [expiries, setExpiries] = useState<ExpiryMeta[]>([]);
  const [date, setDate] = useState("");
  const [startTime, setStartTime] = useState("09:20");
  const [snapshot, setSnapshot] = useState<HistoricalOptionChainResponse | null>(null);
  const [legs, setLegs] = useState<SimLeg[]>([]);
  const [currentTs, setCurrentTs] = useState(0);
  const [stepMinutes, setStepMinutes] = useState(5);
  const [speedMs, setSpeedMs] = useState(1000);
  const [autoPlay, setAutoPlay] = useState(false);
  const [qty, setQty] = useState(1);
  const [overallSl, setOverallSl] = useState("");
  const [overallTarget, setOverallTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [samples, setSamples] = useState<Array<{ time: number; pnl: number }>>([]);

  useEffect(() => {
    let cancelled = false;
    optionMarketApi.expiries(underlying, "1m").then((r) => {
      if (cancelled) return;
      const items = r.expiries || [];
      setExpiries(items);
      if (items.length && !items.some((e) => e.expiry === expiry)) {
        const preferred = [...items].sort((a, b) => b.max_date_ist.localeCompare(a.max_date_ist))[0];
        setExpiry(preferred.expiry);
        setDate(preferred.max_date_ist);
      }
    }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Could not load expiry list"); });
    return () => { cancelled = true; };
  }, [underlying]);

  useEffect(() => {
    if (!expiry || !date) return;
    let cancelled = false;
    setError(null);
    optionMarketApi.historicalChain({ underlying, expiry, at_ist: `${date}T${startTime}`, strike_count: 20, timeframe: "1m" })
      .then((r) => { if (!cancelled) setSnapshot(r); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Historical option chain unavailable"); });
    return () => { cancelled = true; };
  }, [underlying, expiry, date, startTime]);

  const timeline = useMemo(() => [...new Set(legs.flatMap((leg) => leg.bars.map((bar) => bar.time)).filter((ts) => ts >= localTs(date, startTime)))].sort((a, b) => a - b), [legs, date, startTime]);
  const atTs = currentTs || timeline[0] || localTs(date || "2026-01-01", startTime);
  const currentPnl = legs.reduce((sum, leg) => sum + legPnl(leg, atTs), 0);
  const maxDrawdown = useMemo(() => {
    let peak = 0;
    let dd = 0;
    for (const p of samples.map((s) => s.pnl)) { peak = Math.max(peak, p); dd = Math.max(dd, peak - p); }
    return dd;
  }, [samples]);
  const activeLegs = legs.filter((leg) => leg.closeTs === undefined || atTs < leg.closeTs);
  const currentTime = atTs ? new Date(atTs * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : startTime;

  useEffect(() => {
    if (!currentTs || !legs.length) return;
    setSamples((previous) => {
      const next = [...previous];
      const last = next[next.length - 1];
      if (last?.time === currentTs) next[next.length - 1] = { time: currentTs, pnl: currentPnl };
      else next.push({ time: currentTs, pnl: currentPnl });
      return next;
    });
  }, [currentTs, legs]);

  useEffect(() => {
    if (!autoPlay || timeline.length === 0) return;
    const timer = window.setInterval(() => {
      setCurrentTs((current) => {
        const target = (current || timeline[0]) + stepMinutes * 60;
        const next = timeline.find((ts) => ts >= target);
        if (!next) { setAutoPlay(false); return timeline[timeline.length - 1]; }
        return next;
      });
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [autoPlay, timeline, stepMinutes, speedMs]);

  useEffect(() => {
    if (!currentTs || !legs.length) return;
    const sl = Number(overallSl);
    const target = Number(overallTarget);
    if ((overallSl && currentPnl <= -Math.abs(sl)) || (overallTarget && currentPnl >= Math.abs(target))) {
      setLegs((current) => current.map((leg) => {
        if (leg.closeTs !== undefined || currentTs < leg.entryTs) return leg;
        return { ...leg, closeTs: currentTs, closePrice: quoteAt(leg, currentTs) ?? leg.entry };
      }));
      setAutoPlay(false);
    }
  }, [currentTs, currentPnl, overallSl, overallTarget]);

  useEffect(() => {
    if (!currentTs) return;
    let hit = false;
    setLegs((current) => current.map((leg) => {
      if (leg.closeTs !== undefined || currentTs < leg.entryTs) return leg;
      const pnl = legPnl(leg, currentTs);
      if ((leg.stopLossPnl !== undefined && pnl <= -Math.abs(leg.stopLossPnl)) || (leg.targetPnl !== undefined && pnl >= Math.abs(leg.targetPnl))) {
        hit = true;
        return { ...leg, closeTs: currentTs, closePrice: quoteAt(leg, currentTs) ?? leg.entry };
      }
      return leg;
    }));
    if (hit) setAutoPlay(false);
  }, [currentTs]);

  async function addLeg(row: NonNullable<HistoricalOptionChainResponse["chain"]>[number], optionType: "CE" | "PE", side: "BUY" | "SELL") {
    const q = optionType === "CE" ? row.ce : row.pe;
    if (!q || !expiry || !date) return;
    setBusy(true); setError(null);
    try {
      const result = await optionMarketApi.optionCandles({
        underlying, expiry, strike: row.strike, option_type: optionType, timeframe: "1m", limit: 500,
        start_ist: `${date}T09:15`, end_ist: `${date}T15:30`,
      });
      if (!result.candles.length) throw new Error(`No intraday bars for ${row.strike} ${optionType} on ${date}.`);
      const requestedTs = currentTs || localTs(date, startTime);
      const before = result.candles.filter((bar) => bar.time <= requestedTs).at(-1);
      const entryBar = before || result.candles.find((bar) => bar.time >= requestedTs) || result.candles[0];
      if (!entryBar) throw new Error("The selected time has no premium quote in the vault.");
      const leg: SimLeg = {
        id: `${Date.now()}-${row.strike}-${optionType}-${side}`, underlying, expiry, strike: row.strike,
        option_type: optionType, side, qty: Math.max(1, qty), entry: entryBar.close, entryTs: entryBar.time, bars: result.candles,
        delta: optionType === "CE" ? row.ce?.delta ?? 0 : row.pe?.delta ?? 0,
      };
      setLegs((current) => [...current, leg]);
      setCurrentTs(entryBar.time);
      setSamples([]);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load premium bars"); }
    finally { setBusy(false); }
  }

  function closeLeg(id: string) {
    setLegs((current) => current.map((leg) => leg.id === id && leg.closeTs === undefined
      ? { ...leg, closeTs: atTs, closePrice: quoteAt(leg, atTs) ?? leg.entry }
      : leg));
  }

  function moveBy(minutes: number) {
    const target = (currentTs || timeline[0] || localTs(date, startTime)) + minutes * 60;
    const next = minutes >= 0 ? timeline.find((ts) => ts >= target) : [...timeline].reverse().find((ts) => ts <= target);
    if (next) setCurrentTs(next);
    else if (timeline.length) setCurrentTs(timeline[timeline.length - 1]);
  }

  async function applyTemplate(kind: "SHORT_STRADDLE" | "LONG_STRADDLE") {
    if (!snapshot?.chain.length) return;
    const atm = snapshot.atm_strike;
    const row = snapshot.chain.find((item) => item.strike === atm) || snapshot.chain[Math.floor(snapshot.chain.length / 2)];
    if (!row) return;
    const side = kind === "SHORT_STRADDLE" ? "SELL" : "BUY";
    await Promise.all([addLeg(row, "CE", side), addLeg(row, "PE", side)]);
  }

  function updateLegRisk(id: string, field: "stopLossPnl" | "targetPnl", raw: string) {
    const parsed = raw.trim() ? Number(raw) : undefined;
    setLegs((current) => current.map((leg) => leg.id === id ? { ...leg, [field]: parsed } : leg));
  }

  const selectedMeta = expiries.find((e) => e.expiry === expiry);
  const chainRows = snapshot?.chain || [];
  const atLabel = snapshot?.matched_ist || `${date} ${startTime}`;
  const spot = snapshot?.spot || 0;
  const payoffData = useMemo(() => {
    if (!spot || !legs.length) return [] as Array<{ spot: number; pnl: number }>;
    return Array.from({ length: 41 }, (_, i) => {
      const price = spot * (0.9 + i * 0.005);
      const pnl = legs.reduce((sum, leg) => {
        if (atTs < leg.entryTs) return sum;
        if (leg.closeTs !== undefined && atTs >= leg.closeTs) return sum + legPnl(leg, atTs);
        const intrinsic = leg.option_type === "CE" ? Math.max(0, price - leg.strike) : Math.max(0, leg.strike - price);
        return sum + (intrinsic - leg.entry) * (leg.side === "BUY" ? 1 : -1) * leg.qty;
      }, 0);
      return { spot: price, pnl };
    });
  }, [spot, legs, atTs]);
  const payoffMin = Math.min(0, ...payoffData.map((p) => p.pnl));
  const payoffMax = Math.max(0, ...payoffData.map((p) => p.pnl));
  const payoffPath = payoffData.map((point, i) => {
    const x = (i / Math.max(1, payoffData.length - 1)) * 300;
    const y = 72 - ((point.pnl - payoffMin) / Math.max(1, payoffMax - payoffMin)) * 64;
    return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  return <section style={{ ...card, display: "flex", flexDirection: "column", gap: 10, minHeight: 0, height: "100%", overflow: "hidden" }}>
    <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Activity size={17} color="#EA580C"/><div><strong style={{ fontSize: 15 }}>Historical Option Simulator</strong><div style={{ fontSize: 11, color: "#78716C" }}>Replay vault premiums without sending orders</div></div></div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <select style={control} value={underlying} onChange={(e) => { setUnderlying(e.target.value); setExpiry(""); setLegs([]); setSamples([]); setCurrentTs(0); }}><option>NIFTY</option><option>BANKNIFTY</option><option>SENSEX</option></select>
        <select style={control} value={expiry} onChange={(e) => { setExpiry(e.target.value); setLegs([]); setSamples([]); setCurrentTs(0); }}><option value="">Expiry</option>{expiries.map((e) => <option key={e.expiry} value={e.expiry}>{e.expiry}</option>)}</select>
        <input type="date" style={control} value={date} min={selectedMeta?.min_date_ist} max={selectedMeta?.max_date_ist} onChange={(e) => { setDate(e.target.value); setLegs([]); setSamples([]); setCurrentTs(0); }} />
        <input type="time" style={control} value={startTime} onChange={(e) => { setStartTime(e.target.value); setLegs([]); setSamples([]); setCurrentTs(0); }} />
      </div>
    </header>
    <div style={{ display: "grid", gridTemplateColumns: "minmax(340px, 1.1fr) minmax(370px, 1fr)", gap: 10, minHeight: 0, flex: 1 }}>
      <div style={{ ...card, padding: 9, minHeight: 0, display: "flex", flexDirection: "column", gap: 8, overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}><strong>{underlying} · {expiry || "select expiry"} · {date || "select date"}</strong><span className="mono" style={{ fontSize: 10, color: "#78716C" }}>Vault {snapshot?.matched_ist || "loading snapshot"}</span></div>
        <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap", fontSize: 11 }}><label>Qty <input type="number" min={1} style={{ ...control, width: 65, padding: 4 }} value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)}/></label><button className="btn" onClick={() => void applyTemplate("SHORT_STRADDLE")} disabled={busy || !chainRows.length}>Short ATM straddle</button><button className="btn" onClick={() => void applyTemplate("LONG_STRADDLE")} disabled={busy || !chainRows.length}>Long ATM straddle</button></div>
        <div style={{ overflow: "auto", flex: 1, minHeight: 120 }}><table className="grid mono" style={{ width: "100%", fontSize: 10.5 }}><thead><tr><th>CALL</th><th style={{ background: "#FFF7ED" }}>STRIKE</th><th>PUT</th></tr></thead><tbody>{chainRows.map((row) => <tr key={row.strike}><td style={{ whiteSpace: "nowrap" }}><span>₹{row.ce?.ltp.toFixed(2) ?? "—"}</span>{row.ce && <div style={{ display: "inline-flex", gap: 3, marginLeft: 4 }}><button className="btn" disabled={busy} onClick={() => addLeg(row, "CE", "BUY")} style={{ padding: "2px 4px", fontSize: 9 }}>B</button><button className="btn" disabled={busy} onClick={() => addLeg(row, "CE", "SELL")} style={{ padding: "2px 4px", fontSize: 9 }}>S</button></div>}</td><td style={{ textAlign: "center", fontWeight: 700 }}>{row.strike}</td><td style={{ whiteSpace: "nowrap" }}><span>₹{row.pe?.ltp.toFixed(2) ?? "—"}</span>{row.pe && <div style={{ display: "inline-flex", gap: 3, marginLeft: 4 }}><button className="btn" disabled={busy} onClick={() => addLeg(row, "PE", "BUY")} style={{ padding: "2px 4px", fontSize: 9 }}>B</button><button className="btn" disabled={busy} onClick={() => addLeg(row, "PE", "SELL")} style={{ padding: "2px 4px", fontSize: 9 }}>S</button></div>}</td></tr>)}</tbody></table></div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 0, overflow: "auto" }}>
        <div style={{ ...card, display: "grid", gridTemplateColumns: "repeat(4,minmax(70px,1fr))", gap: 8 }}>
          <div><small style={{ color: "#78716C" }}>Replay time</small><div className="mono"><b>{currentTime}</b></div></div>
          <div><small style={{ color: "#78716C" }}>Open MTM</small><div className="mono" style={{ color: currentPnl >= 0 ? "#047857" : "#B91C1C" }}><b>₹{currentPnl.toFixed(2)}</b></div></div>
          <div><small style={{ color: "#78716C" }}>Max drawdown</small><div className="mono"><b>₹{maxDrawdown.toFixed(2)}</b></div></div>
          <div><small style={{ color: "#78716C" }}>Open legs · Δ</small><div className="mono"><b>{activeLegs.length} · {legs.reduce((sum, leg) => sum + (leg.closeTs === undefined || atTs < leg.closeTs ? leg.delta * leg.qty * (leg.side === "BUY" ? 1 : -1) : 0), 0).toFixed(2)}</b></div></div>
        </div>
        <div style={{ ...card, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn" disabled={!timeline.length} onClick={() => moveBy(-stepMinutes)}>−{stepMinutes}m</button>
          <button className="btn btn-primary" disabled={!timeline.length} onClick={() => setAutoPlay((v) => !v)}>{autoPlay ? <Pause size={13}/> : <Play size={13}/>} {autoPlay ? "Pause" : "Auto play"}</button>
          <button className="btn" disabled={!timeline.length} onClick={() => moveBy(stepMinutes)}>+{stepMinutes}m <FastForward size={12}/></button>
          <button className="btn" disabled={!activeLegs.length} onClick={() => { setLegs((current) => current.map((leg) => leg.closeTs === undefined ? { ...leg, closeTs: atTs, closePrice: quoteAt(leg, atTs) ?? leg.entry } : leg)); setAutoPlay(false); }}><Square size={11}/> Square off</button>
          <label style={{ fontSize: 11 }}>Step <select style={control} value={stepMinutes} onChange={(e) => setStepMinutes(Number(e.target.value))}>{[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>{m}m</option>)}</select></label>
          <label style={{ fontSize: 11 }}>Speed <select style={control} value={speedMs} onChange={(e) => setSpeedMs(Number(e.target.value))}><option value={2000}>0.5×</option><option value={1000}>1×</option><option value={500}>2×</option><option value={200}>5×</option></select></label>
        </div>
        <div style={{ ...card, padding: "8px 10px" }}><div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}><strong>Expiry payoff · illustrative</strong><span>spot ₹{spot.toLocaleString("en-IN")} · range ₹{payoffData[0]?.spot.toFixed(0) ?? "—"}–₹{payoffData.at(-1)?.spot.toFixed(0) ?? "—"}</span></div>{payoffData.length ? <svg viewBox="0 0 300 80" preserveAspectRatio="none" style={{ width: "100%", height: 80, overflow: "visible" }}><line x1="0" x2="300" y1={72 - ((0 - payoffMin) / Math.max(1, payoffMax - payoffMin)) * 64} y2={72 - ((0 - payoffMin) / Math.max(1, payoffMax - payoffMin)) * 64} stroke="#A8A29E" strokeDasharray="4 3"/><path d={payoffPath} fill="none" stroke="#EA580C" strokeWidth="2"/></svg> : <div style={{ height: 45, display: "grid", placeItems: "center", color: "#78716C", fontSize: 11 }}>Add legs to plot expiry payoff.</div>}<div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#78716C" }}><span>Range max ₹{payoffMax.toFixed(0)}</span><span>Range min ₹{payoffMin.toFixed(0)}</span><span>Expiry intrinsic only · excludes fees</span></div></div>
        <div style={{ ...card, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11 }}><span>Overall SL ₹</span><input type="number" style={{ ...control, width: 84 }} value={overallSl} onChange={(e) => setOverallSl(e.target.value)} placeholder="off"/><span>Target ₹</span><input type="number" style={{ ...control, width: 84 }} value={overallTarget} onChange={(e) => setOverallTarget(e.target.value)} placeholder="off"/><span style={{ color: "#78716C" }}>Triggers square-off during replay.</span></div>
        <div style={{ ...card, minHeight: 125, overflow: "auto", flex: 1 }}><div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}><strong>Strategy legs</strong><span className="mono" style={{ color: "#78716C", fontSize: 10 }}>{atLabel} IST · {timeline.length} bars</span></div>{legs.length ? legs.map((leg) => { const mark = leg.closeTs !== undefined && atTs >= leg.closeTs ? leg.closePrice : quoteAt(leg, atTs); return <div key={leg.id} style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", alignItems: "center", gap: 8, padding: "6px 0", borderTop: "1px solid #F4EDE4", fontSize: 11 }}><span><b style={{ color: leg.side === "BUY" ? "#047857" : "#B91C1C" }}>{leg.side}</b> {leg.strike} {leg.option_type} × {leg.qty}</span><span>Entry ₹{leg.entry.toFixed(2)}</span><span>Now ₹{(mark ?? leg.entry).toFixed(2)}</span><span className="mono" style={{ color: legPnl(leg, atTs) >= 0 ? "#047857" : "#B91C1C" }}>₹{legPnl(leg, atTs).toFixed(2)}</span><label>SL ₹<input type="number" placeholder="off" value={leg.stopLossPnl ?? ""} onChange={(e) => updateLegRisk(leg.id, "stopLossPnl", e.target.value)} style={{ ...control, width: 70, padding: 3 }}/></label><label>Target ₹<input type="number" placeholder="off" value={leg.targetPnl ?? ""} onChange={(e) => updateLegRisk(leg.id, "targetPnl", e.target.value)} style={{ ...control, width: 70, padding: 3 }}/></label>{leg.closeTs === undefined && <button className="btn" title="Close this leg" onClick={() => closeLeg(leg.id)} style={{ justifySelf: "end", padding: "2px 6px" }}><Trash2 size={11}/> Close</button>}</div> }) : <p style={{ color: "#78716C", fontSize: 12 }}>Choose a date, expiry and time, then add legs from the historical option chain.</p>}</div>
        {error && <div role="status" style={{ color: "#B91C1C", background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 7, padding: 8, fontSize: 11 }}>{error}</div>}
        {busy && <div style={{ color: "#9A3412", fontSize: 11 }}>Loading contract bars…</div>}
      </div>
    </div>
    <footer style={{ display: "flex", alignItems: "center", gap: 8 }}><input aria-label="Historical replay position" type="range" min={0} max={Math.max(0, timeline.length - 1)} value={Math.max(0, timeline.indexOf(atTs))} disabled={!timeline.length} onChange={(e) => setCurrentTs(timeline[Number(e.target.value)] || atTs)} style={{ flex: 1 }}/><span className="mono" style={{ fontSize: 10, color: "#78716C" }}>{timeline.length ? `${new Date(timeline[0] * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}–${new Date(timeline[timeline.length - 1] * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })}` : "Add a leg to load the replay timeline"}</span></footer>
  </section>;
}
