"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LANGUAGES, buildContext, dayKey, formatSet, type Entry, type TurnResult } from "@/lib/gym";
import { addEntries, currentEntries, removeEntry, useEntries } from "@/lib/store";

const MAX_RECORD_MS = 20_000;

type Phase = "idle" | "recording" | "thinking";

export default function Home() {
  const entries = useEntries();
  const [lang, setLang] = useState<string>("hi-IN");
  const [phase, setPhase] = useState<Phase>("idle");
  const [typed, setTyped] = useState("");
  const [last, setLast] = useState<TurnResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);

  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (restEndsAt == null) return;
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [restEndsAt]);

  const restLeft = restEndsAt == null ? 0 : Math.max(0, Math.ceil((restEndsAt - now) / 1000));

  const today = useMemo(() => {
    // Entries are empty during prerender, so the clock is only read in the browser.
    if (entries.length === 0) return [];
    const key = dayKey(Date.now());
    const groups = new Map<string, Entry[]>();
    for (const e of entries) {
      if (dayKey(e.at) !== key) continue;
      groups.set(e.exercise, [...(groups.get(e.exercise) ?? []), e]);
    }
    return [...groups.entries()];
  }, [entries]);

  async function send(body: FormData) {
    setPhase("thinking");
    setError(null);
    body.append("lang", lang);
    body.append("context", JSON.stringify(buildContext(currentEntries())));
    try {
      const res = await fetch("/api/turn", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      const turn = data as TurnResult;
      setLast(turn);
      if (turn.entries.length) {
        addEntries(
          turn.entries.flatMap((e) =>
            Array.from({ length: e.sets }, () => ({ exercise: e.exercise, weightKg: e.weightKg, reps: e.reps })),
          ),
        );
      }
      if (turn.restSeconds > 0) {
        setNow(Date.now());
        setRestEndsAt(Date.now() + turn.restSeconds * 1000);
      }
      if (turn.audio && player.current) {
        player.current.src = `data:audio/mpeg;base64,${turn.audio}`;
        player.current.play().catch(() => {});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setPhase("idle");
    }
  }

  async function startRecording() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunks.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size) chunks.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
        if (blob.size < 800) {
          setPhase("idle");
          setError("That was too short. Tap, speak, then tap again.");
          return;
        }
        const body = new FormData();
        body.append("audio", blob);
        void send(body);
      };
      rec.start();
      recorder.current = rec;
      setPhase("recording");
      stopTimer.current = setTimeout(stopRecording, MAX_RECORD_MS);
    } catch {
      setError("Microphone access is blocked. Allow it in the browser, or type your set below.");
    }
  }

  function stopRecording() {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  function submitTyped(ev: React.FormEvent) {
    ev.preventDefault();
    const text = typed.trim();
    if (!text || phase !== "idle") return;
    setTyped("");
    const body = new FormData();
    body.append("text", text);
    void send(body);
  }

  const micLabel = phase === "recording" ? "Tap to stop" : phase === "thinking" ? "Logging…" : "Tap and say your set";

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black tracking-tight">
            Rep<span className="text-lime-400">Bolo</span>
          </h1>
          <p className="text-sm text-zinc-400">Say your set. Your coach does the rest.</p>
        </div>
        <select
          aria-label="Language"
          value={lang}
          onChange={(e) => setLang(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm"
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </header>

      <section className="flex flex-col items-center gap-3">
        <button
          type="button"
          onClick={phase === "recording" ? stopRecording : startRecording}
          disabled={phase === "thinking"}
          aria-pressed={phase === "recording"}
          className={`flex h-40 w-40 items-center justify-center rounded-full text-5xl font-black text-zinc-950 transition active:scale-95 disabled:opacity-60 ${
            phase === "recording" ? "animate-pulse bg-red-500" : "bg-lime-400 hover:bg-lime-300"
          }`}
        >
          {phase === "recording" ? "■" : phase === "thinking" ? "…" : "🎙"}
        </button>
        <p className="text-sm text-zinc-300" aria-live="polite">
          {micLabel}
        </p>
        <p className="text-center text-xs text-zinc-500">
          Try: &ldquo;bench press साठ kilo आठ reps&rdquo; or &ldquo;squat 80 kg, 3 sets of 5&rdquo;
        </p>
      </section>

      <form onSubmit={submitTyped} className="flex gap-2">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="…or type it"
          maxLength={300}
          className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-lime-400"
        />
        <button
          type="submit"
          disabled={phase !== "idle" || !typed.trim()}
          className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-40"
        >
          Log
        </button>
      </form>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}

      {restLeft > 0 && (
        <p className="flex items-baseline justify-between rounded-xl border border-lime-400/30 bg-lime-400/10 px-4 py-2 text-sm text-lime-200">
          <span>Rest before the next set</span>
          <span className="font-mono text-2xl text-zinc-50">
            {Math.floor(restLeft / 60)}:{String(restLeft % 60).padStart(2, "0")}
          </span>
        </p>
      )}

      {last && (
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
          <p className="text-xs uppercase tracking-wide text-zinc-500">You said</p>
          <p className="mb-3 text-sm text-zinc-300">{last.transcript}</p>
          <p className="text-xs uppercase tracking-wide text-lime-400">Coach</p>
          <p className="text-lg leading-snug">{last.coachText}</p>
          {last.audio && (
            <button
              type="button"
              onClick={() => player.current?.play().catch(() => {})}
              className="mt-3 text-sm text-lime-400 underline underline-offset-4"
            >
              Hear it again
            </button>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-zinc-400">Today</h2>
        {today.length === 0 ? (
          <p className="text-sm text-zinc-500">Nothing logged yet. Your first set is one sentence away.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {today.map(([exercise, sets]) => (
              <li key={exercise} className="rounded-xl border border-zinc-800 p-3">
                <p className="font-semibold">{exercise}</p>
                <ul className="mt-1 flex flex-wrap gap-2">
                  {sets.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => removeEntry(s.id)}
                        title="Remove this set"
                        className="rounded-full bg-zinc-800 px-3 py-1 text-sm hover:bg-red-500/30"
                      >
                        {formatSet(s)} <span className="text-zinc-500">×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <audio ref={player} hidden />
      <footer className="mt-auto pt-6 text-center text-xs text-zinc-600">
        Built with Sarvam AI: Saaras v4, Sarvam 105B, Mayura, Bulbul v4 Flash. Your log stays in this browser.
      </footer>
    </main>
  );
}
