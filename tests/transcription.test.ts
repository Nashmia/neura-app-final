import { test } from "node:test";
import assert from "node:assert/strict";
import { transcriptionPrompt } from "../lib/transcription";

test("gives Whisper the question, the family's names and hesitant speech", () => {
  const prompt = transcriptionPrompt("  Who is this\nin the photo? ", ["Margaret", "Priya", "", "Priya", "Bilal"]);
  assert.equal(prompt, "Question: Who is this in the photo?\nNames that may come up: Margaret, Priya, Bilal.\nAnswer: Umm, let me think... uh, well,");
});

test("leaves out parts it doesn't have", () => {
  assert.equal(transcriptionPrompt("", []), "Answer: Umm, let me think... uh, well,");
});
