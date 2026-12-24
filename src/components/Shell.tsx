"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { ModeSwitch } from "./ModeSwitch";
import { useCorpus } from "./CorpusContext";
import { ThemeSwitch } from "./ThemeSwitch";
import type { Account } from "@/auth";
import { signOutAction } from "@/app/actions";
import { SIDE_DEFAULT, SIDE_KEY, SIDE_MAX, SIDE_MIN } from "@/lib/sideWidth";

const PanelIcon = ({ open }: { open: boolean }) => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="16" rx="2" /><path d={open ? "M9 4v16M15 10l-2 2 2 2" : "M9 4v16M13 10l2 2-2 2"} />
  </svg>
);

const clampWidth = (w: number) => Math.round(Math.min(Math.max(w, SIDE_MIN), Math.min(SIDE_MAX, window.innerWidth / 2)));
function applyWidth(w: number | null) {
  const root = document.documentElement.style;
  if (w === null) root.removeProperty("--side-w"); else root.setProperty("--side-w", `${w}px`);
  try { if (w === null) localStorage.removeItem(SIDE_KEY); else localStorage.setItem(SIDE_KEY, String(w)); } catch {}
}
const currentWidth = (el: HTMLElement | null) => Math.round(el?.getBoundingClientRect().width ?? SIDE_DEFAULT);

/** Drag handle on the sidebar's right edge (wide screens only): drag or arrow keys resize, double-click resets. */
function SideResizer({ side }: { side: RefObject<HTMLElement | null> }) {
  const [width, setWidth] = useState<number | null>(null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  useEffect(() => setWidth(currentWidth(side.current)), [side]);

  const set = (w: number | null) => { applyWidth(w); setWidth(w ?? currentWidth(side.current)); };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: currentWidth(side.current) };
    document.documentElement.classList.add("side-resizing");
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) set(clampWidth(drag.current.w + e.clientX - drag.current.x));
  };
  const end = () => { drag.current = null; document.documentElement.classList.remove("side-resizing"); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const w = currentWidth(side.current), step = e.shiftKey ? 64 : 16;
    const next = { ArrowLeft: w - step, ArrowRight: w + step, Home: SIDE_MIN, End: SIDE_MAX }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    set(clampWidth(next));
  };

  return (
    <div
      className="side-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize side menu"
      aria-valuemin={SIDE_MIN}
      aria-valuemax={SIDE_MAX}
      aria-valuenow={width ?? SIDE_DEFAULT}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => set(null)}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * App frame shared by the agent and direct pages: a collapsible sidebar (title, page-specific
 * content, theme switch, account) and a top row holding only the sidebar toggle and the mode switch.
 * `topExtra` renders at the right of the top row while the sidebar is closed.
 */
export function Shell({ mode, account, side, sideLabel, topExtra, startOpen = true, children }: {
  /** Null on pages that belong to neither. */
  mode: "agent" | "direct" | null;
  account: Account;
  side?: ReactNode;
  sideLabel: string;
  topExtra?: (openSide: () => void) => ReactNode;
  startOpen?: boolean;
  children: ReactNode;
}) {
  const { name } = useCorpus();
  const [open, setOpen] = useState(startOpen);
  const sideRef = useRef<HTMLElement>(null);
  useEffect(() => { if (window.matchMedia("(max-width: 900px)").matches) setOpen(false); }, []);

  return (
    <div className="shell">
      {open && <div className="side-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
      {open && (
        <nav className="side" aria-label={sideLabel} ref={sideRef}>
          <SideResizer side={sideRef} />
          <div className="side-head">
            <span className="side-brand">{name}</span>
            <button type="button" className="icon-btn" aria-label="Hide side menu" onClick={() => setOpen(false)}><PanelIcon open /></button>
          </div>
          <div className="side-body">{side}</div>
          <div className="side-foot">
            <ThemeSwitch />
            {account.admin && <Link className="btn" href="/admin">Manage users</Link>}
            {!account.signedIn && <Link className="btn" href="/signin">Sign in</Link>}
            {account.name && (
              <div className="side-user">
                <span>{account.name}</span>
                <form action={signOutAction}>
                  <button className="btn" type="submit">Sign out</button>
                </form>
              </div>
            )}
          </div>
        </nav>
      )}
      <div className="shell-main">
        <header className="chat-top">
          {!open && <button type="button" className="icon-btn boxed" aria-label="Show side menu" onClick={() => setOpen(true)}><PanelIcon open={false} /></button>}
          <ModeSwitch mode={mode} />
          {!open && topExtra && <div className="top-extra">{topExtra(() => setOpen(true))}</div>}
        </header>
        {children}
      </div>
    </div>
  );
}
