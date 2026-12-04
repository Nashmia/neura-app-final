import { caregiverStrain, moodAnomaly } from "@/lib/journal-insights";
import { scoreTrend, type ScoreTrend } from "@/lib/score-trend";
import { summarizeVoiceTone, VOICE_LABEL_NAMES } from "@/lib/voice-tone";
import type { JournalEntry, Medication, Patient, QuizSession } from "@/lib/types";

/**
 * The doctor portal's view of one patient: headline numbers and the flags that decide who appears at
 * the top of the doctor's list. Built only from signals the app already computes (score trend and
 * z-score, mood anomaly, caregiver strain, voice tone) plus simple record checks. Pure, so it is
 * unit-tested; flags prompt a closer look and are never a diagnosis.
 */

export type FlagLevel = "high" | "medium" | "info";
export type Flag = { level: FlagLevel; label: string; detail: string };
export type PatientOverview = {
  latestScore: number | null; // % of the latest check-in
  latestCheckIn: string | null; // ISO date
  daysSinceCheckIn: number | null;
  checkInsLast30Days: number;
  scores: number[]; // last 10 check-ins, %, oldest first
  trend: ScoreTrend | null;
  pendingMedications: number;
  flags: Flag[];
  attention: FlagLevel | "ok"; // the most serious flag
};

const DAY = 24 * 60 * 60 * 1000;
const ORDER: Record<FlagLevel | "ok", number> = { high: 0, medium: 1, info: 2, ok: 3 };

export function patientOverview(
  data: { patient: Patient; sessions: QuizSession[]; journal: JournalEntry[]; medications: Medication[] },
  now = new Date()
): PatientOverview {
  const sessions = [...data.sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const pct = (s: QuizSession) => Math.round((s.score / s.total) * 100);
  const latest = sessions.at(-1);
  const trend = scoreTrend(sessions.slice(-7).map(pct));
  const daysSinceCheckIn = latest ? Math.floor((now.getTime() - Date.parse(latest.createdAt)) / DAY) : null;
  const pendingMedications = data.medications.filter((m) => m.status === "Pending").length;
  const flags: Flag[] = [];

  if (trend?.latestUnusuallyLow)
    flags.push({ level: "high", label: "Unusually low score", detail: `Latest check-in ${pct(latest!)}% is well below this patient's usual range (z = ${trend.latestZ}).` });
  if (trend?.status === "declining")
    flags.push({ level: "high", label: "Scores declining", detail: `About ${Math.abs(Math.round(trend.change))} points lower over the last ${trend.sessions} check-ins (least-squares trend).` });

  const mood = moodAnomaly(data.journal, now);
  if (mood?.unusual && mood.direction === "lower")
    flags.push({ level: "medium", label: "Mood lower than usual", detail: `This week's logged moods average ${mood.thisWeek}/5 against a usual ${mood.usual}/5.` });

  const strain = caregiverStrain(data.journal, now);
  if (strain?.elevated)
    flags.push({ level: "medium", label: "Caregiver under strain", detail: "The caregiver's recent notes have been consistently negative in tone (VADER); they may need support too." });

  if (daysSinceCheckIn === null) flags.push({ level: "info", label: "No check-ins yet", detail: "The caregiver hasn't completed a cognitive check-in with the patient." });
  else if (daysSinceCheckIn > 14) flags.push({ level: "medium", label: "Check-ins overdue", detail: `Last check-in ${daysSinceCheckIn} days ago.` });

  if (pendingMedications) flags.push({ level: "info", label: `${pendingMedications} dose${pendingMedications === 1 ? "" : "s"} pending`, detail: "Marked as not yet taken today in the medication list." });

  const tone = summarizeVoiceTone(sessions.filter((s) => s.voiceTone?.recordings).at(-1)?.voiceTone);
  if (tone && (tone.dominant === "sad" || tone.dominant === "ang"))
    flags.push({ level: "info", label: `Voice sounded ${VOICE_LABEL_NAMES[tone.dominant].toLowerCase()}`, detail: `In the latest spoken check-in (${Math.round(tone.shares[tone.dominant] * 100)}% of speaking time; rough on-device estimate).` });

  flags.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
  return {
    latestScore: latest ? pct(latest) : null,
    latestCheckIn: latest?.createdAt ?? null,
    daysSinceCheckIn,
    checkInsLast30Days: sessions.filter((s) => now.getTime() - Date.parse(s.createdAt) <= 30 * DAY).length,
    scores: sessions.slice(-10).map(pct),
    trend,
    pendingMedications,
    flags,
    attention: flags[0]?.level ?? "ok",
  };
}

/** Most urgent first; ties by the patient's name. */
export function byAttention<T extends { overview: PatientOverview; patient: Pick<Patient, "name"> }>(a: T, b: T) {
  return ORDER[a.overview.attention] - ORDER[b.overview.attention] || b.overview.flags.length - a.overview.flags.length || a.patient.name.localeCompare(b.patient.name);
}
