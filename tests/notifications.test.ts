import { after, test } from "node:test";
import assert from "node:assert/strict";
import { useTempJsonDb } from "./helpers";
import { getCollections } from "../lib/db";
import { caregiverReminders, notify } from "../lib/notifications";
import type { Appointment, Medication } from "../lib/types";

after(useTempJsonDb());

const NOW = new Date("2026-12-09T08:00:00Z");
const patient = { id: "p1", name: "Jane" };

test("reminds about pending doses, near appointments and an overdue check-in", () => {
  const r = caregiverReminders({
    patient,
    medications: [{ status: "Pending" }, { status: "Taken" }] as Medication[],
    appointments: [
      { id: "a1", title: "GP check-up", date: "2026-12-10", time: "11:00", status: "Upcoming", location: "Clinic" },
      { id: "a2", title: "Far away", date: "2026-12-20", time: "11:00", status: "Upcoming" },
      { id: "a3", title: "Cancelled", date: "2026-12-09", time: "15:00", status: "Cancelled" },
    ] as Appointment[],
    sessions: [{ createdAt: "2026-11-25T10:00:00Z" }],
  }, NOW);
  assert.deepEqual(r.map((n) => n.kind), ["medication", "appointment", "checkin"]);
  assert.equal(r[0].body, "1 of 2 doses for Jane is still marked pending.");
  assert.equal(r[1].title, "Appointment tomorrow");
  assert.equal(r[1].key, "appt:a1");
  assert.match(r[2].body, /13 days ago/);
});

test("nothing to remind about when everything is up to date", () => {
  const r = caregiverReminders({ patient, medications: [{ status: "Taken" }] as Medication[], appointments: [], sessions: [{ createdAt: "2026-12-08T10:00:00Z" }] }, NOW);
  assert.deepEqual(r, []);
});

test("a key is stored once per person", async () => {
  const { notifications } = await getCollections();
  const input = { kind: "note" as const, title: "New note", body: "b", href: "/dashboard", key: "note:n1" };
  await notify(notifications, ["u1", "u2", "u1"], input, NOW);
  await notify(notifications, ["u1"], input, NOW); // retried: no duplicate
  assert.equal((await notifications.find({ key: "note:n1" }).toArray()).length, 2);
});

test("the local JSON store keeps every write when many arrive at once", async () => {
  const { notifications } = await getCollections();
  await Promise.all(Array.from({ length: 25 }, (_, i) => notify(notifications, [`burst-user-${i}`], { kind: "checkin", title: "t", body: "b", href: "/", key: "burst" })));
  assert.equal((await notifications.find({ key: "burst" }).toArray()).length, 25);
});
