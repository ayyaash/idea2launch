import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { applyTheme } from "../lib/theme";
import { IconButton } from "./ui";

const KEY = "i2l.theme";
const isDark = () => document.documentElement.classList.contains("dark");

/** One-tap light/dark switch for the no-login pages (share and sign links). Saves to the same
 *  setting as the app's own theme picker, so it sticks on this device. */
export function ThemeToggle({ className }: { className?: string }) {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const sync = () => setDark(isDark());
    window.addEventListener("i2l-theme", sync);
    return () => window.removeEventListener("i2l-theme", sync);
  }, []);
  const flip = () => {
    const next = isDark() ? "light" : "dark";
    try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
    applyTheme(next);
    window.dispatchEvent(new Event("i2l-theme"));
  };
  return (
    <IconButton label={dark ? "Light mode" : "Dark mode"} onClick={flip} className={className}>
      {dark ? <Sun className="size-5" /> : <Moon className="size-5" />}
    </IconButton>
  );
}
