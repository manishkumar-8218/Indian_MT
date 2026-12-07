import { useEffect, useState } from "react";
import { apiFetch } from "../../shared/api";

interface AIJob {
  id: string;
  prompt: string;
  status: string;
  run_id: string | null;
  summary_md: string | null;
}

export function AICopilotDrawer({
  open,
  onOpenRun,
}: {
  open: boolean;
  onOpenRun: (runId: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [jobs, setJobs] = useState<AIJob[]>([]);

  async function refresh() {
    const r = await apiFetch<{ jobs: AIJob[] }>("/ai/jobs");
    setJobs(r.jobs);
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  async function submitPrompt() {
    if (!prompt.trim()) return;
    await apiFetch("/ai/jobs", { method: "POST", body: JSON.stringify({ prompt }) });
    setPrompt("");
    await refresh();
  }

  if (!open) return null;

  return (
    <aside
      className="panel"
      style={{
        width: 320,
        borderTop: "none",
        borderRight: "none",
        borderBottom: "none",
        display: "flex",
        flexDirection: "column",
        padding: 12,
        gap: 10,
      }}
    >
      <div>
        <div style={{ fontWeight: 600, fontSize: 13 }}>AI Copilot Bridge</div>
        <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
          Synced with Antigravity IDE (`indian-mt-mcp`). Queue a prompt here or ask Antigravity directly.
        </div>
      </div>

      <textarea
        className="input"
        rows={3}
        placeholder="e.g. Backtest Nifty 9:20 straddle with 25% SL and 2 RE-COST re-entries across 2025..."
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <button className="btn btn-primary" onClick={submitPrompt}>
        Queue for Antigravity
      </button>

      <div style={{ flex: 1, overflowY: "auto", display: "grid", gap: 8, alignContent: "start" }}>
        {jobs.map((j) => (
          <div key={j.id} style={{ border: "1px solid var(--border-hairline)", padding: 8, borderRadius: 3 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
              <span className="mono" style={{ color: j.status === "DONE" ? "var(--tick-up)" : "var(--accent-amber)" }}>
                {j.status}
              </span>
              {j.run_id && (
                <button className="btn" style={{ padding: "2px 6px", fontSize: 11 }} onClick={() => onOpenRun(j.run_id!)}>
                  Open result
                </button>
              )}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>{j.prompt}</div>
            {j.summary_md && (
              <div style={{ fontSize: 11, color: "var(--text-secondary)", marginTop: 6, whiteSpace: "pre-wrap" }}>
                {j.summary_md}
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
