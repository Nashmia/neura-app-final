import { config } from "dotenv";
config({ path: ".env.local" });

import crypto from "crypto";
import { hashPassword } from "../lib/auth";
import { findPatientForUser, getCollections, withoutMongoId } from "../lib/db";
import { getMongoDb } from "../lib/mongodb";
import type { ClinicalNote, JournalEntry, Medication, Patient, QuizSession, User } from "../lib/types";

/**
 * Demo doctor account for presentations: a doctor with three made-up patients (one needing review,
 * one to keep an eye on, one stable), so the doctor portal has something realistic to show.
 *
 *   npx tsx --conditions=react-server scripts/seed-demo-doctor.ts                         dry run (prints what it would add)
 *   npx tsx --conditions=react-server scripts/seed-demo-doctor.ts --apply                 adds the doctor and demo patients
 *   npx tsx --conditions=react-server scripts/seed-demo-doctor.ts --apply --connect <caregiver email>
 *                                                                                           also connects the doctor to that caregiver's patient
 *   npx tsx --conditions=react-server scripts/seed-demo-doctor.ts --remove                removes everything it added (MongoDB)
 *
 * The password is DEMO_DOCTOR_PASSWORD if set, otherwise a random one printed once. It is never stored
 * in the repository, because anyone who could read it could open the demo patients' records.
 * Every record this script writes has an id starting with "demo_". Dates are relative to the day it
 * runs, so the flags look current; reseed (--remove, then --apply) before a later demo.
 */

