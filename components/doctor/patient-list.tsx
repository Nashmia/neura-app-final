"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertTriangle, ChevronRight, Info, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { FlagLevel, PatientOverview } from "@/lib/doctor-portal";
import { cn } from "@/lib/utils";

export type PatientRow = {
  id: string;
  name: string;
  age: number;
  dementiaStage: string;
  caregivers: string[];
  overview: PatientOverview;
};

const ATTENTION: Record<FlagLevel | "ok", { label: string; badge: string; dot: string }> = {
  high: { label: "Needs review", badge: "bg-red-50 text-red-700 border-red-200", dot: "bg-red-500" },
  medium: { label: "Keep an eye on", badge: "bg-amber-50 text-amber-800 border-amber-200", dot: "bg-amber-500" },
  info: { label: "For information", badge: "bg-blue-50 text-blue-800 border-blue-200", dot: "bg-blue-400" },
  ok: { label: "Stable", badge: "bg-teal-50 text-teal-800 border-teal-200", dot: "bg-teal-500" },
};
const FILTERS: { value: "all" | "attention"; label: string }[] = [
  { value: "all", label: "All patients" },
  { value: "attention", label: "Needs attention" },
];

/** The doctor's patients, most urgent first, with search and an attention filter. */
export function PatientList({ rows }: { rows: PatientRow[] }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "attention">("all");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!q || r.name.toLowerCase().includes(q) || r.caregivers.some((c) => c.toLowerCase().includes(q))) &&
        (filter === "all" || r.overview.attention === "high" || r.overview.attention === "medium")
    );
  }, [rows, query, filter]);

  return (
    <Card>
      <CardContent className="p-6">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-[1.35rem] text-ink">Patients</h2>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div role="radiogroup" aria-label="Filter patients" className="flex gap-1 rounded-full bg-surface p-1">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={filter === f.value}
                  onClick={() => setFilter(f.value)}
                  className={cn("rounded-full px-3 py-1.5 text-xs font-semibold transition", filter === f.value ? "bg-white text-navy shadow-sm" : "text-slate-500 hover:text-ink")}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <label className="relative">
              <span className="sr-only">Search patients</span>
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by patient or caregiver"
                className="h-10 w-full rounded-full border border-input bg-white pl-9 pr-4 text-sm text-ink focus-visible:border-periwinkle focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-periwinkle/25 sm:w-64"
              />
            </label>
          </div>
        </div>

        {shown.length === 0 ? (
          <p className="rounded-2xl bg-surface px-4 py-6 text-center text-sm text-slate-500">{rows.length ? "No patients match." : "No patients yet."}</p>
        ) : (
          <ul className="space-y-3">
            {shown.map((r) => {
              const a = ATTENTION[r.overview.attention];
              return (
                <li key={r.id}>
                  <Link href={`/doctor/patients/${encodeURIComponent(r.id)}`} className="group grid gap-4 rounded-3xl border border-border bg-surface p-4 transition hover:border-periwinkle hover:bg-white sm:grid-cols-[minmax(0,1.4fr)_160px_minmax(0,1.6fr)_auto] sm:items-center">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-white font-display text-xl text-navy">{r.name[0]}</span>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">{r.name}</p>
                        <p className="truncate text-xs text-slate-500">
                          {r.age} · {r.dementiaStage} · {r.caregivers.length ? `cared for by ${r.caregivers.join(", ")}` : "no caregiver listed"}
                        </p>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-xl font-semibold text-ink">{r.overview.latestScore === null ? "—" : `${r.overview.latestScore}%`}</span>
                        <span className="text-xs text-slate-500">{r.overview.daysSinceCheckIn === null ? "no check-ins" : r.overview.daysSinceCheckIn === 0 ? "today" : `${r.overview.daysSinceCheckIn}d ago`}</span>
                      </div>
                      <MiniSparkline values={r.overview.scores} />
                    </div>

                    <div className="flex min-w-0 flex-wrap gap-1.5">
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold", a.badge)}>
                        <span className={cn("size-2 rounded-full", a.dot)} aria-hidden />
                        {a.label}
                      </span>
                      {r.overview.flags.slice(0, 3).map((f) => (
                        <span key={f.label} title={f.detail} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs text-slate-600">
                          {f.level === "info" ? <Info className="size-3" aria-hidden /> : <AlertTriangle className={cn("size-3", f.level === "high" ? "text-red-600" : "text-amber-600")} aria-hidden />}
                          {f.label}
                        </span>
                      ))}
                    </div>

                    <ChevronRight className="hidden size-5 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-navy sm:block" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Check-in scores (%), oldest to newest, as a small line. */
function MiniSparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <div className="mt-1 h-6 text-[11px] text-slate-400">{values.length ? "1 check-in" : ""}</div>;
  const w = 140, h = 24;
  const points = values.map((v, i) => `${(i * w) / (values.length - 1)},${h - 2 - (v / 100) * (h - 4)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-1 h-6 w-full max-w-[140px]" role="img" aria-label={`Recent check-in scores: ${values.join("%, ")}%`}>
      <polyline points={points} fill="none" stroke="#3442a8" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
