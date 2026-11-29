import type { Category, Project } from "./types";

/** Two or three letters for a category: its short code, or the initials of its name. */
export function categoryCode(cat: Category | undefined | null): string {
  if (!cat) return "XX";
  if (cat.short_code?.trim()) return cat.short_code.trim().toUpperCase();
  return initials(cat.name);
}

export function initials(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return "XX";
  if (words.length === 1) return words[0].slice(0, 2).padEnd(2, "X");
  return (words[0][0] + words[1][0]);
}

/** Next free code RD-YY-CC-NN for a category and start date (the year comes from the start date). */
export function suggestCode(projects: Project[], cat: Category | undefined | null, startDate?: string | null): string {
  const year = (startDate && /^\d{4}/.test(startDate) ? startDate.slice(2, 4) : String(new Date().getFullYear()).slice(2));
  const prefix = `RD-${year}-${categoryCode(cat)}-`;
  const nums = projects
    .filter((p) => p.code.toUpperCase().startsWith(prefix))
    .map((p) => parseInt(p.code.slice(prefix.length), 10))
    .filter((n) => !isNaN(n));
  return `${prefix}${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, "0")}`;
}

/** True when a code looks like one this app suggested, so it can be updated as the form changes. */
export const isSuggestedCode = (code: string) => /^RD-\d{2}-[A-Z0-9]{1,4}-\d{2,}$/.test(code.trim().toUpperCase());