const DOCTOR_EMAIL = "demo.doctor@neura-demo.app";
const DOCTOR_ID = "demo_doctor_1";
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number, hour = 10) => {
  const d = new Date(Date.now() - days * DAY);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

type Demo = { patient: Patient; caregiver: User; sessions: QuizSession[]; journal: JournalEntry[]; medications: Medication[] };

async function demoPatient(n: number, p: { name: string; age: number; gender: string; stage: string; notes: string; carer: string }): Promise<Omit<Demo, "sessions" | "journal" | "medications">> {
  const now = new Date().toISOString();
  const caregiver: User = {
    id: `demo_cg_${n}`,
    name: p.carer,
    email: `demo.carer${n}@neura-demo.app`,
    phone: "00000000",
    // Random, never shown: demo caregivers exist only to own the demo patients, nobody logs in as them.
    passwordHash: await hashPassword(crypto.randomBytes(24).toString("hex")),
    createdAt: now,
    role: "caregiver",
  };
  const patient: Patient = {
    id: `demo_patient_${n}`, userId: caregiver.id, caregiverIds: [caregiver.id], name: p.name, age: p.age, gender: p.gender,
    dementiaStage: p.stage, notes: p.notes, contacts: [], familyCount: 0, friendsCount: 0, quizLength: 4, quizDifficulty: "easy",
    doctorIds: [DOCTOR_ID], createdAt: now, updatedAt: now,
  };
  return { patient, caregiver };
}

function records(patient: Patient, scores: number[], scoreDays: number[], extra: Partial<QuizSession>[], journal: [number, string, JournalEntry["moodTag"]?][], meds: [string, string, string, Medication["status"]][]) {
  const base = { userId: patient.userId, patientId: patient.id };
  return {
    sessions: scores.map((s, i) => ({ id: `${patient.id}_quiz_${i + 1}`, ...base, score: s, total: 4, summary: SUMMARIES[s], createdAt: ago(scoreDays[i], 11), ...(extra[i] ?? {}) })) as QuizSession[],
    journal: journal.map(([days, text, moodTag], i) => ({ id: `${patient.id}_journal_${i + 1}`, ...base, text, ...(moodTag ? { moodTag } : {}), createdAt: ago(days, 18) })) as JournalEntry[],
    medications: meds.map(([name, dosage, time, status], i) => ({ id: `${patient.id}_med_${i + 1}`, ...base, name, dosage, time, status })),
  };
}

const SUMMARIES: Record<number, string> = {
  4: "A settled session: answered every question, including the day and the season.",
  3: "Good recall of family and routine; missed one orientation question.",
  2: "Mixed session: recognised family but was unsure of the day and month.",
  1: "A difficult session: tired and muddled, needed lots of reassurance.",
  0: "Could not settle into the check-in today.",
};

async function build(): Promise<Demo[]> {
  // Needs review: scores falling to an unusually low one, a sad-sounding voice, and a strained carer.
  const robert = await demoPatient(1, { name: "Robert Hughes", age: 79, gender: "Male", stage: "Moderate", carer: "Linda Hughes", notes: "Retired engineer. Hearing aid in the right ear. More confused in the evenings since a chest infection in the autumn." });
  const robertData = records(
    robert.patient,
    [4, 4, 3, 4, 3, 3, 1],
    [20, 17, 14, 11, 8, 5, 2],
    [{}, {}, {}, {}, {}, {}, { voiceTone: { recordings: 3, seconds: 14, neu: 3, hap: 0, ang: 1.5, sad: 9.5 } }],
    [
      [1, "Awful night. He shouted at me at 3am and didn't know who I was. I'm exhausted and close to tears.", "Anxious"],
      [3, "Terrible day, he refused his tablets and got angry when I insisted. I feel hopeless and alone with this.", "Confused"],
      [5, "Another bad evening, upset and confused about where he was. I can't keep going like this.", "Confused"],
      [9, "Better morning, did the crossword together.", "Calm"],
      [16, "Lovely visit from our grandson, Robert was cheerful all afternoon.", "Happy"],
    ],
    [["Donepezil", "10mg", "08:00 AM", "Taken"], ["Amlodipine", "5mg", "08:00 AM", "Pending"], ["Memantine", "10mg", "09:00 PM", "Pending"]]
  );

  // Keep an eye on: no check-in for weeks, and this week's moods much lower than her usual weeks.
  const fatima = await demoPatient(2, { name: "Fatima Bibi", age: 84, gender: "Female", stage: "Moderate", carer: "Imran Ali", notes: "Speaks Urdu and some English. Enjoys tea with neighbours and old ghazals." });
  const fatimaData = records(
    fatima.patient,
    [3, 3, 3],
    [40, 33, 26],
    [],
    [
      [1, "Restless all afternoon, kept asking for her late husband.", "Anxious"],
      [3, "Didn't recognise the kitchen this morning and was worried.", "Confused"],
      [9, "Calm day, listened to her old ghazals.", "Calm"],
      [11, "Laughed with the neighbours over tea.", "Happy"],
      [16, "Peaceful afternoon in the garden.", "Calm"],
      [18, "Happy after a video call with her granddaughter.", "Happy"],
      [23, "Settled and content today.", "Calm"],
      [25, "Cheerful and chatty at lunch.", "Happy"],
    ],
    [["Rivastigmine", "4.6mg patch", "09:00 AM", "Taken"]]
  );

  // Stable: steady scores, regular check-ins, contented notes.
  const ahmed = await demoPatient(3, { name: "Ahmed Raza", age: 76, gender: "Male", stage: "Mild", carer: "Sana Raza", notes: "Early-stage. Still walks to the mosque with his son. Likes cricket on the radio." });
  const ahmedData = records(
    ahmed.patient,
    [3, 4, 3, 4, 4, 3],
    [17, 14, 11, 8, 5, 2],
    [],
    [
      [2, "Good day. Walked to the mosque with his son and listened to the cricket.", "Happy"],
      [6, "Quiet, settled evening at home.", "Calm"],
      [12, "Enjoyed his grandchildren's visit.", "Happy"],
    ],
    [["Donepezil", "5mg", "08:00 AM", "Taken"]]
  );

  return [
    { ...robert, ...robertData },
    { ...fatima, ...fatimaData },
    { ...ahmed, ...ahmedData },
  ];
}

function argValue(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const mode = process.argv.includes("--apply") ? "apply" : process.argv.includes("--remove") ? "remove" : "dry-run";
  const connectEmail = argValue("connect")?.toLowerCase();
  const c = await getCollections();
  console.log(`Database: ${process.env.MONGODB_URI ? "MongoDB" : "local JSON"} | mode: ${mode}`);

  if (mode === "remove") {
    if (!process.env.MONGODB_URI) throw new Error("--remove is implemented for MongoDB only.");
    const db = await getMongoDb();
    for (const name of ["quizSessions", "journalEntries", "medications", "clinicalNotes", "careDigests"]) {
      const r = await db.collection(name).deleteMany({ $or: [{ patientId: { $regex: "^demo_patient_" } }, { doctorId: DOCTOR_ID }] });
      console.log(`removed ${r.deletedCount} from ${name}`);
    }
    const patients = await db.collection("patients").deleteMany({ id: { $regex: "^demo_patient_" } });
    const users = await db.collection("users").deleteMany({ id: { $regex: "^demo_(doctor|cg)_" } });
    const unlinked = await db.collection("patients").updateMany({ doctorIds: DOCTOR_ID }, { $pull: { doctorIds: DOCTOR_ID } } as never);
    console.log(`removed ${patients.deletedCount} patients and ${users.deletedCount} accounts; disconnected the demo doctor from ${unlinked.modifiedCount} other patient(s)`);
    process.exit(0);
  }

  if (await c.users.findOne({ id: DOCTOR_ID })) {
    console.log(`The demo doctor already exists (${DOCTOR_EMAIL}); nothing added. Use --remove first to reseed.`);
    process.exit(0);
  }
  if ((await c.users.findOne({ email: DOCTOR_EMAIL })) || (await c.patients.findOne({ id: "demo_patient_1" }))) {
    throw new Error("Some demo records already exist without the demo doctor. Run --remove first.");
  }

  let connectPatient: Patient | null = null;
  if (connectEmail) {
    const carer = await c.users.findOne({ email: connectEmail }, withoutMongoId);
    if (!carer) throw new Error(`No account for ${connectEmail}`);
    connectPatient = await findPatientForUser(c, carer.id);
    if (!connectPatient) throw new Error(`${connectEmail} has no patient profile to connect.`);
  }

  const demos = await build();
  console.log(`would add: doctor ${DOCTOR_EMAIL}; patients ${demos.map((d) => `${d.patient.name} (${d.sessions.length} check-ins, ${d.journal.length} notes)`).join(", ")}; 1 clinical note${connectPatient ? `; connect to ${connectPatient.name}` : ""}`);
  if (mode === "dry-run") {
    console.log("Dry run only. Re-run with --apply to write.");
    process.exit(0);
  }

  const password = process.env.DEMO_DOCTOR_PASSWORD || crypto.randomBytes(9).toString("base64url");
  const doctor: User = {
    id: DOCTOR_ID, name: "Dr Sara Khan", email: DOCTOR_EMAIL, phone: "00000000", passwordHash: await hashPassword(password),
    createdAt: new Date().toISOString(), role: "doctor", clinic: "Neura Memory Clinic (demo)",
  };
  await c.users.insertOne(doctor);
  for (const d of demos) {
    await c.users.insertOne(d.caregiver);
    await c.patients.insertOne(d.patient);
    for (const s of d.sessions) await c.quizSessions.insertOne(s); // oldest first
    for (const j of d.journal) await c.journalEntries.insertOne(j);
    await c.medications.insertMany(d.medications);
  }
  const note: ClinicalNote = {
    id: "demo_note_1", patientId: "demo_patient_1", doctorId: DOCTOR_ID, doctorName: doctor.name, createdAt: ago(1, 15),
    text: "Scores have dropped sharply this week and evenings are harder. Please keep the evening routine steady, check for signs of infection (fever, pain passing water), and book a review this week. Linda, please also look after yourself: ask about respite care.",
  };
  await c.clinicalNotes.insertOne(note);
  if (connectPatient) {
    await c.patients.updateOne({ id: connectPatient.id }, { $set: { doctorIds: [...new Set([...(connectPatient.doctorIds ?? []), DOCTOR_ID])] } });
  }

  console.log("\nAdded. Demo doctor login (shown once, not stored anywhere else):");
  console.log(`  email:    ${DOCTOR_EMAIL}`);
  console.log(`  password: ${password}`);
  process.exit(0);
}

main().catch((error) => {
  console.error("Failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
