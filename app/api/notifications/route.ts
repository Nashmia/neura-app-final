import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { readJsonBody } from "@/lib/chat-validation";
import { findPatientForUser, getCollections, withoutMongoId } from "@/lib/db";
import { caregiverReminders, notify } from "@/lib/notifications";

/** The signed-in person's notifications, newest first, with the unread count. Caregivers' reminders are refreshed first. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please log in first." }, { status: 401 });
  const collections = await getCollections();

  if (user.role !== "doctor") {
    const patient = await findPatientForUser(collections, user.id);
    if (patient) {
      const q = { patientId: patient.id };
      const [medications, appointments, sessions] = await Promise.all([
        collections.medications.find(q, withoutMongoId).toArray(),
        collections.appointments.find(q, withoutMongoId).toArray(),
        collections.quizSessions.find(q, withoutMongoId).toArray(),
      ]);
      for (const reminder of caregiverReminders({ patient, medications, appointments, sessions })) {
        await notify(collections.notifications, [user.id], reminder).catch(() => undefined);
      }
    }
  }

  const all = await collections.notifications.find({ userId: user.id }, withoutMongoId).toArray();
  all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return NextResponse.json({
    notifications: all.slice(0, 30).map(({ id, kind, title, body, href, read, createdAt }) => ({ id, kind, title, body, href, read, createdAt })),
    unread: all.filter((n) => !n.read).length,
  });
}

const readSchema = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(100) })]);

/** Marks the given notifications (or all of them) as read. Only ever the signed-in person's own. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please log in first." }, { status: 401 });
  const body = await readJsonBody(request, 8 * 1024);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
  const parsed = readSchema.safeParse(body.data);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const { notifications } = await getCollections();
  const unread = (await notifications.find({ userId: user.id, read: false }, withoutMongoId).toArray()).filter((n) => "all" in parsed.data || parsed.data.ids.includes(n.id));
  for (const n of unread) await notifications.updateOne({ id: n.id, userId: user.id }, { $set: { read: true } });
  return NextResponse.json({ marked: unread.length });
}
