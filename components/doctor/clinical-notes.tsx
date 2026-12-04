"use client";

import { useState } from "react";
import { Loader2, NotebookPen, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn, redirectToLogin } from "@/lib/utils";

export type NoteView = { id: string; doctorId: string; doctorName: string; text: string; createdAt: string };

/** The doctor's clinical notes on a patient; the patient's caregivers see them on their dashboard. */
export function ClinicalNotes({ patientId, doctorId, initial }: { patientId: string; doctorId: string; initial: NoteView[] }) {
  const [notes, setNotes] = useState(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"save" | string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(method: "POST" | "DELETE", body: object) {
    const r = await fetch("/api/doctor/notes", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.status === 401) {
      redirectToLogin();
      return null;
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "That didn't save.");
    return d;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy("save");
    setStatus(null);
    try {
      const d = await send("POST", { patientId, text });
      if (!d) return;
      setNotes((n) => [d.note, ...n]);
      setText("");
      setStatus({ ok: true, text: "Note saved. The caregivers will see it on their dashboard." });
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error && err.message !== "Failed to fetch" ? err.message : "Couldn't reach the server. Your note is still here." });
    } finally {
      setBusy(null);
    }
  }

  async function withdraw(id: string) {
    setBusy(id);
    setStatus(null);
    try {
      if (!(await send("DELETE", { noteId: id }))) return;
      setNotes((n) => n.filter((note) => note.id !== id));
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : "Couldn't withdraw the note." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="print:hidden">
      <CardContent className="p-6">
        <div className="mb-4 flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full border border-periwinkle bg-white text-navy"><NotebookPen className="size-5" /></span>
          <div>
            <h2 className="text-[1.3rem] text-ink"><label htmlFor="clinical-note">Clinical notes</label></h2>
            <p className="text-sm text-slate-500">Advice or observations for the family. The patient&apos;s caregivers see these on their dashboard.</p>
          </div>
        </div>
        <form onSubmit={save} className="space-y-3">
          <textarea
            id="clinical-note"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            rows={4}
            placeholder="e.g. Scores have dipped this month. Please keep the evening routine steady and book a review if the confusion continues."
            className="w-full rounded-[12px] border border-input bg-white px-4 py-3 text-base text-ink transition hover:border-slate-300 focus-visible:border-periwinkle focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-periwinkle/25"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">{text.length}/2000</span>
            <Button disabled={!text.trim() || busy === "save"}>
              {busy === "save" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}
              Save note
            </Button>
          </div>
          {status && <p role={status.ok ? "status" : "alert"} className={cn("text-sm font-medium", status.ok ? "text-accent-ink" : "text-red-600")}>{status.text}</p>}
        </form>

        {notes.length > 0 && (
          <ul className="mt-6 space-y-3">
            {notes.map((n) => (
              <li key={n.id} className="rounded-2xl bg-surface p-4">
                <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
                  <span>{n.doctorName} · {new Date(n.createdAt).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                  {n.doctorId === doctorId && (
                    <button type="button" onClick={() => withdraw(n.id)} disabled={busy === n.id} className="font-semibold text-slate-500 underline-offset-2 hover:text-red-600 hover:underline">
                      {busy === n.id ? "Withdrawing…" : "Withdraw"}
                    </button>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap leading-6 text-slate-800">{n.text}</p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
