/**
 * The prompt sent to Whisper with each voice answer. Whisper reads its prompt as the text that came
 * just before the recording, so it uses it as a vocabulary and style hint:
 *   - the question being answered, so the answer is heard in context ("autumn", not "Zum");
 *   - the patient's and family's names, so "Priya" is heard as a name rather than "I pray";
 *   - a little hesitant speech, so Whisper keeps the "um"/"uh" the speech markers count.
 * Whisper only uses the last 224 tokens of a prompt, so each part is kept short.
 */
export function transcriptionPrompt(question: string, names: string[]): string {
  const cleanQuestion = question.replace(/\s+/g, " ").trim().slice(0, 300);
  const cleanNames = [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 20).join(", ");
  return [
    cleanQuestion && `Question: ${cleanQuestion}`,
    cleanNames && `Names that may come up: ${cleanNames}.`,
    "Answer: Umm, let me think... uh, well,",
  ]
    .filter(Boolean)
    .join("\n");
}
