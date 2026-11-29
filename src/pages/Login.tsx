import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { isConfigured } from "../lib/supabase";
import { InstallApp } from "../components/InstallApp";

export default function Login() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    const error = await signIn(username, password);
    setBusy(false);
    if (error) setErr(error);
  }

  return (
    <div className="grid min-h-full bg-canvas lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-deep p-12 text-[#fff] lg:flex">
        <span className="absolute inset-x-0 top-0 h-1 bg-brand-500" aria-hidden />
        <span className="text-sm font-semibold tracking-tight">IDEA<span className="text-brand-400">2</span>LAUNCH</span>
        <div className="max-w-sm">
          <p className="text-[28px] leading-tight font-semibold tracking-tight">Every R&amp;D project, from first idea to launch</p>
          <p className="mt-4 text-sm leading-relaxed text-[#fff]/70">Projects, tasks, timelines, trials and team workload for the Atlas Axillia R&amp;D team, in one place.</p>
        </div>
        <span className="text-xs text-[#fff]/50">Atlas Axillia · Research and Development</span>
      </aside>
      <div className="flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 shadow-card ring-1 ring-line sm:p-8">
        <img src="/logo.png" alt="Idea2Launch" className="mx-auto mb-6 h-20 w-auto dark:rounded-2xl dark:bg-[#fff] dark:px-4 dark:py-2 dark:h-24" />
        <h1 className="mb-5 text-center text-lg font-semibold text-ink">Sign in</h1>
        {!isConfigured && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            The app isn't connected to its database yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see SETUP.md).
          </p>
        )}
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Username</span>
            <input autoFocus autoCapitalize="none" autoCorrect="off" autoComplete="username" value={username}
              onChange={(e) => setUsername(e.target.value)} required
              className="w-full rounded-lg bg-white px-3 py-2.5 text-ink ring-1 ring-slate-300 focus:ring-2 focus:ring-brand-500 focus:outline-none focus-visible:outline-none" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Password</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required
              className="w-full rounded-lg bg-white px-3 py-2.5 text-ink ring-1 ring-slate-300 focus:ring-2 focus:ring-brand-500 focus:outline-none focus-visible:outline-none" />
          </label>
          {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
          <button type="submit" disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-cta py-2.5 font-medium text-on-accent hover:bg-cta-hover disabled:opacity-60">
            {busy && <Loader2 className="size-4 animate-spin" />} Sign in
          </button>
        </form>
        <p className="mt-5 text-center text-xs text-slate-500">Forgot your password? Ask your admin to reset it.</p>
        <InstallApp className="mt-3 justify-center" />
      </div>
      </div>
    </div>
  );
}
