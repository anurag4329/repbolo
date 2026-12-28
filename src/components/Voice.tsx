"use client";

import { useEffect, useRef, useState } from "react";
import { setVoice, type CoachVoice } from "@/lib/store";
import { MAX_VOICE_SECONDS, MIN_VOICE_SECONDS, fromBase64, toBase64, toWav } from "@/lib/wav";

// Something to read aloud that sounds like a coach; the clone copies the energy of the clip.
const SCRIPT = "Chalo, shuru karte hain. Pehla set aaram se, form pe dhyan do. Saans andar, neeche jao, aur zor lagao. Bahut badhiya, ek aur rep. Aaj hum poora workout khatam karke hi jayenge.";

/** "Your trainer's voice": record 6 to 15 seconds, and the coach speaks in that voice from then on. */
export function VoiceCard({ voice, disabled }: { voice: CoachVoice | null; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [state, setState] = useState<"idle" | "recording" | "saving">("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; tick: ReturnType<typeof setInterval>; keep: boolean } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(
    () => () => {
      const r = rec.current;
      if (!r) return;
      r.keep = false;
      clearInterval(r.tick);
      r.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );
  useEffect(() => {
    if (!voice) return;
    const url = URL.createObjectURL(new Blob([fromBase64(voice.wav)], { type: "audio/wav" }));
    // The clip only exists in storage as text, so the player needs a fresh address for it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [voice]);

  async function keep(blob: Blob) {
    setState("saving");
    try {
      const { bytes, seconds: length } = await toWav(blob);
      if (length < MIN_VOICE_SECONDS) throw new Error(`That was only ${Math.round(length)} seconds. Read for at least ${MIN_VOICE_SECONDS}.`);
      setVoice({ wav: toBase64(bytes), name: "Recorded voice", seconds: Math.round(length) });
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error && e.message.startsWith("That was") ? e.message : "I could not use that recording. Try again in a quieter spot.");
    } finally {
      setState("idle");
    }
  }

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const started = Date.now();
      const tick = setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        setSeconds(s);
        if (s >= MAX_VOICE_SECONDS) stop();
      }, 250);
      const current = { recorder, stream, tick, keep: true };
      rec.current = current;
      recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      recorder.onstop = () => {
        clearInterval(tick);
        stream.getTracks().forEach((t) => t.stop());
        rec.current = null;
        if (current.keep && chunks.length) void keep(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.start();
      setSeconds(0);
      setState("recording");
    } catch {
      setError("I could not use the microphone. Allow it in your browser and try again.");
    }
  }

  function stop() {
    if (rec.current?.recorder.state === "recording") rec.current.recorder.stop();
  }

  return (
    <section id="voice" className="scroll-mt-4 rounded-2xl border border-zinc-800 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-semibold">Coach’s voice</p>
        <p className="text-[11px] text-zinc-500">Sarvam voice cloning</p>
      </div>

      {voice && !open ? (
        <>
          <p className="mt-1 text-sm text-zinc-300">Josh now speaks in the voice you recorded ({voice.seconds} seconds).</p>
          {preview && <audio controls src={preview} className="mt-2 h-9 w-full" />}
          <div className="mt-3 flex gap-4 text-xs">
            <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="text-lime-400 underline underline-offset-4 disabled:opacity-40">
              Record a different voice
            </button>
            <button type="button" onClick={() => setVoice(null)} className="text-zinc-400 underline underline-offset-4">
              Go back to the standard voice
            </button>
          </div>
        </>
      ) : !open ? (
        <>
          <p className="mt-1 text-sm text-zinc-400">Want the coach to sound like your own trainer, or like you? Record 10 seconds of that voice and Josh speaks in it, in any language.</p>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setOpen(true)}
            className="mt-3 w-full rounded-xl border border-lime-400/50 px-4 py-2.5 text-sm font-semibold text-lime-300 transition hover:bg-lime-400/10 disabled:opacity-40"
          >
            Record a voice
          </button>
        </>
      ) : (
        <>
          <p className="mt-2 text-xs uppercase tracking-wide text-zinc-500">Read this aloud, the way a coach would say it</p>
          <p className="mt-1 rounded-xl bg-zinc-900 p-3 text-sm leading-relaxed text-zinc-200">{SCRIPT}</p>
          <label className="mt-3 flex items-start gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 accent-lime-400" />
            <span>This is my own voice, or the person speaking has agreed to this. The clip stays in this browser and is sent to Sarvam only to make the coach’s replies.</span>
          </label>
          {state === "recording" ? (
            <button type="button" onClick={stop} className="mt-3 w-full animate-pulse rounded-xl bg-red-500 px-4 py-2.5 text-sm font-bold text-zinc-950">
              Stop · {seconds}s of {MAX_VOICE_SECONDS}
            </button>
          ) : state === "saving" ? (
            <p className="mt-3 animate-pulse rounded-xl border border-lime-400/40 px-4 py-2.5 text-center text-sm text-lime-200">Saving the voice…</p>
          ) : (
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={!agreed || disabled}
                onClick={() => void start()}
                className="flex-1 rounded-xl bg-lime-400 px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-lime-300 disabled:opacity-40"
              >
                Start recording
              </button>
              <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300">
                Cancel
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
