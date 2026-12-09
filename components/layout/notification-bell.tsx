"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Bell, BellRing, CalendarCheck, Brain, NotebookPen, Pill, Stethoscope, UserPlus } from "lucide-react";
import { cn } from "@/lib/utils";

type Item = { id: string; kind: string; title: string; body: string; href: string; read: boolean; createdAt: string };

const ICONS: Record<string, typeof Bell> = {
  note: NotebookPen, doctor: Stethoscope, flag: AlertTriangle, caregiver: UserPlus, medication: Pill, appointment: CalendarCheck, checkin: Brain,
};
const POLL_MS = 60_000;
const DESKTOP_KEY = "neura-desktop-alerts";

function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}

// The bell appears twice on each page (desktop sidebar, mobile top bar) and the dashboard has a feed:
// requests made at the same moment share one fetch instead of each calling the server.
let inFlight: Promise<{ notifications: Item[]; unread: number } | null> | null = null;
function fetchNotifications() {
  inFlight ??= fetch("/api/notifications", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .finally(() => setTimeout(() => (inFlight = null), 1000));
  return inFlight;
}

/** Loads the signed-in person's notifications and refreshes them every minute. */
function useNotifications() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [unread, setUnread] = useState(0);
  const load = useCallback(async () => {
    const d = await fetchNotifications();
    if (!d) return null;
    setItems(d.notifications);
    setUnread(d.unread);
    return d.notifications;
  }, []);
  const markRead = useCallback(async (body: { all: true } | { ids: string[] }) => {
    setItems((list) => list?.map((n) => ("all" in body || body.ids.includes(n.id) ? { ...n, read: true } : n)) ?? null);
    setUnread((u) => ("all" in body ? 0 : Math.max(0, u - body.ids.length)));
    await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
  }, []);
  return { items, unread, load, markRead };
}

function NotificationItems({ items, onOpen }: { items: Item[]; onOpen: (n: Item) => void }) {
  return (
    <ul className="divide-y divide-border">
      {items.map((n) => {
        const Icon = ICONS[n.kind] ?? Bell;
        return (
          <li key={n.id}>
            <Link href={n.href} onClick={() => onOpen(n)} className={cn("flex gap-3 px-4 py-3 transition hover:bg-surface", !n.read && "bg-lavender/40")}>
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-full border bg-white", n.kind === "flag" ? "border-red-200 text-red-600" : "border-periwinkle text-navy")}>
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className={cn("text-sm text-ink", !n.read && "font-semibold")}>{n.title}</span>
                  <span className="shrink-0 text-[11px] text-slate-500">{timeAgo(n.createdAt)}</span>
                </span>
                <span className="mt-0.5 block text-[13px] leading-5 text-slate-600">{n.body}</span>
              </span>
              {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The bell in the sidebar (and the mobile top bar): unread count, a dropdown of recent notifications,
 * and optional desktop alerts while Neura is open in a tab (the browser's Notification API).
 */
export function NotificationBell({ placement = "sidebar" }: { placement?: "sidebar" | "topbar" }) {
  const { items, unread, load, markRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setDesktop(localStorage.getItem(DESKTOP_KEY) === "on" && "Notification" in window && Notification.permission === "granted");
    } catch {
      // storage blocked: desktop alerts stay off
    }
  }, []);

  // Poll, and pop up a desktop alert for anything new since the last look.
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const list = await load();
      if (!list || stop) return;
      if (seen.current && desktop) {
        for (const n of list.filter((x) => !x.read && !seen.current!.has(x.id)).slice(0, 3)) {
          try {
            const alert = new Notification(n.title, { body: n.body, tag: n.id, icon: "/icon.svg" });
            alert.onclick = () => {
              window.focus();
              window.location.href = n.href;
            };
          } catch {
            // some browsers only allow notifications from a service worker
          }
        }
      }
      seen.current = new Set(list.map((n) => n.id));
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [load, desktop]);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function toggleDesktop() {
    if (!("Notification" in window)) return;
    if (desktop) {
      setDesktop(false);
      try { localStorage.setItem(DESKTOP_KEY, "off"); } catch { /* ignore */ }
      return;
    }
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    const on = permission === "granted";
    setDesktop(on);
    try { localStorage.setItem(DESKTOP_KEY, on ? "on" : "off"); } catch { /* ignore */ }
  }

  const desktopSupported = typeof window !== "undefined" && "Notification" in window;
  const Icon = unread ? BellRing : Bell;

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) load();
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        className="relative grid size-10 place-items-center rounded-full text-white transition hover:bg-white/10"
      >
        <Icon className="size-5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[11px] font-semibold leading-none text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className={cn(
            "z-[60] overflow-hidden rounded-3xl border border-border bg-white text-left shadow-[0_30px_60px_-30px_rgba(31,37,92,0.45)]",
            // On phones the panel spans the screen under the top bar, so it never runs off the edge.
            placement === "sidebar" ? "absolute left-full top-0 ml-3 w-[380px]" : "fixed inset-x-4 top-[4.5rem]"
          )}
        >
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <h2 className="text-base font-semibold text-ink">Notifications</h2>
            {unread > 0 && (
              <button type="button" onClick={() => markRead({ all: true })} className="text-xs font-semibold text-primary underline-offset-2 hover:underline">
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {items === null ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">Loading…</p>
            ) : items.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">You&apos;re all caught up.</p>
            ) : (
              <NotificationItems
                items={items}
                onOpen={(n) => {
                  if (!n.read) markRead({ ids: [n.id] });
                  setOpen(false);
                }}
              />
            )}
          </div>
          {desktopSupported && (
            <div className="border-t border-border px-4 py-3">
              <button type="button" onClick={toggleDesktop} aria-pressed={desktop} className="text-xs font-semibold text-slate-600 hover:text-navy">
                {desktop ? "Desktop alerts on · turn off" : "Turn on desktop alerts while Neura is open"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The latest notifications as a dashboard card's body. */
export function NotificationFeed({ limit = 4 }: { limit?: number }) {
  const { items, load, markRead } = useNotifications();
  useEffect(() => {
    load();
  }, [load]);
  if (items === null) return <p className="text-sm text-slate-500">Loading…</p>;
  if (items.length === 0) return <p className="text-sm text-slate-500">You&apos;re all caught up.</p>;
  return (
    <div className="-mx-6 -mb-6">
      <NotificationItems items={items.slice(0, limit)} onOpen={(n) => !n.read && markRead({ ids: [n.id] })} />
    </div>
  );
}
