"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Home, Send, Sparkles, Volume2, VolumeX } from "lucide-react";
import { VoiceInputButton } from "@/components/voice/voice-input-button";
import { ModelBadge } from "@/components/ml/model-badge";
import { SpeechMarkersPanel } from "@/components/speech/speech-markers-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Logo } from "@/components/layout/logo";
import { QUIZ_MAX_ANSWER_CHARS } from "@/lib/quiz-limits";
import { classifyVoiceEmotion, getModelStatus, mlSupported, synthesizeSpeech, warmModel } from "@/lib/ml/client";
import { combineSpeechMarkers, type SpeechMarkers } from "@/lib/speech-markers";
import { combineVoiceTone, toneFromScores, type VoiceTone } from "@/lib/voice-tone";
import { VoiceTonePanel } from "@/components/speech/voice-tone-panel";
import { api, redirectToLogin } from "@/lib/utils";

// `photo` is the family photo shown with the photo-recognition question.
type ChatMessage = { role: "user" | "assistant"; text: string; photo?: string };
type QuizTurn =
  | { type: "question"; message: string; questionNumber: number; total: number; photo?: string }
  | { type: "complete"; message: string; score: number; total: number; summary: string };

export default function ChatPage() {
  // The server keeps the transcript; the client only remembers which check-in it is answering.
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // Read each question aloud (browser speech). Off until the caregiver turns it on: browsers only allow speech after a tap.
  const [readAloud, setReadAloud] = useState(false);
  const spokenCount = useRef(0);
  // Natural voice: Kokoro-82M runs on this device; the browser's own voice is used while it downloads or if it fails.
  const [naturalVoice, setNaturalVoice] = useState(true);
  const audioContext = useRef<AudioContext | null>(null);
  const playing = useRef<AudioBufferSourceNode | null>(null);
  const speakToken = useRef(0);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [result, setResult] = useState<{ score: number; total: number; summary: string; speech: SpeechMarkers | null; voiceTone: VoiceTone | null } | null>(null);
  // Speech markers of each voice recording that went into the current answer (several taps add up).
  const speechParts = useRef<SpeechMarkers[]>([]);
  // Voice tone of each recording, measured on this device (wav2vec2 speech-emotion model) while Whisper transcribes.
  const toneParts = useRef<Promise<VoiceTone | null>[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const started = useRef(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  async function sendTurn(answer?: string, speech?: SpeechMarkers | null, voiceTone?: VoiceTone | null) {
    setSending(true);
    setError(null);
    try {
      const data = await api<{ sessionId: string; turn: QuizTurn; speech: SpeechMarkers | null; voiceTone: VoiceTone | null }>("/api/chat/quiz", {
        method: "POST",
        body: JSON.stringify(answer === undefined ? {} : { sessionId, answer, speech: speech ?? null, voiceTone: voiceTone ?? null }),
      });
      const { turn } = data;
      setSessionId(data.sessionId);
      setMessages((m) => [...m, { role: "assistant", text: turn.message, ...(turn.type === "question" && turn.photo ? { photo: turn.photo } : {}) }]);
      if (turn.type === "question") {
        setProgress({ current: turn.questionNumber, total: turn.total });
      } else {
        setProgress({ current: turn.total, total: turn.total });
        setResult({ score: turn.score, total: turn.total, summary: turn.summary, speech: data.speech, voiceTone: data.voiceTone });
      }
    } catch (err) {
      if (err instanceof Error && err.message === "Please log in first.") {
        redirectToLogin();
        return;
      }
      if (err instanceof Error && err.message === "Complete onboarding first.") {
        setNeedsOnboarding(true);
        return;
      }
      const message = err instanceof Error ? err.message : "Something went wrong.";
      if (answer !== undefined) {
        // The server saved nothing, so give the answer back to resend.
        setMessages((m) => m.slice(0, -1));
        setInput(answer);
        speechParts.current = speech ? [speech] : [];
      }
      if (answer === undefined || message.startsWith("This check-in has expired")) {
        setSessionId(null);
        setMessages([]);
        setProgress({ current: 0, total: 0 });
        setError(`${message} Press send to start the check-in.`);
      } else {
        setError(message);
      }
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    sendTurn();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  function stopSpeaking() {
    speakToken.current++;
    try {
      playing.current?.stop();
    } catch {
      // already stopped
    }
    playing.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function browserSpeak(text: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.9; // a little slower, easier to follow
    u.lang = "en-GB";
    window.speechSynthesis.speak(u);
  }

  async function speak(text: string) {
    stopSpeaking();
    const token = speakToken.current;
    const ctx = audioContext.current;
    // Use Kokoro only once it has downloaded, so the first questions aren't left silent while it loads.
    if (!naturalVoice || !ctx || !mlSupported() || getModelStatus("tts").status !== "ready") {
      if (naturalVoice && ctx && mlSupported()) warmModel("tts");
      return browserSpeak(text);
    }
    try {
      const { samples, sampleRate } = await synthesizeSpeech(text);
      if (token !== speakToken.current) return; // a newer question (or stop) came first
      const buffer = ctx.createBuffer(1, samples.length, sampleRate);
      buffer.getChannelData(0).set(samples);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start();
      playing.current = source;
    } catch {
      if (token === speakToken.current) browserSpeak(text);
    }
  }

  // Speak each new question once while read-aloud is on.
  useEffect(() => {
    if (!readAloud) return;
    const last = messages.length - 1;
    if (last >= 0 && last >= spokenCount.current && messages[last].role === "assistant") speak(messages[last].text);
    spokenCount.current = messages.length;
  }, [messages, readAloud]);

  useEffect(() => () => {
    stopSpeaking();
    audioContext.current?.close().catch(() => undefined);
  }, []);

  function toggleReadAloud() {
    setReadAloud((on) => {
      const next = !on;
      if (next) {
        // Created inside the tap, so browsers (Safari especially) allow it to play audio later.
        if (!audioContext.current && typeof AudioContext !== "undefined") audioContext.current = new AudioContext();
        audioContext.current?.resume().catch(() => undefined);
        if (naturalVoice && mlSupported()) warmModel("tts");
        spokenCount.current = messages.length;
        const lastQuestion = [...messages].reverse().find((m) => m.role === "assistant");
        if (lastQuestion) speak(lastQuestion.text);
      } else {
        stopSpeaking();
      }
      return next;
    });
  }

  function measureTone(recording: Blob) {
    if (!mlSupported()) return;
    toneParts.current.push(
      classifyVoiceEmotion(recording)
        .then(({ scores, seconds }) => (seconds ? toneFromScores(scores, seconds) : null))
        .catch(() => null)
    );
  }

  async function submitAnswer() {
    if (sending || result) return;
    if (!sessionId) {
      sendTurn();
      return;
    }
    const answer = input.trim();
    if (!answer) return;
    const speech = combineSpeechMarkers(speechParts.current);
    speechParts.current = [];
    const tones = toneParts.current;
    toneParts.current = [];
    setMessages((m) => [...m, { role: "user", text: answer }]);
    setInput("");
    setSending(true);
    // Wait briefly for the voice-tone model; if it is still downloading, the answer goes without it.
    const voiceTone = tones.length
      ? await Promise.race([Promise.all(tones).then(combineVoiceTone), new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000))])
      : null;
    sendTurn(answer, speech, voiceTone);
  }

  const progressPct = progress.total ? (progress.current / progress.total) * 100 : 0;

  if (needsOnboarding) {
    return (
      <main className="soft-gradient grid min-h-screen place-items-center px-4">
        <Card className="max-w-md rounded-[1.75rem]">
          <CardContent className="p-8 text-center">
            <h1 className="text-2xl font-bold">Complete onboarding first</h1>
            <p className="mt-3 text-slate-600">Add a patient profile to start the cognitive check-in.</p>
            <Button asChild className="mt-6">
              <Link href="/onboarding">Start onboarding</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (result) {
    return (
      <main className="soft-gradient relative grid min-h-screen place-items-center overflow-hidden px-4">
        <motion.div initial={{ opacity: 0, scale: 0.92, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} className={result.speech ? "w-full max-w-lg py-8" : "w-full max-w-md"}>
          <Card className="shadow-[0_30px_60px_-36px_rgba(31,37,92,0.3)]">
            <CardContent className="p-8 text-center">
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.2, type: "spring", stiffness: 200, damping: 12 }}>
                <CheckCircle2 className="mx-auto mb-4 size-16 text-emerald-500" />
              </motion.div>
              <h1 className="text-[2rem] text-ink">Check-in Complete</h1>
              <p className="mt-3 text-lg text-slate-600">
                Score: <strong className="text-gradient text-2xl font-extrabold">{result.score}</strong> out of <strong>{result.total}</strong>
              </p>
              <p className="mt-4 rounded-2xl bg-surface p-4 text-left text-sm leading-6 text-slate-600">{result.summary}</p>
              {result.speech && (
                <div className="mt-5 text-left">
                  <h2 className="mb-3 text-base font-semibold text-ink">Speech markers</h2>
                  <SpeechMarkersPanel speech={result.speech} compact />
                </div>
              )}
              {result.voiceTone && (
                <div className="mt-5 text-left">
                  <h2 className="mb-3 text-base font-semibold text-ink">Voice tone</h2>
                  <VoiceTonePanel tone={result.voiceTone} />
                </div>
              )}
              <Button asChild className="mt-6">
                <Link href="/dashboard">Back to dashboard</Link>
              </Button>
            </CardContent>
          </Card>
        </motion.div>
      </main>
    );
  }

  return (
    <main className="soft-gradient relative min-h-screen overflow-hidden px-4 py-6 sm:py-10">
      <div className="mx-auto flex h-[calc(100dvh-3rem)] max-w-3xl flex-col sm:h-[calc(100dvh-5rem)]">
        <header className="mb-6 flex items-center justify-between gap-3">
          <Logo />
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={toggleReadAloud} aria-pressed={readAloud} className={readAloud ? "rounded-full border-periwinkle bg-lavender" : "rounded-full bg-white"}>
              {readAloud ? <Volume2 className="mr-2 size-4" /> : <VolumeX className="mr-2 size-4" />}
              {readAloud ? "Reading aloud" : "Read aloud"}
            </Button>
            {readAloud && mlSupported() && (
              <Button type="button" variant="outline" onClick={() => setNaturalVoice((v) => !v)} aria-pressed={naturalVoice} className="hidden rounded-full bg-white sm:inline-flex">
                {naturalVoice ? "Natural voice" : "Standard voice"}
              </Button>
            )}
            <Button asChild variant="outline" className="rounded-full bg-white">
              <Link href="/dashboard">
                <Home className="mr-2 size-4" />
                <span className="hidden sm:inline">Dashboard</span>
              </Link>
            </Button>
          </div>
        </header>

        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden shadow-[0_30px_60px_-36px_rgba(31,37,92,0.3)]">
          <div className="on-dark shrink-0 bg-navy px-5 py-6 text-white sm:px-8">
            <div className="flex items-center justify-between gap-4">
              <h1 className="text-[1.65rem] text-white">Cognitive <em>check-in</em></h1>
              <span className="flex items-center gap-2 text-[13px] text-white/75">
                <Sparkles className="size-4 text-blue-300" />
                {progress.total ? `Question ${Math.min(progress.current, progress.total)} of ${progress.total}` : "Starting check-in..."}
              </span>
            </div>
            <div className="mt-5 flex items-center gap-4">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/15">
                <div className="h-full rounded-full bg-periwinkle transition-all duration-500" style={{ width: `${progressPct}%` }} />
              </div>
              <span className="text-[13px] text-white/85">{Math.round(progressPct)}%</span>
            </div>
          </div>
          <CardContent className="flex min-h-0 flex-1 flex-col p-5 sm:p-8">

            <div className="flex-1 space-y-4 overflow-y-auto pr-1">
              {messages.map((message, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25 }}
                  className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-3xl px-5 py-4 text-lg leading-7 ${
                      message.role === "user"
                        ? "rounded-br-md bg-navy text-white"
                        : "rounded-bl-md border border-border bg-surface text-slate-800"
                    }`}
                  >
                    {message.photo && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={message.photo} alt="A photo of someone the patient knows" className="mb-3 size-40 rounded-2xl object-cover shadow-sm sm:size-48" />
                    )}
                    {message.text}
                  </div>
                </motion.div>
              ))}
              {sending && (
                <div className="flex justify-start">
                  <div className="rounded-3xl rounded-bl-md border border-border bg-surface px-5 py-4 text-slate-500">Thinking...</div>
                </div>
              )}
              {error && <div role="alert" className="rounded-2xl border border-red-100 bg-red-50 px-5 py-4 text-red-700">{error}</div>}
              <div ref={bottomRef} />
            </div>

            {readAloud && naturalVoice && <ModelBadge model="tts" className="mt-3" />}
            <div className="mt-6 flex shrink-0 items-center gap-3">
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  if (!e.target.value.trim()) {
                    speechParts.current = []; // answer cleared: drop its recordings
                    toneParts.current = [];
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitAnswer();
                }}
                disabled={sending}
                maxLength={QUIZ_MAX_ANSWER_CHARS}
                placeholder="Type, or tap the mic to answer out loud..."
                aria-label="Your answer"
                className="h-14 flex-1 rounded-2xl border border-border bg-surface px-5 text-lg text-slate-800 outline-none transition focus:border-blue-400 focus:bg-white disabled:opacity-60"
              />
              <VoiceInputButton
                disabled={sending || Boolean(result) || !sessionId}
                onAudio={measureTone}
                context={[...messages].reverse().find((m) => m.role === "assistant")?.text}
                onText={(text, speech) => {
                  setError(null);
                  if (speech) speechParts.current.push(speech);
                  setInput((v) => (v ? `${v} ${text}` : text).slice(0, QUIZ_MAX_ANSWER_CHARS));
                  inputRef.current?.focus();
                }}
                onError={setError}
              />
              <Button onClick={submitAnswer} disabled={sending || (Boolean(sessionId) && !input.trim())} size="icon" aria-label={sessionId ? "Send answer" : "Start the check-in"} className="size-14 shrink-0">
                <Send className="size-5" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
