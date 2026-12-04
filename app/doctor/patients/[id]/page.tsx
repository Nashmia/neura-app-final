import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, Mic } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ClinicalSummary } from "@/components/doctor/clinical-summary";
import { ClinicalNotes } from "@/components/doctor/clinical-notes";
import { PrintButton } from "@/components/doctor/print-button";
import { SpeechMarkersPanel } from "@/components/speech/speech-markers-panel";
import { VoiceTonePanel } from "@/components/speech/voice-tone-panel";
import { findPatientForDoctor, getCollections, withoutMongoId } from "@/lib/db";
import { latestDigest } from "@/lib/digest";
import { patientOverview } from "@/lib/doctor-portal";
import { guard } from "@/lib/guard";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Patient | Doctor portal | Neura", robots: { index: false, follow: false } };

export default async function DoctorPatientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const patientId = decodeURIComponent(id);
  const doctor = await guard("doctor", `/doctor/patients/${id}`);
  const collections = await getCollections();
  // Only patients whose caregivers connected this doctor; anything else is "not found".
  const patient = await findPatientForDoctor(collections, doctor.id, patientId);
  if (!patient) notFound();

  const q = { patientId: patient.id };
  const [medications, sessions, appointments, journal, caregivers, notes, digest] = await Promise.all([
    collections.medications.find(q, withoutMongoId).toArray(),
    collections.quizSessions.find(q, withoutMongoId).toArray(),
    collections.appointments.find(q, withoutMongoId).toArray(),
    collections.journalEntries.find(q, withoutMongoId).toArray(),
    Promise.all(patient.caregiverIds.map((cid) => collections.users.findOne({ id: cid }, withoutMongoId))),
    collections.clinicalNotes.find(q, withoutMongoId).toArray(),
    latestDigest(collections.careDigests, patient.id).catch(() => null),
  ]);
  const orderedSessions = [...sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const overview = patientOverview({ patient, sessions, journal, medications });
  const voiceSession = orderedSessions.filter((s) => s.speech?.recordings || s.voiceTone?.recordings).at(-1);
  const caregiverNames = caregivers.filter(Boolean).map((u) => u!.name);
  const visibleNotes = notes.filter((n) => n.text).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <AppShell
      variant="doctor"
      eyebrow="Patient record"
      title={<>{patient.name}</>}
      description={`Age ${patient.age} · ${patient.gender} · ${patient.dementiaStage} dementia · cared for by ${caregiverNames.join(" and ") || "their caregiver"}. Read-only: records are entered by the caregivers at home.`}
      actions={
        <>
          <Button asChild variant="outline" className="bg-white print:hidden">
            <Link href="/doctor"><ArrowLeft className="mr-1 size-4" />All patients</Link>
          </Button>
          <PrintButton />
        </>
      }
    >
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardContent className="p-6">
              <h2 className="text-[1.3rem] text-ink">What needs attention</h2>
              <p className="text-sm text-slate-500">From Neura&apos;s tracking models (score trend, mood anomaly, caregiver strain, voice tone) and the records. Prompts for a closer look, not a diagnosis.</p>
              {overview.flags.length === 0 ? (
                <p className="mt-4 flex items-center gap-2 rounded-2xl bg-teal-50 px-4 py-3 text-sm text-teal-900"><CheckCircle2 className="size-4" />Nothing flagged: recent records look stable.</p>
              ) : (
                <ul className="mt-4 space-y-2">
                  {overview.flags.map((f) => (
                    <li key={f.label} className={cn("flex gap-3 rounded-2xl px-4 py-3 text-sm", f.level === "high" ? "bg-red-50 text-red-900" : f.level === "medium" ? "bg-amber-50 text-amber-900" : "bg-blue-50 text-blue-900")}>
                      {f.level === "info" ? <Info className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
                      <span><span className="font-semibold">{f.label}.</span> {f.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <ClinicalSummary showPatientCard={false} patient={patient} medications={medications} sessions={orderedSessions} appointments={[...appointments].sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`))} journal={[...journal].sort((a, b) => b.createdAt.localeCompare(a.createdAt))} digest={digest} />
        </div>

        <aside className="min-w-0 space-y-6">
          <ClinicalNotes patientId={patient.id} doctorId={doctor.id} initial={visibleNotes} />
          {voiceSession && (
            <Card>
              <CardContent className="p-6">
                <div className="mb-4 flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full border border-periwinkle bg-white text-navy"><Mic className="size-5" /></span>
                  <div>
                    <h2 className="text-[1.3rem] text-ink">Speech in the latest spoken check-in</h2>
                    <p className="text-sm text-slate-500">{new Date(voiceSession.createdAt).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })} · measured from the recordings, not diagnostic.</p>
                  </div>
                </div>
                {voiceSession.speech && <SpeechMarkersPanel speech={voiceSession.speech} compact />}
                {voiceSession.voiceTone && <VoiceTonePanel tone={voiceSession.voiceTone} className="mt-5" />}
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
      <p className="mt-8 pb-4 text-center text-xs text-slate-500">Neura supports caregiving. It is not a medical device, and this record is not a diagnosis.</p>
    </AppShell>
  );
}
