import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscript, looksMadeUp, transcriptionPrompt } from "../lib/transcription";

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

test("flags the looping text Whisper invents from a near-silent clip", () => {
  const invented = "T the time to tell you. I'm not sure if I can get the time to tell you, but I'm not sure if I can get the time to tell you.";
  assert.equal(looksMadeUp(invented), true);
  assert.equal(looksMadeUp(invented, 0.5), true);
});

test("flags far more words than the measured speaking time allows", () => {
  assert.equal(looksMadeUp("I am not sure if I can get it to work today.", 0.4), true);
  assert.equal(looksMadeUp("It is winter now. In the morning I like to drink tea with my daughter.", 4.2), false);
});

test("keeps short and ordinary answers", () => {
  assert.equal(looksMadeUp("Night.", 0.3), false);
  assert.equal(looksMadeUp("I don't know, I don't know.", 1.5), false);
  assert.equal(looksMadeUp("My daughter Priya and my son Bilal visited on Sunday."), false);
  assert.equal(looksMadeUp("Good night.", null), false);
});

test("drops the lines Whisper invents from silence, like subtitle credits", () => {
  assert.equal(cleanTranscript(" Subtitles by the Amara.org community", [{ text: " Subtitles by the Amara.org community", no_speech_prob: 0.2, avg_logprob: -0.5 }]), "");
  assert.equal(cleanTranscript("Thank you for watching!"), "");
  assert.equal(cleanTranscript(" Night. Please subscribe.", [{ text: " Night." }, { text: " Please subscribe." }]), "Night.");
  assert.equal(cleanTranscript("My daughter watched the news with me."), "My daughter watched the news with me.");
});
