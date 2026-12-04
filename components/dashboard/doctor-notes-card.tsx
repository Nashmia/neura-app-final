import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

type Note = { id: string; doctorName: string; text: string; createdAt: string };

/** The latest notes the patient's connected doctors wrote in the doctor portal. */
export function DoctorNotesCard({ notes }: { notes: Note[] }) {
  return (
    <Card className="border-periwinkle">
      <CardContent className="p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[1.35rem] text-ink">From the doctor</h2>
          <Link href="/settings#doctors" className="text-primary" aria-label="Manage connected doctors"><Stethoscope className="size-5" /></Link>
        </div>
        <ul className="space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="rounded-2xl bg-lavender/60 p-4">
              <p className="text-xs font-semibold text-navy">{n.doctorName} · {new Date(n.createdAt).toLocaleDateString([], { day: "numeric", month: "short" })}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-800">{n.text}</p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
