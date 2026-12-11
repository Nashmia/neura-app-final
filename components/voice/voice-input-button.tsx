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

/**
 * Tap to record, tap again to stop; the clip is transcribed by Whisper
 * (/api/transcribe) and the words are handed to `onText`, with the speech
 * markers measured from that recording when available. Typing always still
 * works. Hidden in browsers that can't record audio. `onAudio` also receives
 * each recording (the check-in measures its voice tone on the device).
 * `context` (the question being answered) helps Whisper hear the answer.
 * While recording, a ring around the button follows the microphone level, so a muted or wrong
 * microphone is obvious at once; a recording that stays near silent is not sent.
 */
export function VoiceInputButton({ onText, onAudio, onError, context, disabled, className }: {
  onText: (text: string, speech: SpeechMarkers | null) => void;
  onAudio?: (recording: Blob) => void;
  context?: string;
  onError: (message: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [seconds, setSeconds] = useState(0);
  const [supported, setSupported] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const meter = useRef<{ ctx: AudioContext; frame: number; peak: number; heard: boolean } | null>(null);

  useEffect(() => {
    setSupported(typeof window !== "undefined" && "MediaRecorder" in window && Boolean(navigator.mediaDevices?.getUserMedia));
    return () => {
      if (timer.current) clearInterval(timer.current);
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
      stopMeter();
    };
  }, []);

  // Follows the microphone level: sets --mic-level (0–1) on the button for the ring, and keeps the
  // recording's peak so clear silence isn't sent. Runs outside React state, so no re-renders.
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

  function startMeter(ctx: AudioContext | null, stream: MediaStream) {
    if (!ctx) return;
    try {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const state = { ctx, frame: 0, peak: 0, heard: false };
      const tick = () => {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
        const rms = Math.sqrt(sum / samples.length);
        if (rms > 0) state.heard = true; // Any real input has a noise floor; exact zeros mean no data.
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
   * Stops the meter and returns the recording's peak level, or null when it can't be trusted
   * (no meter, the audio context never ran, or it only ever read exact zeros).
   */
  function stopMeter(): number | null {
    const state = meter.current;
    meter.current = null;
    button.current?.style.removeProperty("--mic-level");
    if (!state) return null;
    cancelAnimationFrame(state.frame);
    const trusted = state.heard && state.ctx.state === "running";
    void state.ctx.close().catch(() => {});
    return trusted ? state.peak : null;
  }

  async function start() {
    const meterContext = createMeterContext(); // Must happen in the tap, before any await.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      chunks.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      rec.onstop = () => {
        const peak = stopMeter();
        stream.getTracks().forEach((t) => t.stop());
        void transcribe(new Blob(chunks.current, { type: rec.mimeType || type || "audio/webm" }), peak);
      };
      recorder.current = rec;
      startMeter(meterContext, stream);
      rec.start();
      setSeconds(0);
      setState("recording");
      timer.current = setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MAX_SECONDS) stop();
          return s + 1;
        });
      }, 1000);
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
    if (recorder.current?.state === "recording") {
      setState("transcribing");
      recorder.current.stop();
    }
  }

  async function transcribe(blob: Blob, peak: number | null) {
    if (blob.size < 1000) {
      setState("idle");
      onError("That recording was too short. Hold on a moment after tapping, then speak.");
      return;
    }
    if (peak !== null && peak < SPEECH_LEVEL) {
      setState("idle");
      onError("I couldn't hear anything. Check that your microphone isn't muted and is the one selected in your browser, then try again, or type instead.");
      return;
    }
    onAudio?.(blob);
    try {
      const form = new FormData();
      form.append("audio", blob);
      if (context) form.append("context", context.slice(0, 300));
      const r = await fetch("/api/transcribe", { method: "POST", body: form });
      if (r.status === 401) return redirectToLogin();
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't understand the recording.");
      onText(d.text, d.speech ?? null);
    } catch (err) {
      onError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "Couldn't reach the server. Please type instead.");
    } finally {
      setState("idle");
    }
  }

  if (!supported) return null;
  const recording = state === "recording";
  return (
    <button
      ref={button}
      type="button"
      onClick={recording ? stop : start}
      disabled={disabled || state === "transcribing"}
      aria-pressed={recording}
      aria-label={recording ? `Stop recording (${seconds} seconds)` : state === "transcribing" ? "Turning your speech into text" : "Speak instead of typing"}
      title={recording ? "Tap to stop" : "Speak instead of typing"}
      className={cn(
        "relative grid size-14 shrink-0 place-items-center rounded-2xl border transition disabled:opacity-60",
        recording ? "border-red-300 bg-red-50 text-red-600" : "border-border bg-white text-navy hover:bg-lavender",
        className,
      )}
    >
      {state === "transcribing" ? <Loader2 className="size-5 animate-spin" /> : recording ? <Square className="size-4 fill-current" /> : <Mic className="size-5" />}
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
    </button>
  );
}
