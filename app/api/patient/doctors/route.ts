import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { readJsonBody } from "@/lib/chat-validation";
import { findPatientForUser, getCollections, withoutMongoId } from "@/lib/db";
import { notifySafely } from "@/lib/notifications";

/**
 * The patient's connected doctors, managed by any of the patient's caregivers.
 * A doctor is added by their Neura doctor-account email; once connected they can read this
 * patient's records in the doctor portal and write clinical notes, and nothing else.
 */

async function context() {
  const user = await getCurrentUser();
  if (!user) return { error: NextResponse.json({ error: "Please log in first." }, { status: 401 }) };
  const collections = await getCollections();
  const patient = await findPatientForUser(collections, user.id);
  if (!patient) return { error: NextResponse.json({ error: "Complete onboarding first." }, { status: 400 }) };
  return { user, collections, patient };
}

async function doctorList(collections: Awaited<ReturnType<typeof getCollections>>, ids: string[]) {
  const doctors = await Promise.all(ids.map((id) => collections.users.findOne({ id }, withoutMongoId)));
  // Only what a caregiver needs to recognise their doctor.
  return doctors.filter((d) => d?.role === "doctor").map((d) => ({ id: d!.id, name: d!.name, email: d!.email, clinic: d!.clinic ?? "" }));
}

export async function GET() {
  const c = await context();
  if ("error" in c) return c.error;
  return NextResponse.json({ doctors: await doctorList(c.collections, c.patient.doctorIds ?? []) });
}

const addSchema = z.object({ email: z.string().trim().toLowerCase().email() });

export async function POST(request: Request) {
  const c = await context();
  if ("error" in c) return c.error;
  const body = await readJsonBody(request, 2 * 1024);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = addSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: "Enter your doctor's email address." }, { status: 400 });

  const doctor = await c.collections.users.findOne({ email: parsed.data.email }, withoutMongoId);
  if (!doctor || doctor.role !== "doctor")
    return NextResponse.json({ error: "No Neura doctor account uses that email. Ask your doctor to sign up as a doctor first, then try again." }, { status: 404 });
  const doctorIds = c.patient.doctorIds ?? [];
  if (doctorIds.includes(doctor.id)) return NextResponse.json({ error: `${doctor.name} is already connected.` }, { status: 409 });
  if (doctorIds.length >= 10) return NextResponse.json({ error: "A patient can have up to 10 connected doctors." }, { status: 400 });

  const next = [...doctorIds, doctor.id];
  await c.collections.patients.updateOne({ id: c.patient.id }, { $set: { doctorIds: next, updatedAt: new Date().toISOString() } });
  await notifySafely(c.collections.notifications, [doctor.id], {
    kind: "doctor",
    title: "New patient connected",
    body: `${c.user.name} connected you to ${c.patient.name}'s care records.`,
    href: `/doctor/patients/${encodeURIComponent(c.patient.id)}`,
    key: `connect:${c.patient.id}:${doctor.id}:${Date.now()}`, // reconnecting later notifies again
  });
  return NextResponse.json({ doctors: await doctorList(c.collections, next) });
}

const removeSchema = z.object({ doctorId: z.string().min(1).max(100) });

export async function DELETE(request: Request) {
  const c = await context();
  if ("error" in c) return c.error;
  const body = await readJsonBody(request, 2 * 1024);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = removeSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const next = (c.patient.doctorIds ?? []).filter((id) => id !== parsed.data.doctorId);
  await c.collections.patients.updateOne({ id: c.patient.id }, { $set: { doctorIds: next, updatedAt: new Date().toISOString() } });
  return NextResponse.json({ doctors: await doctorList(c.collections, next) });
}
