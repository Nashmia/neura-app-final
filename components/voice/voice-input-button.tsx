"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import type { SpeechMarkers } from "@/lib/speech-markers";
import { cn, redirectToLogin } from "@/lib/utils";

const MAX_SECONDS = 60;
// The loudest moment of a recording must reach this RMS level (0–1) for it to be sent. It only
// catches clear silence (a muted or wrong microphone, where the level stays near zero); quiet
// speech on a weak laptop mic still passes, and the server rejects clips with no real words.
const SPEECH_LEVEL = 0.004;
// Seconds of voice a recording needs to be sent. A one-word answer measures about 0.3 s; less
// than this means the microphone isn't picking the speaker up, and Whisper given that invents
// text ("Subtitles by the Amara.org community").
const MIN_VOICED_SEC = 0.12;
// After the tap the button says "Starting microphone…" until sound is really arriving (at least
// this long), so a word said at once isn't lost while the mic and its gain control warm up.
const MIN_WARMUP_MS = 350;
const MAX_WARMUP_MS = 1500;

type Meter = { ctx: AudioContext; frame: number; peak: number; heard: boolean; floor: number; voicedSec: number; last: number };
type Measured = { peak: number; voicedSec: number } | null;

/**
 * Tap to record, tap again to stop; the clip is transcribed by Whisper
 * (/api/transcribe) and the words are handed to `onText`, with the speech
 * markers measured from that recording when available. Typing always still
 * works. Hidden in browsers that can't record audio. `onAudio` also receives
 * each recording (the check-in measures its voice tone on the device).
 * `context` (the question being answered) helps Whisper hear the answer.
 *
 * While recording, a ring around the button follows the microphone level, so a muted or wrong
 * microphone is obvious at once; a recording that stays near silent is not sent. The meter also
 * measures how many seconds actually had a voice in them, which the server uses to reject text
 * Whisper made up (twenty words from half a second of speech can't be real).
 */
