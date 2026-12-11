/**
 * The prompt sent to Whisper with each voice answer. Whisper reads its prompt as the text that came
 * just before the recording, so it uses it as a vocabulary and style hint:
 *   - the question being answered, so the answer is heard in context ("autumn", not "Zum");
 *   - the patient's and family's names, so "Priya" is heard as a name rather than "I pray";
 *   - a few fillers, so Whisper keeps the "um"/"uh" the speech markers count.
 * Whisper only uses the last 224 tokens of a prompt, so each part is kept short.
 *
 * The prompt is written as finished sentences on purpose. An open lead-in such as
 * "Answer: Umm, let me think... uh, well," invites Whisper to continue it, so on a silent or
 * noisy recording it invented whole answers ("I don't know.", "I'm not sure if I can do this.").
 * A "Question:" label leaked into transcripts the same way. Tested against Groq's
 * whisper-large-v3: with this form silence comes back empty and fillers are still kept.
 */
export function transcriptionPrompt(question: string, names: string[]): string {
  const cleanQuestion = question.replace(/\s+/g, " ").replace(/"/g, "'").trim().slice(0, 300);
  const cleanNames = [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 20).join(", ");
  return [
    cleanQuestion && `The caregiver asked: "${cleanQuestion}"`,
    cleanNames && `Names that may come up: ${cleanNames}.`,
    "Umm, uh, hmm, well.",
  ]
    .filter(Boolean)
    .join(" ");
}

export type WhisperSegment = { text?: string; start?: number; end?: number; no_speech_prob?: number; avg_logprob?: number; compression_ratio?: number };

/**
 * Whether Whisper most likely made a segment up, by OpenAI's own decoding thresholds: probably not
 * speech and low confidence, or so repetitive it compresses too well (a looping hallucination).
 */
export function isMadeUpSegment(s: WhisperSegment): boolean {
  const silent = (s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -1;
  const looping = (s.compression_ratio ?? 0) > 2.4;
  return silent || looping || isKnownSilencePhrase(s.text ?? "");
}

/**
 * Lines Whisper is known to produce from silence or noise, learned from the subtitle credits and
 * video outros in its training data (e.g. "Subtitles by the Amara.org community"). Nobody answering
 * a care check-in says these, so a segment containing one is dropped.
 */
const SILENCE_PHRASES = [
  /amara\s*\.?\s*org/i,
  /\bsub(title|titles|titled)\s+(by|provided|created|from)\b/i,
  /\b(captions?|captioning|transcription|transcribed|translated|translation)\s+by\b/i,
  /\bthanks?\s+(you\s+)?(so\s+much\s+)?for\s+watching\b/i,
  /\b(please\s+)?(like\s+(and|&)\s+)?subscribe\b/i,
  /\bdon'?t\s+forget\s+to\s+(like|subscribe)\b/i,
];

export function isKnownSilencePhrase(text: string): boolean {
  return SILENCE_PHRASES.some((p) => p.test(text));
}

/**
 * Whisper's text without the segments it most likely made up, or "" when no real words are left
 * (silence often comes back as just "." or "..."). The first letter is capitalised.
 */
export function cleanTranscript(text: string | undefined, segments?: WhisperSegment[]): string {
  let out = text ?? "";
  if (Array.isArray(segments) && segments.some(isMadeUpSegment)) {
    out = segments.filter((s) => !isMadeUpSegment(s)).map((s) => s.text ?? "").join("");
  } else if (!segments?.length && isKnownSilencePhrase(out)) {
    out = "";
  }
  out = out.replace(/\s+/g, " ").trim();
  if (!/\p{L}|\p{N}/u.test(out)) return "";
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * Whether a transcript is most likely invented rather than heard. Two signs that Whisper filled a
 * near-silent clip from its own imagination:
 *   - far more words than the speaking time allows: `voicedSec` is how long the browser measured a
 *     voice in the recording, and people say about 2–4 words a second, so allowing 9 plus a little
 *     slack still flags e.g. twenty words from half a second of "night";
 *   - a phrase of four or more words said twice over, the looping Whisper falls into on silence.
 */
export function looksMadeUp(text: string, voicedSec?: number | null): boolean {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, " ").split(/\s+/).filter(Boolean);
  if (voicedSec != null && Number.isFinite(voicedSec) && voicedSec >= 0) {
    if (words.length >= 4 && words.length > Math.max(voicedSec, 0.4) * 9 + 3) return true;
  }
  for (let n = 4; n <= 8; n++) {
    const seen = new Map<string, number>();
    for (let i = 0; i + n <= words.length; i++) {
      const phrase = words.slice(i, i + n).join(" ");
      const at = seen.get(phrase);
      if (at !== undefined && i - at >= n) return true; // repeated without overlapping itself
      if (at === undefined) seen.set(phrase, i);
    }
  }
  return false;
}
