import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { LayoutDashboard, FolderKanban, ListChecks, Users, Settings, LogOut, Menu, X, UserCircle, ChevronDown, Tags, Repeat, Sun, Moon, Monitor, FlaskConical, CalendarDays, ListTodo, FileStack, Wallet } from "lucide-react";
import { useTheme, type ThemePref } from "../lib/theme";
import { useAuth } from "../lib/auth";
import { useStore } from "../lib/store";
import { ROLE_LABEL } from "../lib/format";
import { canSeePayments } from "../lib/payments";
import { NotificationsBell } from "./Notifications";
import { Avatar, cx } from "./ui";
import { TaskPanelHost } from "./TaskPanel";
import { SearchBox } from "./SearchBox";
import { InstallApp } from "./InstallApp";
import { BirthdayOverlay, BirthdayPrompt } from "./Birthday";
import { EventPopups } from "./Events";
import { internPerson, setCurrentInternId, useCurrentIntern } from "../lib/interns";

export function Layout() {
  const { me, signOut } = useAuth();
  const { settings } = useStore();
  const intern = useCurrentIntern();
  const [navOpen, setNavOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [theme, setTheme] = useTheme();
  const loc = useLocation();
  const nav = useNavigate();
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setNavOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!menu) return;
    const f = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    document.addEventListener("mousedown", f); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", f); document.removeEventListener("keydown", k); };
  }, [menu]);

  type Link = { to: string; label: string; icon: typeof LayoutDashboard; end?: boolean };
  // grouped by kind of work, so ten links read as four short lists
  const groups: { label?: string; links: Link[] }[] = [
    { links: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
      { to: "/my-tasks", label: "My tasks", icon: ListChecks },
      { to: "/todos", label: "My to-dos", icon: ListTodo },
    ] },
    { label: "Projects", links: [
      { to: "/projects", label: "Projects", icon: FolderKanban },
      { to: "/templates", label: "Project Templates", icon: FileStack },
      { to: "/workload", label: "Workload", icon: Users },
    ] },
    { label: "R&D", links: [
      { to: "/trials", label: "R&D Trials", icon: FlaskConical },
      { to: "/events", label: "R&D Events", icon: CalendarDays },
      ...(canSeePayments(me) ? [{ to: "/payments", label: "Payment tracking", icon: Wallet }] : []),
    ] },
    ...(me?.role === "admin" ? [{ label: "Admin", links: [{ to: "/admin", label: "Admin panel", icon: Settings }] }]
      : me?.role === "manager" ? [{ label: "Admin", links: [{ to: "/admin", label: "Categories & plants", icon: Tags }] }] : []),
  ];
  const links = groups.flatMap((g) => g.links);

  return (
    <div className="flex h-full">
      {/* sidebar */}
      <aside className={cx(
        "fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-white transition-transform duration-300 ease-[var(--ease-out)] lg:static lg:w-60 lg:translate-x-0 lg:bg-transparent",
        navOpen ? "translate-x-0 shadow-pop" : "-translate-x-full")}>
        <div className="flex h-16 shrink-0 items-center gap-2 px-4">
          <NavLink to="/" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg" aria-label={settings.company_name || "Idea2Launch"}>
            <img src="/icon.png" alt="" className="size-9 shrink-0 dark:rounded-lg dark:bg-[#fff] dark:p-0.5" />
            <span className="min-w-0 leading-tight">
              <span className="block text-[15px] font-semibold tracking-tight text-navy-900">IDEA<span className="text-brand-500">2</span>LAUNCH</span>
              <span className="block truncate text-[11px] font-medium text-slate-500">Innovate · Develop · Launch</span>
            </span>
          </NavLink>
          <button className="grid size-10 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Close menu" onClick={() => setNavOpen(false)}><X className="size-5" /></button>
        </div>
        <nav className="no-scrollbar flex-1 overflow-y-auto px-3 pt-2 pb-3" aria-label="Sections">
          {groups.map((g, gi) => (
            <div key={gi} className={cx(gi > 0 && "mt-5")}>
              {g.label && <p className="mb-1 px-3 text-xs font-medium text-slate-500">{g.label}</p>}
              <div className="space-y-0.5">
                {g.links.map(({ to, label, icon: Icon, end }) => (
                  <NavLink key={to} to={to} end={end}
                    className={({ isActive }) => cx(
                      "relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm max-lg:h-11",
                      isActive ? "bg-white font-semibold text-ink shadow-card ring-1 ring-line max-lg:bg-brand-50 max-lg:shadow-none max-lg:ring-0"
                        : "font-medium text-slate-600 hover:bg-slate-900/[0.04] hover:text-ink dark:hover:bg-white/[0.04]")}>
                    {({ isActive }) => (<>
                      {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-brand-500" aria-hidden />}
                      <Icon className={cx("size-[18px] shrink-0", isActive ? "text-brand-500" : "text-slate-400")} />{label}
                    </>)}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="px-3 pt-2 pb-3"><InstallApp /></div>
      </aside>
      {navOpen && <div className="anim-fade fixed inset-0 z-30 bg-scrim/40 backdrop-blur-[2px] lg:hidden" onClick={() => setNavOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line-soft bg-canvas/85 px-3 backdrop-blur-md backdrop-saturate-150 sm:px-6 lg:h-16 lg:border-transparent lg:px-8">
          <NavLink to="/" className="flex shrink-0 items-center gap-1.5 lg:hidden" aria-label="Dashboard">
            <img src="/icon.png" alt="" className="size-7 dark:rounded-md dark:bg-[#fff] dark:p-0.5" />
            <span className="hidden text-sm font-semibold tracking-tight text-navy-900 min-[400px]:block">IDEA<span className="text-brand-500">2</span>LAUNCH</span>
          </NavLink>
          <div className="min-w-0 flex-1 lg:max-w-md"><SearchBox /></div>
          <div className="hidden flex-1 lg:block" />
          <NotificationsBell />
          <div className="relative" ref={menuRef}>
            <button onClick={() => setMenu((m) => !m)} className="flex items-center gap-2 rounded-full py-1 pr-1 pl-1 hover:bg-slate-900/[0.05] sm:rounded-lg sm:pr-2 dark:hover:bg-white/[0.05]" aria-label="Account menu" aria-expanded={menu}>
              <Avatar person={intern ? internPerson(intern) : me} size={30} />
              <span className="hidden text-left sm:block">
                <span className="block text-sm leading-tight font-medium text-slate-800">{intern ? intern.name : me?.full_name}</span>
                <span className="block text-[11px] leading-tight text-slate-500">{intern ? `${me?.job_title || "Intern"} · ${me?.full_name}` : me ? ROLE_LABEL[me.role] : ""}</span>
              </span>
              <ChevronDown className="hidden size-4 text-slate-400 sm:block" />
            </button>
            {menu && (
              <div className="anim-pop absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-xl bg-white py-1 shadow-pop ring-1 ring-line">
                <button className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm hover:bg-slate-50" onClick={() => { setMenu(false); nav("/account"); }}>
                  <UserCircle className="size-4" /> My account
                </button>
                {intern && me && (
                  <button className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm hover:bg-slate-50" onClick={() => { setMenu(false); setCurrentInternId(me.id, null); }}>
                    <Repeat className="size-4" /> <span className="min-w-0 flex-1 truncate text-left">Switch intern <span className="text-slate-500">(now {intern.name})</span></span>
                  </button>
                )}
                <div className="border-y border-line-soft px-4 py-2.5">
                  <p className="mb-1.5 text-xs font-medium text-slate-500">Appearance</p>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5" role="radiogroup" aria-label="Appearance">
                    {([["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "Auto", Monitor]] as [ThemePref, string, typeof Sun][]).map(([v, l, Icon]) => (
                      <button key={v} role="radio" aria-checked={theme === v} title={v === "system" ? "Match this device" : `${l} mode`} onClick={() => setTheme(v)}
                        className={cx("flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] font-semibold", theme === v ? "bg-white text-ink shadow-card" : "text-slate-500 hover:text-ink")}>
                        <Icon className="size-4" />{l}
                      </button>
                    ))}
                  </div>
                </div>
                <button className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm text-red-600 hover:bg-red-50" onClick={signOut}>
                  <LogOut className="size-4" /> Sign out
                </button>
              </div>
            )}
          </div>
        </header>
        <main className="min-w-0 flex-1 overflow-x-hidden px-4 pt-5 pb-28 sm:px-6 lg:px-8 lg:pt-2 lg:pb-10">
          <Outlet />
        </main>
        <BirthdayPrompt />
        <BirthdayOverlay />
        <EventPopups />
      </div>
      {/* phone bottom bar */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md backdrop-saturate-150 lg:hidden" aria-label="Main">
        {links.filter((l) => l.to !== "/todos" && l.to !== "/templates").slice(0, 4).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end}
            className={({ isActive }) => cx("group flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium active:scale-95", isActive ? "text-cta dark:text-brand-600" : "text-slate-500")}>
            {({ isActive }) => (<><span className={cx("grid h-7 w-12 place-items-center rounded-full transition-colors", isActive && "bg-brand-50")}><Icon className="size-5" strokeWidth={isActive ? 2.2 : 1.8} /></span>{label === "Dashboard" ? "Home" : label}</>)}
          </NavLink>
        ))}
        <button onClick={() => setNavOpen(true)} className="flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium text-slate-500 active:scale-95" aria-label="Open menu">
          <span className="grid h-7 w-12 place-items-center"><Menu className="size-5" strokeWidth={1.8} /></span>More
        </button>
      </nav>
      <TaskPanelHost />
    </div>
  );
}
