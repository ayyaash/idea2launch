import { useState } from "react";
import { Loader2, Eye, EyeOff, GanttChart, FlaskConical, Users } from "lucide-react";
import { useAuth } from "../lib/auth";
import { isConfigured } from "../lib/supabase";
import { InstallApp } from "../components/InstallApp";

export default function Login() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    const error = await signIn(username, password);
    setBusy(false);
    if (error) setErr(error);
  }

  const field = "h-11 w-full rounded-lg bg-white px-3.5 text-ink shadow-card ring-1 ring-slate-300 hover:ring-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none";
  return (
    <div className="grid min-h-full bg-canvas lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-deep p-12 text-[#fff] lg:flex">
        <span className="absolute inset-x-0 top-0 h-1 bg-brand-500" aria-hidden />
        {/* soft brand glow, bottom right */}
        <span className="pointer-events-none absolute -right-40 -bottom-40 size-[28rem] rounded-full bg-brand-500/15 blur-3xl" aria-hidden />
        <span className="relative text-sm font-semibold tracking-tight">IDEA<span className="text-brand-400">2</span>LAUNCH</span>
        <div className="relative max-w-sm">
          <p className="text-[32px] leading-[1.15] font-semibold tracking-tight">Every R&amp;D project, from first idea to launch.</p>
          <p className="mt-4 text-[15px] leading-relaxed text-[#fff]/70">One place for the Atlas Axillia R&amp;D team.</p>
          <ul className="mt-10 space-y-4 text-sm text-[#fff]/85">
            {([[GanttChart, "Projects, tasks and timelines"], [FlaskConical, "R&D trials with signed trial forms"], [Users, "Team workload at a glance"]] as const).map(([Icon, t]) => (
              <li key={t} className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-lg bg-[#fff]/10 ring-1 ring-[#fff]/10"><Icon className="size-[18px] text-brand-300" /></span>{t}</li>
            ))}
          </ul>
        </div>
        <span className="relative text-xs text-[#fff]/50">Atlas Axillia · Research and Development</span>
      </aside>
      <div className="flex items-center justify-center px-5 py-10 sm:p-8">
      <div className="anim-dialog w-full max-w-[360px]">
        <img src="/logo.png" alt="Idea2Launch" className="mx-auto mb-8 h-20 w-auto dark:rounded-2xl dark:bg-[#fff] dark:px-4 dark:py-2 dark:h-24" />
        <h1 className="text-center text-2xl font-semibold tracking-tight text-ink">Welcome back</h1>
        <p className="mt-1.5 mb-7 text-center text-sm text-slate-500">Sign in with the username your admin gave you.</p>
        {!isConfigured && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            The app isn't connected to its database yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see SETUP.md).
          </p>
        )}
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-slate-700">Username</span>
            <input autoFocus autoCapitalize="none" autoCorrect="off" autoComplete="username" spellCheck={false} value={username}
              onChange={(e) => setUsername(e.target.value)} required className={field} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-slate-700">Password</span>
            <span className="relative block">
              <input type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className={field + " pr-11"} />
              <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
                className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-slate-400 hover:text-slate-700">
                {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
              </button>
            </span>
          </label>
          {err && <p role="alert" className="anim-pop rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">{err}</p>}
          <button type="submit" disabled={busy}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cta font-medium text-on-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(201,79,0,0.25)] hover:bg-cta-hover enabled:active:scale-[0.98] disabled:opacity-60">
            {busy && <Loader2 className="size-4 animate-spin" />} {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="mt-6 text-center text-xs text-slate-500">Forgot your password? Ask your admin to reset it.</p>
        <InstallApp className="mt-3 justify-center" />
      </div>
      </div>
    </div>
  );
}
