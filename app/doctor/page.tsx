import type { Metadata } from "next";
import { Activity, AlertTriangle, ClipboardCheck, Stethoscope, Users } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Card, CardContent } from "@/components/ui/card";
import { PatientList, type PatientRow } from "@/components/doctor/patient-list";
import { findPatientsForDoctor, getCollections, withoutMongoId } from "@/lib/db";
import { byAttention, patientOverview } from "@/lib/doctor-portal";
import { guard } from "@/lib/guard";

// Doctor portal home: every patient whose caregivers connected this doctor, most urgent first.
// Health information: always rendered fresh, never cached or indexed.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Doctor portal | Neura", robots: { index: false, follow: false } };

export default async function DoctorPortalPage() {
  const doctor = await guard("doctor", "/doctor");
  const collections = await getCollections();
  const patients = await findPatientsForDoctor(collections, doctor.id);

  const rows: PatientRow[] = await Promise.all(
    patients.map(async (patient) => {
      const q = { patientId: patient.id };
      const [sessions, journal, medications, caregivers] = await Promise.all([
        collections.quizSessions.find(q, withoutMongoId).toArray(),
        collections.journalEntries.find(q, withoutMongoId).toArray(),
        collections.medications.find(q, withoutMongoId).toArray(),
        Promise.all(patient.caregiverIds.map((id) => collections.users.findOne({ id }, withoutMongoId))),
      ]);
      return {
        id: patient.id,
        name: patient.name,
        age: patient.age,
        dementiaStage: patient.dementiaStage,
        caregivers: caregivers.filter(Boolean).map((u) => u!.name),
        overview: patientOverview({ patient, sessions, journal, medications }),
      };
    })
  );
  rows.sort((a, b) => byAttention({ ...a, patient: a }, { ...b, patient: b }));

  const needAttention = rows.filter((r) => r.overview.attention === "high" || r.overview.attention === "medium").length;
  const checkIns30 = rows.reduce((s, r) => s + r.overview.checkInsLast30Days, 0);
  const overdue = rows.filter((r) => r.overview.daysSinceCheckIn === null || r.overview.daysSinceCheckIn > 14).length;
  const metrics = [
    { label: "Patients", value: rows.length, helper: "Connected by their caregivers", icon: Users },
    { label: "Need attention", value: needAttention, helper: "Score, mood or carer-strain flags", icon: AlertTriangle },
    { label: "Check-ins", value: checkIns30, helper: "Completed in the last 30 days", icon: ClipboardCheck },
    { label: "Overdue", value: overdue, helper: "No check-in for over 14 days", icon: Activity },
  ];

  return (
    <AppShell
      variant="doctor"
      eyebrow="Doctor portal"
      title={<>Your <em>patients</em></>}
      description={`Signed in as ${doctor.name}${doctor.clinic ? `, ${doctor.clinic}` : ""}. Home records entered by caregivers, with flags from Neura's tracking models. Flags prompt a closer look; they are not a diagnosis.`}
    >
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {metrics.map((m) => (
            <Card key={m.label} className="h-full">
              <CardContent className="flex h-full flex-col p-5">
                <div className="mb-5 grid size-11 place-items-center rounded-full border border-periwinkle bg-white text-navy"><m.icon className="size-5" /></div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-ink">{m.label}</p>
                <p className="mt-1 text-[2rem] text-ink">{m.value}</p>
                <p className="mt-2 text-sm text-slate-500">{m.helper}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {rows.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center p-10 text-center">
              <span className="grid size-14 place-items-center rounded-full bg-lavender text-navy"><Stethoscope className="size-6" /></span>
              <h2 className="mt-4 text-[1.5rem] text-ink">No patients connected yet</h2>
              <p className="mt-2 max-w-lg text-slate-600">
                Ask your patients&apos; caregivers to open <strong>Profile &amp; settings → Doctors</strong> in Neura and add your account email,{" "}
                <strong className="text-ink">{doctor.email}</strong>. Their patient then appears here.
              </p>
            </CardContent>
          </Card>
        ) : (
          <PatientList rows={rows} />
        )}
      </div>
    </AppShell>
  );
}
