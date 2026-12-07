import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { ArrowRight, LockKeyhole, LogIn, ShieldCheck } from "lucide-react";
import { authApi, backtestApi, type BacktestRunResponse } from "./shared/api";
import { BacktestReportWorkspace } from "./features/workstation/BacktestReportWorkspace";
import { UnifiedWorkstation } from "./features/workstation/UnifiedWorkstation";
import { TemplateStudio } from "./studio/TemplateStudio";

function StandaloneBacktestReport({ runId }: { runId: string }) {
  const [selectedId, setSelectedId] = useState(runId);
  const [data, setData] = useState<BacktestRunResponse | null>(null);

  useEffect(() => {
    if (!selectedId) return;
    backtestApi.getRun(selectedId).then(setData).catch(() => {});
  }, [selectedId]);

  return (
    <BacktestReportWorkspace
      runData={data}
      onSelectRunId={(nextId) => {
        setSelectedId(nextId);
        const url = new URL(window.location.href);
        url.searchParams.set("bt_report", nextId);
        window.history.replaceState(null, "", url.toString());
      }}
      onBackToBuilder={() => {
        window.location.href = "/";
      }}
      standalone
    />
  );
}

export function App() {
  const [auth, setAuth] = useState<{ configured: boolean; authenticated: boolean } | null>(null);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(true);
  const refreshAuth = () => {
    setAuthLoading(true);
    setAuthError("");
    authApi.status().then(setAuth).catch((error: unknown) => {
      setAuthError(error instanceof Error ? error.message : "Could not reach the Indian MT server.");
      setAuth(null);
    }).finally(() => setAuthLoading(false));
  };
  useEffect(() => {
    refreshAuth();
    const onRequired = () => { setAuth((current) => current ? { ...current, authenticated: false } : current); };
    window.addEventListener("imt:auth-required", onRequired);
    return () => window.removeEventListener("imt:auth-required", onRequired);
  }, []);

  if (authLoading) return <div style={loginPage}><div style={loginCard}><div style={brandMark}>IMT</div><p style={{ color: "#78716C", margin: 0 }}>Opening your workspace…</p></div></div>;
  if (!auth) return <main style={loginPage}><div style={loginCard}><div style={{ display: "flex", alignItems: "center", gap: 11 }}><div style={brandMark}>IMT</div><strong>Indian MT</strong></div><p style={{ color: "#78716C", fontSize: 12, lineHeight: 1.55 }}>Could not connect to the Indian MT backend. Start or restart the project services, then retry.</p><div role="alert" style={{ color: "#B91C1C", fontSize: 11.5, overflowWrap: "anywhere" }}>{authError}</div><button onClick={refreshAuth} style={loginButton}>Retry connection <ArrowRight size={15} /></button></div></main>;
  if (!auth.authenticated) return <LoginScreen configured={auth.configured} onSubmit={async (username, password) => {
    setAuthError("");
    try {
      const result = auth.configured ? await authApi.login(username, password) : await authApi.setup(username, password);
      setAuth({ configured: true, authenticated: result.authenticated });
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Sign-in failed.");
    }
  }} error={authError} />;

  const params = new URLSearchParams(window.location.search);
  const studioMode = params.get("studio") === "1";
  const btReportId = params.get("bt_report");

  if (studioMode) {
    return <TemplateStudio />;
  }

  if (btReportId) {
    return <StandaloneBacktestReport runId={btReportId} />;
  }

  return <UnifiedWorkstation onSignOut={async () => {
    await authApi.logout().catch(() => {});
    setAuth({ configured: true, authenticated: false });
  }} />;
}

function LoginScreen({ configured, error, onSubmit }: {
  configured: boolean;
  error?: string;
  onSubmit: (username: string, password: string) => void | Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const setup = !configured;
  return <main style={loginPage}>
    <form style={loginCard} onSubmit={async (event) => {
      event.preventDefault();
      setFormError("");
      if (setup && password !== confirm) { setFormError("Passwords do not match."); return; }
      setBusy(true);
      await onSubmit(username, password);
      setBusy(false);
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 11, marginBottom: 24 }}>
        <div style={brandMark}>IMT</div>
        <div><strong style={{ fontSize: 18 }}>Indian MT</strong><div style={{ fontSize: 12, color: "#78716C", marginTop: 2 }}>Quantitative Research &amp; Execution</div></div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#9A3412", fontWeight: 750, fontSize: 13 }}>
        {setup ? <ShieldCheck size={17} /> : <LockKeyhole size={17} />}
        {setup ? "Secure your local workspace" : "Sign in to your workspace"}
      </div>
      <p style={{ color: "#78716C", fontSize: 12, lineHeight: 1.55, margin: "7px 0 18px" }}>
        {setup ? "Create the Indian MT login used to open this workstation. Broker login remains a separate step inside the app." : "Your broker session is managed separately after you enter the workspace."}
      </p>
      <label style={loginLabel}>Username<input required minLength={3} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} style={loginInput} placeholder="Choose a username" /></label>
      <label style={loginLabel}>Password<input required minLength={10} type="password" autoComplete={setup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} style={loginInput} placeholder={setup ? "At least 10 characters" : "Your password"} /></label>
      {setup && <label style={loginLabel}>Confirm password<input required minLength={10} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} style={loginInput} placeholder="Enter the same password again" /></label>}
      {(formError || error) && <div role="alert" style={{ padding: 9, borderRadius: 8, background: "#FEF2F2", color: "#B91C1C", fontSize: 11.5, overflowWrap: "anywhere" }}>{formError || error}</div>}
      <button type="submit" disabled={busy} style={loginButton}>{busy ? "Please wait…" : setup ? "Create login & continue" : "Sign in"}{!busy && <><ArrowRight size={15} /><LogIn size={14} /></>}</button>
      <div style={{ marginTop: 14, fontSize: 10.5, color: "#A8A29E", textAlign: "center" }}>Local Indian MT access · Broker connection happens after sign-in</div>
    </form>
  </main>;
}

const loginPage: CSSProperties = { minHeight: "100vh", display: "grid", placeItems: "center", padding: 20, background: "radial-gradient(circle at 50% 30%, #FFF2E4 0, #FFFBF6 48%, #F7F3EE 100%)", fontFamily: "Inter, system-ui, sans-serif" };
const loginCard: CSSProperties = { width: "min(410px, 100%)", padding: 26, borderRadius: 16, border: "1px solid #F0DCC8", background: "rgba(255,255,255,.94)", boxShadow: "0 20px 65px rgba(124,45,18,.12)", display: "grid", gap: 12 };
const brandMark: CSSProperties = { width: 40, height: 40, display: "grid", placeItems: "center", borderRadius: 12, color: "white", background: "linear-gradient(145deg,#FB923C,#EA580C)", fontWeight: 900, fontSize: 11, boxShadow: "0 5px 14px rgba(234,88,12,.25)" };
const loginLabel: CSSProperties = { display: "grid", gap: 5, color: "#57534E", fontSize: 11.5, fontWeight: 700 };
const loginInput: CSSProperties = { height: 40, padding: "0 11px", borderRadius: 9, border: "1px solid #E9DCCF", background: "#FFFEFC", outlineColor: "#F97316", fontSize: 13 };
const loginButton: CSSProperties = { height: 42, border: 0, borderRadius: 9, background: "linear-gradient(120deg,#F97316,#EA580C)", color: "white", fontWeight: 800, fontSize: 12.5, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, cursor: "pointer", marginTop: 3 };

export default App;
