import { useEffect, useState } from "react";
import { Send, X } from "lucide-react";
import { apiFetch } from "../../shared/api";

type Turn = { role: "user" | "assistant"; text: string };
type AIUsage = { month: string; monthly_limit_usd: number; spent_usd: number; remaining_usd: number | null; enabled: boolean };

export function GeminiCopilot({ context, open, onClose }: { context: Record<string, unknown>; open: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [usage, setUsage] = useState<AIUsage | null>(null);
  const [budgetDraft, setBudgetDraft] = useState("");
  const [savingBudget, setSavingBudget] = useState(false);

  useEffect(() => {
    if (!open) return;
    void apiFetch<AIUsage>("/ai/usage-budget").then((value) => {
      setUsage(value);
      setBudgetDraft(value.monthly_limit_usd > 0 ? String(value.monthly_limit_usd) : "");
    }).catch(() => setUsage(null));
  }, [open]);

  async function saveBudget() {
    const amount = budgetDraft.trim() === "" ? 0 : Number(budgetDraft);
    if (!Number.isFinite(amount) || amount < 0 || amount > 100000) {
      setError("Enter a monthly budget from $0 to $100,000. Set $0 to disable the cap.");
      return;
    }
    setSavingBudget(true);
    setError("");
    try {
      const value = await apiFetch<AIUsage>("/ai/usage-budget", { method: "PUT", body: JSON.stringify({ monthly_limit_usd: amount }) });
      setUsage(value);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save AI budget");
    } finally {
      setSavingBudget(false);
    }
  }

  async function send() {
    const message = draft.trim();
    if (!message || busy) return;
    const next = [...turns, { role: "user" as const, text: message }];
    setTurns(next); setDraft(""); setBusy(true); setError("");
    try {
      const res = await apiFetch<{ answer: string; model: string; usage: AIUsage }>("/ai/chat", { method: "POST", body: JSON.stringify({ message, history: turns.slice(-12), context }) });
      setUsage(res.usage);
      setTurns([...next, { role: "assistant", text: res.answer }]);
    } catch (e) {
      const raw = e instanceof Error ? e.message : "AI request failed";
      try { const parsed = JSON.parse(raw); setError(String(parsed.detail || raw)); }
      catch { setError(raw); }
    }
    finally { setBusy(false); }
  }

  if (!open) return null;
  return <div role="dialog" aria-modal="true" aria-label="AI Copilot" style={{ position: "fixed", zIndex: 1100, inset: 0, background: "#11182755", display: "flex", justifyContent: "flex-end" }} onClick={onClose}>
      <section onClick={(e) => e.stopPropagation()} style={{ width: "min(520px, 96vw)", height: "100%", background: "#FFFCF8", boxShadow: "-12px 0 40px #0003", display: "flex", flexDirection: "column", padding: 16, gap: 12 }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><div><strong style={{ fontSize: 17 }}>Indian MT AI Copilot</strong><div style={{ color: "#6B7280", fontSize: 11 }}>Gemini · help, strategy guidance & read-only market questions</div></div><button className="btn" onClick={onClose} aria-label="Close AI"><X size={15}/></button></header>
        <div style={{ fontSize: 11, padding: 8, borderRadius: 8, background: "#F5F3FF", color: "#5B21B6" }}>AI can explain the workspace and help shape backtests. It cannot place or change orders. Live answers require connected broker data.</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 8, alignItems: "end", padding: 9, border: "1px solid #F1D5BE", borderRadius: 9, background: "#FFFBF7" }}>
          <label style={{ display: "grid", gap: 4, fontSize: 11, color: "#6B7280" }}>Monthly AI budget (USD)
            <input className="input" type="number" min="0" max="100000" step="0.5" value={budgetDraft} onChange={(e) => setBudgetDraft(e.target.value)} placeholder="0 = no cap" aria-label="Monthly AI budget in US dollars" />
          </label>
          <button className="btn" type="button" onClick={() => void saveBudget()} disabled={savingBudget}>{savingBudget ? "Saving…" : "Save limit"}</button>
          <div style={{ fontSize: 10, color: "#6B7280", textAlign: "right" }}>{usage ? `${usage.month}: $${usage.spent_usd.toFixed(4)} used${usage.enabled ? ` / $${usage.monthly_limit_usd.toFixed(2)}` : " · unlimited"}` : "Loading usage…"}<br/>Estimated from Gemini token usage</div>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "grid", alignContent: "start", gap: 8 }}>
          {!turns.length && <div style={{ color: "#6B7280", fontSize: 12 }}>Ask how to use the website, build a strategy, interpret a report, or search connected market data.</div>}
          {turns.map((turn, i) => <div key={i} style={{ padding: 9, borderRadius: 9, background: turn.role === "user" ? "#FFF0E5" : "white", border: "1px solid #EFE3D4", whiteSpace: "pre-wrap", fontSize: 12 }}><b>{turn.role === "user" ? "You" : "Copilot"}</b><div>{turn.text}</div></div>)}
          {busy && <div className="mono" style={{ fontSize: 11, color: "#6D28D9" }}>Thinking…</div>}{error && <div role="alert" style={{ color: "#B91C1C", fontSize: 11 }}>{error}</div>}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void send(); }} style={{ display: "flex", gap: 7 }}><textarea className="input" rows={2} maxLength={6000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ask about the website or strategy…" style={{ flex: 1, resize: "vertical" }} aria-label="Ask Indian MT AI Copilot"/><button className="btn btn-primary" disabled={busy || !draft.trim()} aria-label="Send to AI"><Send size={14}/></button></form>
      </section>
    </div>;
}
