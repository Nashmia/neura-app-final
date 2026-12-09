import { createId, type DataCollection } from "@/lib/db";
import type { Appointment, Medication, Notification, Patient, QuizSession } from "@/lib/types";

/**
 * In-app notifications for caregivers and doctors (the bell in the sidebar).
 *   - Events are written when they happen: a doctor's clinical note, a doctor being connected, a
 *     check-in that needs review, a caregiver joining.
 *   - Reminders are worked out from the records when the bell is opened: doses still pending,
 *     an appointment in the next 48 hours, no check-in for a week.
 * Every notification has a `key`, and a key is stored only once per person, so a reminder that is
 * still true doesn't pile up and a retried request doesn't notify twice. The check alone isn't enough
 * when two requests arrive together, so the stored _id is the person + key: MongoDB refuses the second.
 */

export type NotificationInput = Pick<Notification, "kind" | "title" | "body" | "href" | "key">;

const DAY = 24 * 60 * 60 * 1000;

/** Saves one notification per recipient, skipping anyone who already has this key. */
export async function notify(notifications: DataCollection<Notification>, userIds: string[], input: NotificationInput, now = new Date()) {
  for (const userId of new Set(userIds)) {
    if (await notifications.findOne({ userId, key: input.key })) continue;
    const doc = { _id: `${userId}|${input.key}`, id: createId("notif"), userId, ...input, read: false, createdAt: now.toISOString() };
    try {
      await notifications.insertOne(doc as Notification);
    } catch (error) {
      // A concurrent request stored the same person + key first (MongoDB duplicate key): nothing to do.
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
}

/** Never lets a notification failure break the action that triggered it. */
export async function notifySafely(...args: Parameters<typeof notify>) {
  try {
    await notify(...args);
  } catch (error) {
    console.warn("Notification not saved:", error instanceof Error ? error.message : error);
  }
}

/** The reminders that apply to a caregiver right now. Pure, so it is unit-tested. */
export function caregiverReminders(
  data: { patient: Pick<Patient, "id" | "name">; medications: Pick<Medication, "status">[]; appointments: Pick<Appointment, "id" | "title" | "date" | "time" | "status" | "location">[]; sessions: Pick<QuizSession, "createdAt">[] },
  now = new Date()
): NotificationInput[] {
  const { patient } = data;
  const today = now.toISOString().slice(0, 10);
  const reminders: NotificationInput[] = [];

  const pending = data.medications.filter((m) => m.status === "Pending").length;
  if (pending)
    reminders.push({
      kind: "medication",
      title: "Medication reminder",
      body: `${pending} of ${data.medications.length} dose${data.medications.length === 1 ? "" : "s"} for ${patient.name} ${pending === 1 ? "is" : "are"} still marked pending.`,
      href: "/medications",
      key: `meds:${patient.id}:${today}`,
    });

  for (const a of data.appointments) {
    if (a.status !== "Upcoming") continue;
    const at = Date.parse(`${a.date}T${a.time || "09:00"}`);
    if (!Number.isFinite(at) || at < now.getTime() || at - now.getTime() > 2 * DAY) continue;
    const when = new Date(at).toISOString().slice(0, 10) === today ? "today" : "tomorrow";
    reminders.push({
      kind: "appointment",
      title: `Appointment ${when}`,
      body: `${a.title} at ${a.time}${a.location ? `, ${a.location}` : ""}.`,
      href: "/appointments",
      key: `appt:${a.id}`,
    });
  }

  const last = data.sessions.map((s) => Date.parse(s.createdAt)).filter(Number.isFinite).sort((x, y) => y - x)[0];
  if (last === undefined || now.getTime() - last > 7 * DAY)
    reminders.push({
      kind: "checkin",
      title: "Time for a check-in",
      body: last === undefined ? `Try a first cognitive check-in with ${patient.name}.` : `${patient.name}'s last check-in was ${Math.floor((now.getTime() - last) / DAY)} days ago.`,
      href: "/chat",
      // One reminder a week at most.
      key: `checkin:${patient.id}:${Math.floor(now.getTime() / (7 * DAY))}`,
    });

  return reminders;
}
