import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Card, CardContent } from "@/components/ui/card";
import { PrintButton } from "@/components/doctor/print-button";
import { getCollections } from "@/lib/db";
import { loadDoctorView } from "@/lib/doctor-share";
import { latestDigest } from "@/lib/digest";
import { formatTimestamp } from "@/lib/assistant-context";
import { ClinicalSummary } from "@/components/doctor/clinical-summary";

// Read-only clinical summary opened from a caregiver's doctor share link. No account needed;
// never indexed or cached, since it contains health information.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Clinical summary | Neura", robots: { index: false, follow: false } };

export default async function DoctorPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const collections = await getCollections();
  const view = await loadDoctorView(collections, decodeURIComponent(code));

  if (!view.ok) {
    const text = {
      invalid: "This link isn't valid. Please check you copied the whole link.",
      expired: "This link has expired. Doctor links last 7 days; ask the caregiver for a new one.",
      revoked: "The caregiver has turned this link off. Ask them for a new one if you still need access.",
    }[view.reason];
    return (
      <main className="grid min-h-screen place-items-center bg-background px-4">
        <Card className="max-w-md">
          <CardContent className="p-8 text-center">
            <Logo className="mx-auto mb-6 justify-center" />
            <h1 className="text-[1.6rem] text-ink">Summary unavailable</h1>
            <p className="mt-3 text-slate-600">{text}</p>
          </CardContent>
        </Card>
      </main>
    );
  }

  const { patient, medications, sessions, appointments, journal, caregivers, expiresAt } = view;
  const digest = await latestDigest(collections.careDigests, patient.id).catch(() => null);

  return (
    <main className="min-h-screen bg-background px-4 py-8 print:bg-white print:py-0">
      <div className="mx-auto max-w-4xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <Logo />
          <PrintButton />
        </header>

        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-border bg-white px-5 py-4 text-sm text-slate-600">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-accent-ink" />
          <p>
            Read-only clinical summary shared by {caregivers.length ? caregivers.join(" and ") : "the caregiver"} through Neura. Records are entered by the caregiver at home.
            This link stops working on <strong className="text-ink">{formatTimestamp(new Date(expiresAt).toISOString())}</strong> or when the caregiver revokes it.
          </p>
        </div>

        <ClinicalSummary patient={patient} medications={medications} sessions={sessions} appointments={appointments} journal={journal} digest={digest} />

        <p className="mt-8 pb-8 text-center text-xs text-slate-500">Neura supports caregiving. It is not a medical device, and this summary is not a diagnosis.</p>
      </div>
    </main>
  );
}
