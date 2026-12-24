"use client";

import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { THEME_KEY, type Theme } from "@/lib/theme";

const icon = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
const OPTIONS: { value: Theme; label: string; svg: ReactNode }[] = [
  { value: "light", label: "Light", svg: <svg {...icon}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg> },
  { value: "dark", label: "Dark", svg: <svg {...icon}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg> },
  { value: "system", label: "System", svg: <svg {...icon}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg> },
];

function apply(theme: Theme) {
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
}
const saved = (): Theme => {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
};

/** Light / dark / system, as a radio group of icon buttons. */
export function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>("system");
  const labelId = useId();
  useEffect(() => {
    setTheme(saved());
    // keep other tabs in step
    const onStorage = (e: StorageEvent) => { if (e.key === THEME_KEY || e.key === null) { const t = saved(); apply(t); setTheme(t); } };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const choose = (t: Theme) => {
    apply(t);
    setTheme(t);
    try { if (t === "system") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, t); } catch {}
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = (OPTIONS.findIndex((o) => o.value === theme) + step + OPTIONS.length) % OPTIONS.length;
    choose(OPTIONS[i].value);
    (e.currentTarget.querySelectorAll("button")[i] as HTMLButtonElement | undefined)?.focus();
  };

  return (
    <div className="theme-row">
      <span id={labelId}>Theme</span>
      <div className="theme-switch" role="radiogroup" aria-labelledby={labelId} onKeyDown={onKeyDown}>
        {OPTIONS.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={theme === o.value} aria-label={o.label} title={o.label}
            tabIndex={theme === o.value ? 0 : -1} onClick={() => choose(o.value)}>
            {o.svg}
          </button>
        ))}
      </div>
    </div>
  );
}
