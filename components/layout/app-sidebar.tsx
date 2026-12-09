"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LogOut, Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/layout/logo";
import { NotificationBell } from "@/components/layout/notification-bell";
import { doctorSidebarItems, sidebarItems } from "@/lib/frontend-data";
import { cn } from "@/lib/utils";

export type SidebarVariant = "caregiver" | "doctor";

const FOOTER: Record<SidebarVariant, { title: string; text: string }> = {
  caregiver: { title: "Care workspace", text: "Review progress, update medicines, and start patient-friendly quizzes." },
  doctor: { title: "Doctor portal", text: "Follow your patients' home care between appointments. Records are entered by their caregivers." },
};

function SidebarContent({ onNavigate, variant }: { onNavigate?: () => void; variant: SidebarVariant }) {
  const pathname = usePathname();
  const items = variant === "doctor" ? doctorSidebarItems : sidebarItems;
  const [signingOut, setSigningOut] = useState(false);

  // A full page replace (not client navigation) so no signed-in screen stays in
  // memory or in the Back button's cache after the session cookie is cleared.
  async function logout() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.replace("/login");
    }
  }

  return (
    <div className="flex h-full flex-col">
      <nav className="space-y-1">
        {items.map((item) => {
          const Icon = item.icon;
          // The doctor's patient pages live under /doctor/patients, so "My patients" stays highlighted there.
          const active = pathname === item.href || (item.href === "/doctor" && pathname.startsWith("/doctor/patients"));
          return (
            <Link
              key={item.label}
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-full px-4 py-2.5 text-sm transition",
                active ? "bg-periwinkle font-medium text-navy" : "text-white/75 hover:bg-white/[0.07] hover:text-white"
              )}
            >
              <Icon className="size-[18px]" strokeWidth={1.8} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto rounded-[1.25rem] border border-white/10 bg-white/[0.05] p-5">
        <h3 className="text-lg text-white">{FOOTER[variant].title}</h3>
        <p className="mt-1.5 text-[13px] leading-5 text-white/65">{FOOTER[variant].text}</p>
        <button onClick={logout} disabled={signingOut} className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-full bg-periwinkle text-sm font-medium text-navy transition hover:bg-[#9dadff] disabled:opacity-70">
          <LogOut className="size-4" /> {signingOut ? "Signing out..." : "Logout"}
        </button>
      </div>
    </div>
  );
}

/** Navy sidebar on large screens; a top bar with a slide-in menu on smaller ones. */
export function AppSidebar({ variant = "caregiver" }: { variant?: SidebarVariant }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[264px] flex-col bg-navy px-5 pb-5 pt-7 lg:flex">
        <div className="mb-9 flex items-center justify-between px-2">
          <Logo tone="light" />
          <NotificationBell placement="sidebar" />
        </div>
        <SidebarContent variant={variant} />
      </aside>

      <div className="sticky top-0 z-40 flex h-16 items-center justify-between bg-navy px-4 lg:hidden">
        <Logo tone="light" textClassName="text-[1.4rem]" />
        <div className="flex items-center gap-1">
          <NotificationBell placement="topbar" />
          <button onClick={() => setOpen(true)} aria-label="Open menu" className="grid size-10 place-items-center rounded-full text-white hover:bg-white/10"><Menu className="size-5" /></button>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button aria-label="Close menu" onClick={() => setOpen(false)} className="absolute inset-0 bg-navy-deep/60 backdrop-blur-sm" />
          <div className="animate-rise absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col bg-navy px-5 pb-5 pt-5">
            <div className="mb-7 flex items-center justify-between px-2">
              <Logo tone="light" textClassName="text-[1.4rem]" />
              <button onClick={() => setOpen(false)} aria-label="Close menu" className="grid size-9 place-items-center rounded-full text-white hover:bg-white/10"><X className="size-5" /></button>
            </div>
            <SidebarContent variant={variant} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}
