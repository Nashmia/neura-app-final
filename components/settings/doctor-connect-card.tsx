"use client";

import { useEffect, useState } from "react";
import { Loader2, Stethoscope, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn, redirectToLogin } from "@/lib/utils";

type Doctor = { id: string; name: string; email: string; clinic: string };

/** Connect the patient to their doctors' Neura accounts (doctor portal access), or disconnect them. */
export function DoctorConnectCard() {
  const [doctors, setDoctors] = useState<Doctor[] | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function call(method: "GET" | "POST" | "DELETE", body?: object) {
    const r = await fetch("/api/patient/doctors", { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (r.status === 401) {
      redirectToLogin();
      return null;
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "That didn't work.");
    return d as { doctors: Doctor[] };
  }

  useEffect(() => {
    call("GET")
      .then((d) => d && setDoctors(d.doctors))
      .catch(() => setDoctors([]));
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || busy) return;
    setBusy("add");
    setMessage(null);
    try {
      const d = await call("POST", { email });
      if (!d) return;
      const added = d.doctors.find((doc) => doc.email === email.trim().toLowerCase());
      setDoctors(d.doctors);
      setEmail("");
      setMessage({ ok: true, text: `${added?.name ?? "Your doctor"} can now see this patient's records in the doctor portal.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error && err.message !== "Failed to fetch" ? err.message : "Couldn't reach the server. Please try again." });
    } finally {
      setBusy(null);
    }
  }

  async function remove(doctor: Doctor) {
    if (confirmRemove !== doctor.id) return setConfirmRemove(doctor.id);
    setBusy(doctor.id);
    setMessage(null);
    try {
      const d = await call("DELETE", { doctorId: doctor.id });
      if (!d) return;
      setDoctors(d.doctors);
      setMessage({ ok: true, text: `${doctor.name} no longer has access.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Couldn't remove the doctor." });
    } finally {
      setBusy(null);
      setConfirmRemove(null);
    }
  }

  return (
    <Card id="doctors" className="scroll-mt-24">
      <CardContent className="p-6">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full border border-periwinkle bg-white text-navy"><Stethoscope className="size-5" /></span>
          <div>
            <h2 className="text-[1.35rem] text-ink">Doctors</h2>
            <p className="text-sm text-slate-500">Connected doctors can follow the patient&apos;s records in their Neura doctor portal and leave you notes. They can&apos;t change anything.</p>
          </div>
        </div>

        {doctors === null ? (
          <p className="mt-4 text-sm text-slate-500">Loading…</p>
        ) : doctors.length > 0 ? (
          <ul className="mt-4 space-y-2">
            {doctors.map((d) => (
              <li key={d.id} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink">{d.name}</p>
                  <p className="truncate text-xs text-slate-500">{[d.clinic, d.email].filter(Boolean).join(" · ")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => remove(d)}
                  disabled={busy === d.id}
                  className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition", confirmRemove === d.id ? "bg-red-600 text-white" : "bg-white text-slate-600 hover:text-red-600")}
                >
                  {busy === d.id ? <Loader2 className="size-3 animate-spin" /> : <X className="size-3" />}
                  {confirmRemove === d.id ? "Confirm remove" : "Remove"}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 rounded-2xl bg-surface px-4 py-3 text-sm text-slate-600">No doctors connected yet.</p>
        )}

        <form onSubmit={add} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <label htmlFor="doctor-email" className="sr-only">Doctor&apos;s account email</label>
          <input
            id="doctor-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Doctor's Neura account email"
            className="h-12 min-w-0 flex-1 rounded-[12px] border border-input bg-white px-4 text-base text-ink transition hover:border-slate-300 focus-visible:border-periwinkle focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-periwinkle/25"
          />
          <Button disabled={!email.trim() || busy === "add"} className="h-12 shrink-0">
            {busy === "add" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <UserPlus className="mr-2 size-4" />}
            Connect doctor
          </Button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Your doctor needs a Neura doctor account first (Sign up → &ldquo;I&apos;m a doctor&rdquo;).</p>
        {message && <p role={message.ok ? "status" : "alert"} className={cn("mt-3 text-sm font-medium", message.ok ? "text-accent-ink" : "text-red-600")}>{message.text}</p>}
      </CardContent>
    </Card>
  );
}
