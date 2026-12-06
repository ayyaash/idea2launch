import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { BirthdayField, birthdayError } from "../components/BirthdayField";

/** Shown instead of the app until the person confirms their name and replaces the password their admin gave them. */
export default function SetPassword() {
  const { me, reloadMe, signOut } = useAuth();
  const [name, setName] = useState(me && me.full_name !== me.username ? me.full_name : "");
  const [title, setTitle] = useState(me?.job_title ?? "");
  const [bm, setBm] = useState<number | null>(me?.birth_month ?? null);
  const [bd, setBd] = useState<number | null>(me?.birth_day ?? null);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // a shared Intern login has no person's name: each intern picks theirs from the list after this
  const intern = me?.role === "intern";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!intern && !name.trim()) return setErr("Please enter your name.");
    const be = birthdayError(bm, bd);
    if (be) return setErr(be);
    if (pw.length < 8) return setErr("Use at least 8 characters.");
    if (pw !== pw2) return setErr("The two passwords don't match.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) {
      setBusy(false);
      return setErr(/different from the old/i.test(error.message)
        ? "Choose a password that's different from the one your admin gave you."
        : errorText(error));
    }
    const { error: e1 } = await supabase.from("profiles").update(intern
      ? { birthday_asked: true }
      : { full_name: name.trim(), job_title: title.trim(), birth_month: bm, birth_day: bd, birthday_asked: true }).eq("id", me!.id);
    if (e1) {
      setBusy(false);
      return setErr(errorText(e1));
    }
    const { error: e2 } = await supabase.rpc("password_changed");
    setBusy(false);
    if (e2) return setErr(errorText(e2));
    await reloadMe();
  }

  const field = "h-11 w-full rounded-lg bg-white px-3.5 text-ink shadow-card ring-1 ring-slate-300 hover:ring-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none";
  return (
    <div className="relative flex min-h-full items-center justify-center bg-canvas p-4 sm:p-8">
      <span className="absolute inset-x-0 top-0 h-1 bg-brand-500" aria-hidden />
      <div className="anim-dialog w-full max-w-sm rounded-2xl bg-white p-7 shadow-card ring-1 ring-line sm:p-8">
        <img src="/logo.png" alt="Idea2Launch" className="mx-auto mb-5 h-16 w-auto dark:rounded-2xl dark:bg-[#fff] dark:px-3 dark:py-1.5 dark:h-20" />
        <h1 className="text-xl font-semibold tracking-tight text-ink">Set up your account</h1>
        <p className="mt-1 mb-5 text-sm text-slate-600">
          {intern
            ? <>Welcome. This is a shared Intern login. Choose its password. After this, each intern picks their own name from a list.</>
            : <>Welcome, {me?.username}. Tell us your name and choose your own password. Your admin won't know it.</>}
        </p>
        <form onSubmit={submit} className="space-y-4">
          {!intern && <>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-slate-700">Your name</span>
            <input autoFocus autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required
              placeholder="e.g. Nimal Perera" className={field} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-slate-700">Job title <span className="font-normal text-slate-400">(optional)</span></span>
            <input autoComplete="organization-title" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. R&D Engineer" className={field} />
          </label>
          </>}
          {me?.role !== "intern" && <div>
            <span className="mb-1.5 block text-[13px] font-medium text-slate-700">Your birthday <span className="font-normal text-slate-400">(optional)</span></span>
            <BirthdayField plain={field} month={bm} day={bd} onChange={(m, d) => { setBm(m); setBd(d); }} />
            <span className="mt-1 block text-xs text-slate-500">Only the day and month, so the team can celebrate it. No year needed.</span>
          </div>}
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-slate-700">New password</span>
            <input type="password" autoFocus={intern} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required className={field} />
            <span className="mt-1 block text-xs text-slate-500">At least 8 characters.</span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-slate-700">Type it again</span>
            <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required className={field} />
          </label>
          {err && <p role="alert" className="anim-pop rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">{err}</p>}
          <button type="submit" disabled={busy}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cta font-medium text-on-accent hover:bg-cta-hover enabled:active:scale-[0.98] disabled:opacity-60">
            {busy && <Loader2 className="size-4 animate-spin" />} Save and continue
          </button>
        </form>
        <button onClick={signOut} className="mt-3 h-10 w-full text-center text-sm text-slate-500 hover:text-slate-700">Sign out</button>
      </div>
    </div>
  );
}
