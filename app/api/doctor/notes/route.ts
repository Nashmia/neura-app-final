import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { readJsonBody } from "@/lib/chat-validation";
import { createId, findPatientForDoctor, getCollections, withoutMongoId } from "@/lib/db";
import { notifySafely } from "@/lib/notifications";
import type { ClinicalNote } from "@/lib/types";

/** Clinical notes: a connected doctor writes them on a patient; the patient's caregivers read them. */

const createSchema = z.object({ patientId: z.string().min(1).max(100), text: z.string().trim().min(1).max(2000) });
const deleteSchema = z.object({ noteId: z.string().min(1).max(100) });

async function doctor() {
  const user = await getCurrentUser();
  if (!user) return { error: NextResponse.json({ error: "Please log in first." }, { status: 401 }) };
  if (user.role !== "doctor") return { error: NextResponse.json({ error: "Only doctor accounts can write clinical notes." }, { status: 403 }) };
  return { user, collections: await getCollections() };
}

export async function POST(request: Request) {
  const d = await doctor();
  if ("error" in d) return d.error;
  const body = await readJsonBody(request, 8 * 1024);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = createSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: "Write a note of up to 2000 characters." }, { status: 400 });
  // 404 rather than 403, so a doctor can't probe which patient ids exist.
  const patient = await findPatientForDoctor(d.collections, d.user.id, parsed.data.patientId);
  if (!patient) return NextResponse.json({ error: "Patient not found." }, { status: 404 });

  const note: ClinicalNote = { id: createId("note"), patientId: parsed.data.patientId, doctorId: d.user.id, doctorName: d.user.name, text: parsed.data.text, createdAt: new Date().toISOString() };
  await d.collections.clinicalNotes.insertOne(note);
  await notifySafely(d.collections.notifications, patient.caregiverIds, {
    kind: "note",
    title: `New note from ${d.user.name}`,
    body: note.text.length > 140 ? `${note.text.slice(0, 137)}…` : note.text,
    href: "/dashboard",
    key: `note:${note.id}`,
  });
  return NextResponse.json({ note });
}

/** A doctor can withdraw their own notes (stored as an empty, withdrawn note so the history stays honest). */
export async function DELETE(request: Request) {
  const d = await doctor();
  if ("error" in d) return d.error;
  const body = await readJsonBody(request, 2 * 1024);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = deleteSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const note = await d.collections.clinicalNotes.findOne({ id: parsed.data.noteId, doctorId: d.user.id }, withoutMongoId);
  if (!note) return NextResponse.json({ error: "Note not found." }, { status: 404 });
  await d.collections.clinicalNotes.updateOne({ id: note.id }, { $set: { text: "" } });
  return NextResponse.json({ ok: true });
}