export function VoiceInputButton({ onText, onAudio, onError, context, disabled, className }: {
  onText: (text: string, speech: SpeechMarkers | null) => void;
  onAudio?: (recording: Blob) => void;
  context?: string;
  onError: (message: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  const [seconds, setSeconds] = useState(0);
  const [supported, setSupported] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const warmup = useRef<ReturnType<typeof setTimeout> | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const meter = useRef<Meter | null>(null);
  const cancelled = useRef(false); // A second tap while the microphone is still opening.
  const micName = useRef(""); // The browser's name for the microphone in use, for error messages.

  useEffect(() => {
    setSupported(typeof window !== "undefined" && "MediaRecorder" in window && Boolean(navigator.mediaDevices?.getUserMedia));
    return () => {
      if (timer.current) clearInterval(timer.current);
      if (warmup.current) clearTimeout(warmup.current);
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
      stopMeter();
    };
  }, []);

  // The AudioContext is created inside the tap itself (before the permission prompt): Safari, and
  // Chrome on a page with no earlier tap, otherwise start it suspended, and a suspended meter reads
  // pure zeros. The measurement is only trusted if the meter really ran.
  function createMeterContext(): AudioContext | null {
    try {
      const ctx = new AudioContext();
      void ctx.resume().catch(() => {});
      return ctx;
    } catch {
      return null;
    }
  }

  // Follows the microphone level: sets --mic-level (0–1) on the button for the ring, keeps the
  // peak (so clear silence isn't sent) and the seconds of voice, against a noise floor that adapts
  // to the room and mic. Calls onLive once real input arrives. Runs outside React state.
  function startMeter(ctx: AudioContext | null, stream: MediaStream, onLive: () => void) {
    if (!ctx) return;
    try {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const state: Meter = { ctx, frame: 0, peak: 0, heard: false, floor: 1, voicedSec: 0, last: performance.now() };
      const tick = () => {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
        const rms = Math.sqrt(sum / samples.length);
        const now = performance.now();
        const dt = Math.min(0.1, (now - state.last) / 1000);
        state.last = now;
        if (rms > 0) {
          if (!state.heard) { state.heard = true; onLive(); } // Any real input has a noise floor.
          // The floor follows quiet moments quickly and loud ones slowly.
          state.floor = rms < state.floor ? rms : state.floor + (rms - state.floor) * 0.002;
          if (rms > Math.max(0.003, state.floor * 3)) state.voicedSec += dt;
        }
        state.peak = Math.max(state.peak, rms);
        button.current?.style.setProperty("--mic-level", Math.min(1, rms / 0.12).toFixed(3));
        state.frame = requestAnimationFrame(tick);
      };
      tick();
      meter.current = state;
    } catch {
      void ctx.close().catch(() => {});
      meter.current = null; // No level meter: recordings are sent as before.
    }
  }

  /**
   * Stops the meter and returns what it measured, or null when that can't be trusted
   * (no meter, the audio context never ran, or it only ever read exact zeros).
   */
  function stopMeter(): Measured {
    const state = meter.current;
    meter.current = null;
    button.current?.style.removeProperty("--mic-level");
    if (!state) return null;
    cancelAnimationFrame(state.frame);
    const trusted = state.heard && state.ctx.state === "running";
    void state.ctx.close().catch(() => {});
    return trusted ? { peak: state.peak, voicedSec: state.voicedSec } : null;
  }

  async function openMicrophone(): Promise<MediaStream> {
    // Browser noise suppression can swallow the start of a short word; Whisper copes with room
    // noise itself. Echo cancellation and gain control stay on.
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: false, echoCancellation: true, autoGainControl: true } });
    } catch (err) {
      if (err instanceof DOMException && (err.name === "OverconstrainedError" || err.name === "TypeError")) {
        return navigator.mediaDevices.getUserMedia({ audio: true });
      }
      throw err;
    }
  }

  function beginRecording() {
    if (warmup.current) clearTimeout(warmup.current);
    warmup.current = null;
    if (recorder.current?.state !== "recording") return;
    setSeconds(0);
    setState("recording");
    timer.current = setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= MAX_SECONDS) stop();
        return s + 1;
      });
    }, 1000);
  }

  async function start() {
    const meterContext = createMeterContext(); // Must happen in the tap, before any await.
    cancelled.current = false;
    recorder.current = null;
    setState("starting");
    try {
      const stream = await openMicrophone();
      if (cancelled.current) {
        stream.getTracks().forEach((t) => t.stop());
        void meterContext?.close().catch(() => {});
        setState("idle");
        return;
      }
      micName.current = stream.getAudioTracks()[0]?.label ?? "";
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      chunks.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      rec.onstop = () => {
        const measured = stopMeter();
        stream.getTracks().forEach((t) => t.stop());
        void transcribe(new Blob(chunks.current, { type: rec.mimeType || type || "audio/webm" }), measured);
      };
      recorder.current = rec;
      rec.start(); // Records from now on; the warm-up only delays the "speak now" cue.
      const startedAt = performance.now();
      startMeter(meterContext, stream, () => {
        const wait = Math.max(0, MIN_WARMUP_MS - (performance.now() - startedAt));
        if (warmup.current) clearTimeout(warmup.current);
        warmup.current = setTimeout(beginRecording, wait);
      });
      warmup.current = setTimeout(beginRecording, meter.current ? MAX_WARMUP_MS : MIN_WARMUP_MS);
    } catch (err) {
      void meterContext?.close().catch(() => {});
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      onError(denied ? "Microphone access was blocked. Allow the microphone in your browser's address bar, or type instead." : "Couldn't start the microphone. Please type instead.");
      setState("idle");
    }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (warmup.current) clearTimeout(warmup.current);
    warmup.current = null;
    if (recorder.current?.state === "recording") {
      setState("transcribing");
      recorder.current.stop();
    } else {
      cancelled.current = true; // Still opening the microphone: give up once it opens.
    }
  }

  async function transcribe(blob: Blob, measured: Measured) {
    if (blob.size < 1000) {
      setState("idle");
      onError("That recording was too short. Wait for the button to turn red, then speak.");
      return;
    }
    const mic = micName.current ? ` on “${micName.current}”` : "";
    if (measured && (measured.peak < SPEECH_LEVEL || measured.voicedSec < MIN_VOICED_SEC)) {
      setState("idle");
      onError(`I couldn't hear your voice${mic}. If that isn't the microphone you're speaking into, or it's muted, choose the right one from the microphone icon in your browser's address bar and try again, or type instead.`);
      return;
    }
    onAudio?.(blob);
    try {
      const form = new FormData();
      form.append("audio", blob);
      if (context) form.append("context", context.slice(0, 300));
      if (measured) form.append("voiced", measured.voicedSec.toFixed(2));
      const r = await fetch("/api/transcribe", { method: "POST", body: form });
      if (r.status === 401) return redirectToLogin();
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        // Nothing usable was heard: say which microphone was listening, in case it's the wrong one.
        const hint = r.status === 422 && micName.current ? ` (Microphone in use: “${micName.current}”.)` : "";
        throw new Error((d.error || "Couldn't understand the recording.") + hint);
      }
      onText(d.text, d.speech ?? null);
    } catch (err) {
      onError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "Couldn't reach the server. Please type instead.");
    } finally {
      setState("idle");
    }
  }

  if (!supported) return null;
  const recording = state === "recording";
  const starting = state === "starting";
  const label = recording
    ? `Stop recording (${seconds} seconds)`
    : starting
      ? "Starting microphone, wait for red"
      : state === "transcribing"
        ? "Turning your speech into text"
        : "Speak instead of typing";
  return (
    <button
      ref={button}
      type="button"
      onClick={recording || starting ? stop : start}
      disabled={disabled || state === "transcribing"}
      aria-pressed={recording || starting}
      aria-label={label}
      title={recording ? "Recording: speak now, tap to stop" : starting ? "Starting microphone…" : "Speak instead of typing"}
      className={cn(
        "relative grid size-14 shrink-0 place-items-center rounded-2xl border transition disabled:opacity-60",
        recording ? "border-red-300 bg-red-50 text-red-600" : starting ? "border-amber-300 bg-amber-50 text-amber-700" : "border-border bg-white text-navy hover:bg-lavender",
        className,
      )}
    >
      {state === "transcribing" || starting ? <Loader2 className="size-5 animate-spin" /> : recording ? <Square className="size-4 fill-current" /> : <Mic className="size-5" />}
      {recording && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-2xl transition-[box-shadow] duration-75"
          style={{ boxShadow: "0 0 0 calc(var(--mic-level, 0) * 10px) rgb(248 113 113 / 0.35)" }}
        />
      )}
      {recording && (
        <span className="absolute -top-2 right-0 rounded-full bg-red-600 px-1.5 text-[10px] font-semibold tabular-nums text-white">
          {seconds}s
        </span>
      )}
      <span role="status" aria-live="polite" className="sr-only">
        {starting ? "Starting microphone…" : recording ? "Recording. Speak now." : ""}
      </span>
    </button>
  );
}
