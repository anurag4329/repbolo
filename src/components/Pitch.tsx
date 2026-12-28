"use client";

import { useRef, useState } from "react";
import { LANGUAGES } from "@/lib/gym";

const EXAMPLE_YOU = "Bench press साठ kilo आठ reps";
const EXAMPLE_COACH =
  "Bench press पर यह एक new personal record है! 8 reps के लिए 60 kilos log किया। Next set, same weight पर एक और rep try करो।";

type Step = "idle" | "you" | "coach";

/** Headline, one-line pitch and the two calls to action. */
export function PitchTop({ onSample, onStart }: { onSample: () => void; onStart: () => void }) {
  return (
    <section className="lg:pt-6">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-400">New Year resolution 02 · Hit the gym</p>
      <h1 className="font-display mt-3 text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
        The gym coach
        <br />
        you <span className="text-lime-400">talk</span> to.
      </h1>
      <p className="mt-5 max-w-xl text-base leading-relaxed text-zinc-300 sm:text-lg">
        Gym resolutions fade when tracking feels like homework. RepBolo plans today&rsquo;s workout, leads you through it
        out loud, and changes it when you say the bench is taken or the set was too heavy. In Hindi, English or a mix,
        with your phone in your pocket.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onStart}
          className="rounded-full bg-lime-400 px-5 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-lime-300"
        >
          Start a guided workout
        </button>
        <button
          type="button"
          onClick={onSample}
          className="rounded-full border border-zinc-700 px-5 py-2.5 text-sm font-semibold text-zinc-100 transition hover:border-zinc-500"
        >
          See it with sample history
        </button>
      </div>
    </section>
  );
}

/** A recorded exchange anyone can play without a microphone, plus how it works. */
export function PitchMore() {
  const [step, setStep] = useState<Step>("idle");
  const you = useRef<HTMLAudioElement | null>(null);
  const coach = useRef<HTMLAudioElement | null>(null);

  function stop() {
    for (const a of [you.current, coach.current]) {
      if (a) {
        a.pause();
        a.currentTime = 0;
      }
    }
    setStep("idle");
  }

  function play() {
    if (step !== "idle") return stop();
    setStep("you");
    you.current?.play().catch(() => setStep("idle"));
  }

  return (
    <section className="flex flex-col gap-8">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-zinc-400">Hear an example</p>
          <button
            type="button"
            onClick={play}
            aria-label={step === "idle" ? "Play the example" : "Stop the example"}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-lime-400 text-zinc-950 transition hover:bg-lime-300"
          >
            {step === "idle" ? (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <rect x="2" y="2" width="10" height="10" rx="1.5" fill="currentColor" />
              </svg>
            )}
          </button>
        </div>

        <div className={`mt-4 border-l-2 pl-4 transition ${step === "you" ? "border-lime-400" : "border-zinc-700"}`}>
          <p className="text-xs uppercase tracking-wide text-zinc-500">You say</p>
          <p className="text-lg text-zinc-100">&ldquo;{EXAMPLE_YOU}&rdquo;</p>
        </div>
        <div className={`mt-4 border-l-2 pl-4 transition ${step === "coach" ? "border-lime-400" : "border-zinc-700"}`}>
          <p className="text-xs uppercase tracking-wide text-lime-400">Coach replies, out loud</p>
          <p className="text-lg leading-snug text-zinc-100">{EXAMPLE_COACH}</p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          <span className="rounded-full bg-zinc-800 px-3 py-1">Bench Press · 60 kg × 8</span>
          <span className="rounded-full bg-lime-400 px-3 py-1 font-semibold text-zinc-950">New personal record</span>
        </div>
        <p className="mt-3 text-xs text-zinc-500">Both example voices are generated with Sarvam Bulbul.</p>

        <audio ref={you} src="/example-you.mp3" preload="none" onEnded={() => { setStep("coach"); coach.current?.play().catch(() => setStep("idle")); }} />
        <audio ref={coach} src="/example-coach.mp3" preload="none" onEnded={() => setStep("idle")} />
      </div>

      <ol className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
        {[
          ["Get today's plan", "Built from what you have been lifting, or read from a photo of the chart your trainer wrote. Ask “aaj kya karna hai?” to hear it."],
          ["Let the coach lead", "Start a guided session. The coach calls each set, says which plates to load, times your rest and tells you when to go."],
          ["Talk back, it adapts", "“Bench khaali nahi hai” swaps the exercise. “Easy tha” adds weight to the next set. “Bahut bhaari” takes some off."],
          ["Keep the habit", "A weekly goal and streak, every session saved, and your records for each lift. All of it stays on your phone."],
        ].map(([title, body], i) => (
          <li key={title}>
            <p className="font-display text-3xl font-bold text-zinc-700">{i + 1}</p>
            <p className="mt-1 font-semibold text-zinc-100">{title}</p>
            <p className="mt-1 text-sm leading-relaxed text-zinc-400">{body}</p>
          </li>
        ))}
      </ol>

      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.15em] text-zinc-400">Your coach speaks</p>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-zinc-300">
          {LANGUAGES.map((l) => (
            <span key={l.code}>{l.label}</span>
          ))}
        </p>
        <p className="mt-4 text-xs text-zinc-500">
          Built with Sarvam AI: Saaras v4 listens, Sarvam 105B understands, Mayura translates, Bulbul v4 Flash speaks,
          Document AI reads your chart, Prism watches for pain, Dictate writes up your training note, voice cloning lets the coach sound like your own trainer, Voice Agents runs the live call with Josh, Token Factory backs up the chat model.
        </p>
      </div>
    </section>
  );
}
