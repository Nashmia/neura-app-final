import { test } from "node:test";
import assert from "node:assert/strict";
import { byAttention, patientOverview } from "../lib/doctor-portal";
import type { JournalEntry, Medication, Patient, QuizSession } from "../lib/types";

const NOW = new Date("2026-12-04T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const patient = { id: "p1", name: "Margaret" } as Patient;
const session = (pct: number, ago: number, extra: Partial<QuizSession> = {}) => ({ id: `s${ago}`, score: pct / 10, total: 10, createdAt: daysAgo(ago), ...extra }) as QuizSession;

test("a falling, unusually low score is flagged high", () => {
  const sessions = [90, 88, 85, 86, 84, 60].map((p, i) => session(p, 12 - i * 2));
  const o = patientOverview({ patient, sessions, journal: [], medications: [] }, NOW);
  assert.equal(o.latestScore, 60);
  assert.equal(o.attention, "high");
  assert.ok(o.flags.some((f) => f.label === "Unusually low score"));
  assert.equal(o.daysSinceCheckIn, 2);
});

test("a steady patient with recent check-ins needs no attention", () => {
  const sessions = [80, 82, 80, 81, 80].map((p, i) => session(p, 10 - i * 2));
  const o = patientOverview({ patient, sessions, journal: [], medications: [] }, NOW);
  assert.equal(o.attention, "ok");
  assert.deepEqual(o.flags, []);
});

test("overdue check-ins, pending doses and a sad voice are flagged", () => {
  const sad = { recordings: 2, seconds: 10, neu: 2, hap: 0, ang: 0, sad: 8 };
  const sessions = [session(80, 30, { voiceTone: sad })];
  const medications = [{ status: "Pending" }, { status: "Taken" }] as Medication[];
  const o = patientOverview({ patient, sessions, journal: [], medications }, NOW);
  assert.equal(o.attention, "medium");
  assert.deepEqual(o.flags.map((f) => f.label), ["Check-ins overdue", "1 dose pending", "Voice sounded sad"]);
});

test("no check-ins at all is an info flag, and the list sorts by urgency", () => {
  const none = patientOverview({ patient, sessions: [], journal: [] as JournalEntry[], medications: [] }, NOW);
  assert.equal(none.attention, "info");
  const urgent = patientOverview({ patient, sessions: [90, 88, 85, 86, 84, 60].map((p, i) => session(p, 12 - i * 2)), journal: [], medications: [] }, NOW);
  const list = [
    { patient: { name: "Zed" }, overview: none },
    { patient: { name: "Amy" }, overview: urgent },
  ].sort(byAttention);
  assert.equal(list[0].patient.name, "Amy");
});
