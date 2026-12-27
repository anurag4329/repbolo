"use client";

import { useEffect, useRef, useState } from "react";
import { setNote, type Note } from "@/lib/store";

const MAX_SECONDS = 30;

/** Shown wherever a saved note appears: today, and under each day in History. */
export function NoteText({ note }: { note: Note }) {
  return (
    <div className="text-sm">
      <p className="leading-snug text-zinc-200">{note.text}</p>
      {note.summary && <p className="mt-1.5 text-xs text-zinc-400">{note.summary}</p>}
      {(note.energy != null || note.sore.length > 0) && (
        <p className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
          {note.energy != null && <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-zinc-300">Energy {note.energy}/5</span>}
          {note.sore.map((s) => (
            <span key={s} className="rounded-full border border-amber-400/40 px-2 py-0.5 text-amber-200">
              Sore: {s}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** A spoken training diary: up to 30 seconds about how today went, tidied by Sarvam Dictate. */
export function NoteCard({ day, lang, note, disabled }: { day: string; lang: string; note: Note | undefined; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "recording" | "saving">("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; tick: ReturnType<typeof setInterval>; keep: boolean } | null>(null);

  // Leaving the page mid-recording must let go of the microphone.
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

  async function save(blob: Blob) {
    setState("saving");
    try {
      const body = new FormData();
      body.append("audio", blob);
      body.append("lang", lang);
      const res = await fetch("/api/note", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "I could not save that note.");
      setNote(day, { text: data.text, summary: data.summary ?? null, energy: data.energy ?? null, sore: Array.isArray(data.sore) ? data.sore : [], at: Date.now() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "I could not save that note.");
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
        if (s >= MAX_SECONDS) stop();
      }, 250);
      const current = { recorder, stream, tick, keep: true };
      rec.current = current;
      recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      recorder.onstop = () => {
        clearInterval(tick);
        stream.getTracks().forEach((t) => t.stop());
        rec.current = null;
        if (current.keep && chunks.length) void save(new Blob(chunks, { type: recorder.mimeType }));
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
    <section id="note" className="scroll-mt-4 rounded-2xl border border-zinc-800 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-semibold">Training note</p>
        <p className="text-[11px] text-zinc-500">Sarvam Dictate</p>
      </div>
      {note ? (
        <div className="mt-2">
          <NoteText note={note} />
          <div className="mt-3 flex gap-4 text-xs">
            <button type="button" disabled={disabled || state !== "idle"} onClick={() => void start()} className="text-lime-400 underline underline-offset-4 disabled:opacity-40">
              Record it again
            </button>
            <button type="button" onClick={() => setNote(day, null)} className="text-zinc-400 underline underline-offset-4">
              Delete
            </button>
          </div>
        </div>
      ) : (
        state === "idle" && <p className="mt-1 text-sm text-zinc-400">Say how today went, in your own words: what felt good, what was hard, anything sore. Up to 30 seconds.</p>
      )}
      {state === "recording" ? (
        <button type="button" onClick={stop} className="mt-3 w-full animate-pulse rounded-xl bg-red-500 px-4 py-2.5 text-sm font-bold text-zinc-950">
          Stop and save · {seconds}s of {MAX_SECONDS}
        </button>
      ) : state === "saving" ? (
        <p className="mt-3 animate-pulse rounded-xl border border-lime-400/40 px-4 py-2.5 text-center text-sm text-lime-200">Dictate is writing it up…</p>
      ) : (
        !note && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => void start()}
            className="mt-3 w-full rounded-xl border border-lime-400/50 px-4 py-2.5 text-sm font-semibold text-lime-300 transition hover:bg-lime-400/10 disabled:opacity-40"
          >
            Record a note
          </button>
        )
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
