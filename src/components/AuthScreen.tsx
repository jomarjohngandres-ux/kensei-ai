import { useState } from "react";
import { redirectUrl, supabase } from "../lib/supabase";
import { Logo } from "./Icons";

type Tab = "signin" | "signup" | "reset";
export default function AuthScreen({ recovery, onDone }: { recovery: boolean; onDone: () => void }) {
  const [tab, setTab] = useState<Tab>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      if (recovery) {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        setMsg({ ok: true, text: "Password updated." }); onDone();
      } else if (tab === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (tab === "signup") {
        if (password.length < 10) throw new Error("Use at least 10 characters.");
        const { error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirectUrl() } });
        if (error) throw error;
        setMsg({ ok: true, text: "Check your inbox and click the verification link, then sign in." });
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
        if (error) throw error;
        setMsg({ ok: true, text: "If that account exists, a reset link has been sent." });
      }
    } catch (err: any) { setMsg({ ok: false, text: err.message ?? String(err) }); }
    finally { setBusy(false); }
  };

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <div className="auth-logo"><Logo size={52} /></div>
        <h1>KENSEI AI</h1>
        <p className="muted">Your Ultimate AI Assistant</p>
        {!recovery && <div className="tabs">{(["signin", "signup", "reset"] as Tab[]).map((t) => <button type="button" key={t} className={tab === t ? "on" : ""} onClick={() => { setTab(t); setMsg(null); }}>{t === "signin" ? "Sign in" : t === "signup" ? "Create account" : "Forgot password"}</button>)}</div>}
        {recovery && <p>Choose a new password.</p>}
        {!recovery && <input type="email" autoComplete="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />}
        {(recovery || tab !== "reset") && <input type="password" autoComplete={tab === "signup" || recovery ? "new-password" : "current-password"} required minLength={tab === "signin" ? 1 : 10} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        <button className="primary" disabled={busy}>{busy ? "Please wait…" : recovery ? "Update password" : tab === "signin" ? "Sign in" : tab === "signup" ? "Create account" : "Send reset link"}</button>
        {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
        <p className="fine">Email verification is required. Administrator roles are assigned only on the server.</p>
      </form>
    </div>
  );
}
