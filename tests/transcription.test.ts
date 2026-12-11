import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscript, transcriptionPrompt } from "../lib/transcription";

test("gives Whisper the question, the family's names and hesitant speech", () => {
  const prompt = transcriptionPrompt("  Who is this\nin the \"photo\"? ", ["Margaret", "Priya", "", "Priya", "Bilal"]);
  assert.equal(prompt, "The caregiver asked: \"Who is this in the 'photo'?\" Names that may come up: Margaret, Priya, Bilal. Umm, uh, hmm, well.");
});

test("leaves out parts it doesn't have", () => {
  assert.equal(transcriptionPrompt("", []), "Umm, uh, hmm, well.");
});

test("never ends the prompt with an open lead-in Whisper would continue", () => {
  const prompt = transcriptionPrompt("What season is it?", ["Amina"]);
  assert.match(prompt, /\.$/);
  assert.doesNotMatch(prompt, /Answer:|Question:/);
});

test("keeps a real transcript and capitalises it", () => {
  assert.equal(cleanTranscript(" it is winter now.", [{ text: " it is winter now.", no_speech_prob: 0.001, avg_logprob: -0.14, compression_ratio: 1.1 }]), "It is winter now.");
});

test("returns nothing for silence that came back as punctuation", () => {
  assert.equal(cleanTranscript(" .", [{ text: " .", no_speech_prob: 0.35, avg_logprob: -0.2 }]), "");
  assert.equal(cleanTranscript("..."), "");
  assert.equal(cleanTranscript(undefined), "");
});

test("drops segments Whisper marks as not speech, and looping repeats", () => {
  const segments = [
    { text: " My daughter is Priya.", no_speech_prob: 0.01, avg_logprob: -0.2, compression_ratio: 1.2 },
    { text: " Thank you for watching.", no_speech_prob: 0.82, avg_logprob: -1.3, compression_ratio: 1.1 },
    { text: " the the the the the the the the", no_speech_prob: 0.1, avg_logprob: -0.5, compression_ratio: 3.1 },
  ];
  assert.equal(cleanTranscript(segments.map((s) => s.text).join(""), segments), "My daughter is Priya.");
  assert.equal(cleanTranscript(" Thank you for watching.", [segments[1]]), "");
});
