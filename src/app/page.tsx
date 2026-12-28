"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CallButton } from "@/components/Call";
import { NoteCard } from "@/components/Note";
import { PitchMore, PitchTop } from "@/components/Pitch";
import { History, Records } from "@/components/Progress";
import { ShareCard } from "@/components/Share";
import { HabitCard, PlanCard, SessionCard, SummaryCard } from "@/components/Train";
import { VoiceCard } from "@/components/Voice";
import { COACH_NAME, buildPlan, habit, isBarbell, line, platesFor, type Plan, type PlanItem, type Recap, type SessionStep } from "@/lib/coach";
import { LANGUAGES, beats, buildContext, dayKey, estimatedMax, formatDay, formatSet, personalRecords, type Entry, type TurnResult } from "@/lib/gym";
import { shrinkPhoto } from "@/lib/image";
import { addEntries, currentEntries, loadDemo, removeEntry, currentVoice, setChartPlan, setGoal, useChartPlan, useEntries, useGoal, useNotes, useToday, useVoice } from "@/lib/store";
import { fromBase64 } from "@/lib/wav";
import { useRecorder } from "@/lib/useRecorder";

type Tab = "today" | "history" | "records";
const TABS: [Tab, string][] = [["today", "Today"], ["history", "History"], ["records", "Records"]];

type Session = {
  title: string;
  items: PlanItem[];
  idx: number; // which exercise
  setNo: number; // 1-based
  reps: number; // target for the current set; drops if the lifter falls short
  startedAt: number;
  records: string[]; // exercises with a new personal record this session
};

type SayBody =
  | { kind: "announce"; step: Omit<SessionStep, "next">; first?: boolean; awayDays?: number }
  | { kind: "go" }
  | { kind: "plan"; plan: { title: string; starter: boolean; items: PlanItem[] } }
  | { kind: "recap"; recap: Recap };

function stepOf(s: Session): SessionStep {
  const item = s.items[s.idx];
  const upcoming = s.items[s.idx + 1];
  const next =
    s.setNo < item.sets
      ? { exercise: item.exercise, weightKg: item.weightKg, reps: s.reps, setNo: s.setNo + 1, totalSets: item.sets }
      : upcoming
        ? { exercise: upcoming.exercise, weightKg: upcoming.weightKg, reps: upcoming.reps, setNo: 1, totalSets: upcoming.sets }
        : null;
  return { exercise: item.exercise, weightKg: item.weightKg, reps: s.reps, setNo: s.setNo, totalSets: item.sets, next };
}

/** The set in progress, without the look-ahead; what the coach announces. */
function currentStep(s: Session): Omit<SessionStep, "next"> {
  const { exercise, weightKg, reps, setNo, totalSets } = stepOf(s);
  return { exercise, weightKg, reps, setNo, totalSets };
}

export default function Home() {
  const entries = useEntries();
  const today = useToday();
  const goal = useGoal();
  const [lang, setLang] = useState<string>("hi-IN");
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [last, setLast] = useState<{ transcript?: string; coachText: string; canReplay: boolean; pair?: TurnResult["pair"]; steps?: TurnResult["steps"] } | null>(null);
  // While a turn is in flight: which Sarvam step it has most likely reached (paced by a timer, not reported by the server).
  const [stages, setStages] = useState<string[]>([]);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [tab, setTab] = useState<Tab>("today");
  const [newRecords, setNewRecords] = useState<{ exercise: string; weightKg: number | null; reps: number | null }[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [summary, setSummary] = useState<Recap | null>(null);
  const [reading, setReading] = useState(false);
  const chartPlan = useChartPlan();
  const notes = useNotes();
  const voice = useVoice();
  // Changes the lifter asked for by voice today: swapped exercises and what they said is taken.
  const [edited, setEdited] = useState<{ base: string; plan: Plan } | null>(null);
  const [busyGear, setBusyGear] = useState<string[]>([]);
  // Hands-free: the mic opens by itself after the coach speaks, for the length of a guided session.
  const [handsFree, setHandsFree] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [moreHints, setMoreHints] = useState(false);
  const misses = useRef(0); // hands-free turns in a row that were only noise

  const player = useRef<HTMLAudioElement | null>(null);
  const goTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Timers and recorder callbacks fire later, so they read the latest values through refs.
  const live = useRef({ lang, session, goal, today });
  useEffect(() => {
    live.current = { lang, session, goal, today };
  });

  useEffect(() => {
    if (restEndsAt == null) return;
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [restEndsAt]);
  useEffect(() => () => void (goTimer.current && clearTimeout(goTimer.current)), []);

  const restLeft = restEndsAt == null ? 0 : Math.max(0, Math.ceil((restEndsAt - now) / 1000));

  const autoPlan = useMemo(() => (today ? buildPlan(entries, today) : null), [entries, today]);
  const basePlan = chartPlan ?? autoPlan;
  // A voice edit only holds while the plan it was made on is still today's plan.
  const baseKey = basePlan ? JSON.stringify([basePlan.title, basePlan.items]) : "";
  const plan = edited && edited.base === baseKey ? edited.plan : basePlan;
  const habitStats = useMemo(() => (today ? habit(entries, today, goal) : null), [entries, today, goal]);
  const todayGroups = useMemo(() => {
    const groups = new Map<string, Entry[]>();
    if (!today) return [];
    for (const e of entries) {
      if (dayKey(e.at) !== today) continue;
      groups.set(e.exercise, [...(groups.get(e.exercise) ?? []), e]);
    }
    return [...groups.entries()];
  }, [entries, today]);
  const doneToday = useMemo(() => Object.fromEntries(todayGroups.map(([name, sets]) => [name, sets.length])), [todayGroups]);

  const play = useCallback((audio: string | null) => {
    if (!audio || !player.current) return;
    player.current.src = `data:audio/mpeg;base64,${audio}`;
    player.current.play().catch(() => {});
  }, []);

  /** The coach speaking on its own: announcing a set, ending a rest, reading the plan, the recap. */
  const say = useCallback(
    async (body: SayBody) => {
      try {
        const res = await fetch("/api/say", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...body, lang: live.current.lang, voice: currentVoice()?.wav }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
        setLast({ coachText: data.text, canReplay: !!data.audio, steps: data.steps });
        setNewRecords([]);
        play(data.audio);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong.");
      }
    },
    [play],
  );

  function clearRest() {
    if (goTimer.current) clearTimeout(goTimer.current);
    goTimer.current = null;
    setRestEndsAt(null);
  }

  function finishSession(s: Session, extraRecords: string[] = []) {
    clearRest();
    setSession(null);
    const done = currentEntries().filter((e) => e.at >= s.startedAt);
    if (!done.length) return;
    const recap: Recap = {
      sets: done.length,
      volumeKg: Math.round(done.reduce((sum, e) => sum + (e.weightKg ?? 0) * (e.reps ?? 0), 0)),
      records: [...new Set([...s.records, ...extraRecords])],
      weekCount: live.current.today ? habit(currentEntries(), live.current.today, live.current.goal).thisWeek : 0,
      goal: live.current.goal,
    };
    setSummary(recap);
    void say({ kind: "recap", recap });
  }

  function startSession() {
    if (!plan || !plan.items.length) return;
    const s: Session = { title: plan.title, items: plan.items, idx: 0, setNo: 1, reps: plan.items[0].reps, startedAt: Date.now(), records: [] };
    clearRest();
    setSummary(null);
    setError(null);
    setSession(s);
    setTab("today");
    const step = currentStep(s);
    // Days since the last workout, so the coach can welcome a lifter back after a gap.
    const lastAt = Math.max(0, ...entries.filter((e) => dayKey(e.at) !== today).map((e) => e.at));
    const awayDays = lastAt ? Math.floor((Date.now() - lastAt) / 86_400_000) : 0;
    void say({ kind: "announce", step, first: true, awayDays });
    document.getElementById("coach")?.scrollTo({ top: 0 });
    document.getElementById("coach")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function skipRest() {
    clearRest();
    if (!session) return;
    const step = currentStep(session);
    void say({ kind: "announce", step });
  }

  function skipExercise() {
    if (!session) return;
    const upcoming = session.items[session.idx + 1];
    if (!upcoming) return finishSession(session);
    const s = { ...session, idx: session.idx + 1, setNo: 1, reps: upcoming.reps };
    clearRest();
    setSession(s);
    const step = currentStep(s);
    void say({ kind: "announce", step });
  }

  /** quiet: the turn came from the open hands-free mic, so noise must not make the coach talk. */
  async function send(body: FormData, quiet = false) {
    const s = session;
    setBusy(true);
    const list = [...(body.has("audio") ? ["Saaras · hearing you"] : []), "Sarvam 105B + Prism · understanding", ...(lang === "en-IN" ? [] : ["Mayura · into your language"]), currentVoice() ? "Voice cloning · speaking" : "Bulbul · speaking"];
    setStages(list);
    setStage(0);
    const pace = setInterval(() => setStage((n) => Math.min(n + 1, list.length - 1)), 900);
    if (!quiet) setError(null);
    body.append("lang", lang);
    if (quiet) body.append("quiet", "1");
    // The coach answers in the voice the lifter recorded, if there is one.
    const own = currentVoice();
    if (own) body.append("voice", new Blob([fromBase64(own.wav)], { type: "audio/wav" }), "voice.wav");
    body.append("context", JSON.stringify({ ...buildContext(currentEntries()), plan: plan ?? undefined, session: s ? stepOf(s) : undefined, busy: busyGear }));
    try {
      const res = await fetch("/api/turn", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      const turn = data as TurnResult;
      // On a wide screen the app scrolls inside its own frame; bring the reply back into view.
      if (!(quiet && !turn.coachText)) {
        const frame = document.getElementById("coach");
        frame?.scrollTo({ top: 0, behavior: "smooth" });
        // On a phone, typing scrolls the page down to the text box; come back up to the reply.
        if (frame && frame.getBoundingClientRect().top < -8) frame.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      if (quiet && !turn.coachText) {
        // Background noise or someone else's conversation: say nothing and keep listening.
        if (++misses.current >= 4) {
          setHandsFree(false);
          setError("Hands-free is paused because I kept hearing background noise. Tap the mic to talk.");
        }
        return;
      }
      misses.current = 0;
      setError(null);
      setLast({ transcript: turn.transcript, coachText: turn.coachText, canReplay: !!turn.audio, pair: turn.pair, steps: turn.steps });

      // A set that beats everything logged before for that exercise is a personal record.
      const before = currentEntries();
      const records = turn.entries.filter((e) => {
        const prior = before.filter((p) => p.exercise === e.exercise);
        return prior.length > 0 && prior.every((p) => beats(e, p));
      });
      setNewRecords(records.map((e) => ({ exercise: e.exercise, weightKg: e.weightKg, reps: e.reps })));

      if (turn.intent === "undo") {
        const todays = before.filter((e) => dayKey(e.at) === dayKey(Date.now()));
        const lastSet = todays.sort((a, b) => b.at - a.at)[0];
        if (lastSet) removeEntry(lastSet.id);
      }
      if (turn.entries.length) {
        addEntries(turn.entries.flatMap((e) => Array.from({ length: e.sets }, () => ({ exercise: e.exercise, weightKg: e.weightKg, reps: e.reps }))));
        setTab("today");
      }
      if (turn.intent === "plan") setTab("today");
      // Pain or dizziness: the countdown to the next set no longer applies.
      if (turn.stop) clearRest();

      // "The bench is taken": put the replacement into today's plan and the running session.
      let running = s;
      const sw = turn.swap;
      if (sw) {
        const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
        setBusyGear((b) => [...b, sw.from]);
        if (plan?.items.some((i) => same(i.exercise, sw.from))) {
          setEdited({ base: baseKey, plan: { ...plan, items: plan.items.map((i) => (same(i.exercise, sw.from) ? { ...sw.to, sets: i.sets } : i)) } });
        }
        if (running) {
          const current = same(running.items[running.idx].exercise, sw.from);
          running = {
            ...running,
            items: running.items.map((i) => (same(i.exercise, sw.from) ? { ...sw.to, sets: i.sets } : i)),
            reps: current ? sw.to.reps : running.reps,
          };
          setSession(running);
        }
        setTab("today");
      }
      // "I only have 30 minutes": the shortened plan replaces what is left of today.
      if (turn.trimmed) {
        const short = turn.trimmed;
        setEdited({ base: baseKey, plan: short });
        if (running) {
          const here = running.items[running.idx];
          const now = short.items.find((i) => i.exercise === here.exercise);
          const later = short.items.filter((i) => !running!.items.slice(0, running!.idx + 1).some((d) => d.exercise === i.exercise));
          running = {
            ...running,
            items: [...running.items.slice(0, running.idx), now ? { ...here, sets: Math.max(running.setNo - 1 + now.sets, running.setNo) } : { ...here, sets: running.setNo }, ...later],
          };
          setSession(running);
        }
        setTab("today");
      }
      // "That was easy" / "too heavy" on its own: change the rest of the current exercise.
      const adj = turn.adjust;
      if (adj && running && !turn.entries.length && running.items[running.idx].exercise.toLowerCase() === adj.exercise.toLowerCase()) {
        running = { ...running, items: running.items.map((i, n) => (n === running!.idx ? { ...i, weightKg: adj.weightKg } : i)), reps: adj.reps };
        setSession(running);
      }

      if (s && turn.entries.length && !turn.stop) {
        const step = stepOf(s);
        const recordNames = records.map((e) => e.exercise);
        if (!step.next) {
          // Last set of the workout: the recap replaces the usual reply.
          finishSession(s, recordNames);
          return;
        }
        const sameExercise = step.next.exercise === step.exercise;
        setSession({
          ...s,
          // A set logged with "easy" or "too heavy" changes the weight for the sets left.
          items: adj && sameExercise ? s.items.map((i, n) => (n === s.idx ? { ...i, weightKg: adj.weightKg } : i)) : s.items,
          idx: sameExercise ? s.idx : s.idx + 1,
          setNo: step.next.setNo,
          reps: sameExercise ? (turn.nextReps ?? s.reps) : step.next.reps,
          records: [...s.records, ...recordNames],
        });
        if (goTimer.current) clearTimeout(goTimer.current);
        goTimer.current = setTimeout(() => {
          goTimer.current = null;
          setRestEndsAt(null);
          if (live.current.session) void say({ kind: "go" });
        }, turn.restSeconds * 1000);
      }
      if (turn.restSeconds > 0) {
        setNow(Date.now());
        setRestEndsAt(Date.now() + turn.restSeconds * 1000);
      }
      play(turn.audio);
    } catch (e) {
      if (!quiet) setError(e instanceof Error ? e.message : "Something went wrong.");
      else if (++misses.current >= 4) {
        setHandsFree(false);
        setError("Hands-free is paused. Tap the mic to talk.");
      }
    } finally {
      clearInterval(pace);
      setBusy(false);
    }
  }

  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  const recorder = useRecorder(
    (blob, fromHandsFree) => {
      const body = new FormData();
      body.append("audio", blob);
      void sendRef.current(body, fromHandsFree);
    },
    (message) => setError(message),
    () => setHandsFree(false),
  );

  // Hands-free keeps the mic waiting whenever the coach is not talking or thinking.
  const { state: micState, listen, cancel, release } = recorder;
  const wantListen = handsFree && !!session && !busy && !speaking;
  useEffect(() => {
    if (wantListen) {
      if (micState === "idle") void listen();
    } else if (micState === "waiting") cancel();
  }, [wantListen, micState, listen, cancel]);
  const micHeld = handsFree && !!session;
  useEffect(() => {
    if (!micHeld) {
      release();
      return;
    }
    misses.current = 0;
    // Keep the screen on: a locked phone stops listening.
    let lock: { release: () => Promise<void> } | null = null;
    let gone = false;
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    wakeLock
      ?.request("screen")
      .then((l) => {
        if (gone) void l.release();
        else lock = l;
      })
      .catch(() => {});
    return () => {
      gone = true;
      void lock?.release();
    };
  }, [micHeld, release]);

  function submitTyped(ev: React.FormEvent) {
    ev.preventDefault();
    const text = typed.trim();
    if (!text || busy || recorder.recording) return;
    setTyped("");
    sendText(text);
  }

  function sendText(text: string) {
    const body = new FormData();
    body.append("text", text);
    void send(body);
  }

  /** Photo of a trainer's chart: Document AI reads it and it becomes today's plan. */
  async function readChart(file: File) {
    setReading(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("image", await shrinkPhoto(file), "chart.jpg");
      const res = await fetch("/api/chart", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "I could not read that chart.");
      setChartPlan(data.plan);
      setEdited(null);
      setTab("today");
      void say({ kind: "plan", plan: data.plan });
    } catch (e) {
      setError(e instanceof Error ? e.message : "I could not read that chart.");
    } finally {
      setReading(false);
    }
  }

  function showSample() {
    loadDemo();
    setTab("records");
    document.getElementById("coach")?.scrollTo({ top: 0 });
    document.getElementById("coach")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const micLabel = recorder.recording
    ? "Listening… I stop when you do"
    : handsFree && session && speaking
      ? "Coach is speaking…"
    : recorder.waiting
      ? "Hands-free: just say “done” when you finish"
      : busy
      ? "Thinking…"
      : session
        ? "Tap and say “done”, or the reps you got"
        : "Tap and say your set";
  const sessionStep = session ? stepOf(session) : null;
  // What Josh should know on a live call: today's plan and the lifter's best sets.
  const callContext = useMemo(() => {
    const bits: string[] = [];
    if (plan?.items.length) bits.push(`Today's plan (${plan.title}): ${plan.items.map((i) => `${i.exercise} ${i.sets} sets of ${i.reps}${i.weightKg == null ? "" : ` at ${i.weightKg} kg`}`).join("; ")}.`);
    const done = todayGroups.map(([name, sets]) => `${name} ${sets.map((x) => formatSet(x)).join(", ")}`);
    if (done.length) bits.push(`Done today: ${done.join("; ")}.`);
    const bests = personalRecords(entries).slice(0, 8).map((r) => `${r.exercise} ${formatSet(r.best)}`);
    if (bests.length) bits.push(`Best sets so far: ${bests.join("; ")}.`);
    if (habitStats) bits.push(`This week: ${habitStats.thisWeek} of ${habitStats.goal} sessions.`);
    return bits.join(" ").slice(0, 900) || "No workouts logged yet. This is a new lifter.";
  }, [plan, todayGroups, entries, habitStats]);
  // Things worth saying right now. Tapping one sends it, so the app can be tried without a microphone.
  const hints = sessionStep
    ? ["done", "easy tha", "last rep mushkil tha", "bahut bhaari tha", `${sessionStep.exercise} khaali nahi hai`, ...(isBarbell(sessionStep.exercise) ? ["kaunsi plates lagaun?"] : [])]
    : ["bench press 60 kilo 8 reps", "aaj kya karna hai?", "sirf 30 minute hain", "mera bench max kitna hai?", "100 kilo ke liye kaunsi plates?", ...(todayGroups.length ? ["last rep mushkil tha", "easy tha", "delete the last set"] : [])];

  return (
    <div className="mx-auto grid w-full max-w-6xl flex-1 gap-10 px-5 py-8 lg:grid-cols-[minmax(0,1fr)_460px] lg:gap-x-12 lg:gap-y-10 lg:py-14">
      <div className="order-1 lg:col-start-1 lg:row-start-1">
        <PitchTop onSample={showSample} onStart={startSession} />
      </div>
      <div className="order-3 lg:col-start-1 lg:row-start-2">
        <PitchMore />
      </div>
      <main
        id="coach"
        className="coach-frame order-2 mx-auto flex w-full max-w-md scroll-mt-4 flex-col gap-5 lg:sticky lg:max-w-none lg:top-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-h-[calc(100vh-4rem)] lg:self-start lg:overflow-y-auto lg:rounded-[2.25rem] lg:border lg:border-zinc-800 lg:bg-zinc-950 lg:p-5 lg:shadow-[0_0_80px_-20px_rgba(163,230,53,0.25)]"
      >
        <header className="flex items-center justify-between gap-3">
          <div>
            <p className="font-display text-2xl font-bold tracking-tight">
              Rep<span className="text-lime-400">Bolo</span>
            </p>
            <p className="whitespace-nowrap text-xs text-zinc-400">Say it. Your coach does the rest.</p>
          </div>
          <select
            aria-label="Language"
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </header>

        {session && (
          <SessionCard
            title={session.title}
            step={sessionStep!}
            plates={platesFor(sessionStep!.exercise, sessionStep!.weightKg)}
            exerciseNo={session.idx + 1}
            exerciseCount={session.items.length}
            restLeft={restLeft}
            handsFree={handsFree}
            onHandsFree={setHandsFree}
            onSkipRest={skipRest}
            onSkipExercise={skipExercise}
            onEnd={() => finishSession(session)}
          />
        )}

        {last && (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            {last.transcript && (
              <>
                <p className="text-xs uppercase tracking-wide text-zinc-500">You said</p>
                <p className="mb-3 text-sm text-zinc-300">{last.transcript}</p>
              </>
            )}
            <p className="text-xs uppercase tracking-wide text-lime-400">Coach {COACH_NAME}</p>
            <p className="text-lg leading-snug">{last.coachText}</p>
            {newRecords.map((r) => (
              <p key={r.exercise} className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-zinc-950">
                <span>
                  New personal record: {r.exercise} {formatSet(r)}
                </span>
                <ShareCard
                  label="Share"
                  className="shrink-0 rounded-md bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-lime-300"
                  data={{
                    kind: "record",
                    exercise: r.exercise,
                    set: formatSet(r),
                    weightKg: r.weightKg,
                    maxKg: estimatedMax(r.weightKg, r.reps),
                    barbell: isBarbell(r.exercise),
                    quote: line("record", entries.length),
                    day: today ? formatDay(today) : "",
                  }}
                />
              </p>
            ))}
            {last.pair && !session && (
              <dl className="mt-3 grid grid-cols-2 gap-2">
                {[
                  ["Last set", formatSet(last.pair.last)],
                  ["Next set", formatSet(last.pair.next)],
                ].map(([label, value], i) => (
                  <div key={label} className={`rounded-xl px-3 py-2 ${i ? "border border-lime-400/40 bg-lime-400/10" : "bg-zinc-800/70"}`}>
                    <dt className="text-[11px] uppercase tracking-wide text-zinc-400">
                      {label} · {last.pair!.exercise}
                    </dt>
                    <dd className={`font-display text-xl font-bold ${i ? "text-lime-300" : "text-zinc-100"}`}>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {last.steps && last.steps.length > 0 && (
              <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-zinc-500">
                <span>Sarvam, this turn:</span>
                {last.steps.map((st) => (
                  <span key={st.product} title={st.model} className="rounded-full border border-zinc-700 px-2 py-0.5 text-zinc-300">
                    {st.product} <span className="text-zinc-500">{st.ms < 5 ? "cached" : st.ms < 1000 ? `${st.ms} ms` : `${(st.ms / 1000).toFixed(1)} s`}</span>
                  </span>
                ))}
              </p>
            )}
            {last.canReplay && (
              <button type="button" onClick={() => player.current?.play().catch(() => {})} className="mt-3 text-sm text-lime-400 underline underline-offset-4">
                Hear it again
              </button>
            )}
          </section>
        )}

        <section className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={recorder.waiting ? () => setHandsFree(false) : recorder.recording ? recorder.stop : recorder.start}
            disabled={busy}
            aria-pressed={recorder.recording}
            aria-label={micLabel}
            className={`flex items-center justify-center rounded-full text-5xl font-black text-zinc-950 shadow-[0_0_60px_-10px_rgba(163,230,53,0.6)] transition active:scale-95 disabled:opacity-60 ${
              session || last ? "h-28 w-28" : "h-36 w-36"
            } ${recorder.recording ? "animate-pulse bg-red-500" : recorder.waiting ? "animate-pulse bg-lime-400 ring-8 ring-lime-400/25" : "bg-lime-400 hover:bg-lime-300"}`}
          >
            {recorder.recording ? (
              <svg width="44" height="44" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
              </svg>
            ) : busy ? (
              "…"
            ) : (
              <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="2.5" width="6" height="11.5" rx="3" fill="currentColor" />
                <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
              </svg>
            )}
          </button>
          <p className="text-sm text-zinc-300" aria-live="polite">
            {micLabel}
          </p>
          {busy && stages.length > 0 && (
            <ol aria-label="What Sarvam is doing" className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
              {stages.map((label, i) => (
                <li
                  key={label}
                  className={`rounded-full border px-2.5 py-1 transition ${
                    i < stage ? "border-lime-400/40 text-lime-300/80" : i === stage ? "animate-pulse border-lime-400 bg-lime-400/15 text-lime-200" : "border-zinc-800 text-zinc-600"
                  }`}
                >
                  {i < stage ? "✓ " : ""}
                  {label}
                </li>
              ))}
            </ol>
          )}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <span className="text-xs text-zinc-500">Say, or tap to try:</span>
            {(moreHints ? hints : hints.slice(0, 3)).map((h) => (
              <button
                key={h}
                type="button"
                disabled={busy || recorder.recording}
                onClick={() => sendText(h)}
                className="rounded-full border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 transition hover:border-lime-400 hover:text-lime-300 disabled:opacity-40"
              >
                &ldquo;{h}&rdquo;
              </button>
            ))}
            {hints.length > 3 && (
              <button type="button" onClick={() => setMoreHints(!moreHints)} className="px-1 text-xs text-lime-400 underline underline-offset-4">
                {moreHints ? "fewer" : `${hints.length - 3} more`}
              </button>
            )}
          </div>
        </section>

        {!session && plan && (
          <nav aria-label="What your coach can do" className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy || recorder.recording || reading || !plan.items.length}
              onClick={() => {
                setHandsFree(true);
                startSession();
              }}
              className="col-span-2 rounded-xl bg-lime-400 px-3 py-2.5 text-left text-zinc-950 transition hover:bg-lime-300 disabled:opacity-50"
            >
              <span className="block text-sm font-bold">Hands-free workout</span>
              <span className="block text-[11px] leading-tight text-zinc-800">Phone down. Say “done” after each set</span>
            </button>
            <label
              className={`cursor-pointer rounded-xl border border-zinc-700 px-3 py-2.5 text-left transition hover:border-lime-400 ${busy || reading ? "pointer-events-none opacity-50" : ""}`}
            >
              <span className="block text-sm font-bold text-zinc-100">{reading ? "Reading your chart…" : "Photo of your chart"}</span>
              <span className="block text-[11px] leading-tight text-zinc-400">Your trainer’s plan becomes today’s workout</span>
              <input
                type="file"
                accept="image/jpeg,image/png"
                className="sr-only"
                disabled={busy || reading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void readChart(file);
                }}
              />
            </label>
            <button
              type="button"
              disabled={busy || recorder.recording}
              onClick={() => {
                setTab("today");
                void say({ kind: "plan", plan });
              }}
              className="rounded-xl border border-zinc-700 px-3 py-2.5 text-left transition hover:border-lime-400 disabled:opacity-50"
            >
              <span className="block text-sm font-bold text-zinc-100">Today’s plan</span>
              <span className="block text-[11px] leading-tight text-zinc-400">Hear what to do and how heavy</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("today");
                setTimeout(() => document.getElementById("note")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
              }}
              className="rounded-xl border border-zinc-700 px-3 py-2.5 text-left transition hover:border-lime-400"
            >
              <span className="block text-sm font-bold text-zinc-100">Training note</span>
              <span className="block text-[11px] leading-tight text-zinc-400">Speak a diary entry for today</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("today");
                setTimeout(() => document.getElementById("voice")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
              }}
              className="rounded-xl border border-zinc-700 px-3 py-2.5 text-left transition hover:border-lime-400"
            >
              <span className="block text-sm font-bold text-zinc-100">Coach’s voice</span>
              <span className="block text-[11px] leading-tight text-zinc-400">{voice ? "Speaking in your recorded voice" : "Make Josh sound like your trainer"}</span>
            </button>
            <CallButton
              context={callContext}
              disabled={busy || recorder.recording}
              className="col-span-2 flex items-center justify-between gap-3 rounded-xl border border-lime-400/50 px-3 py-2.5 text-left transition hover:bg-lime-400/10 disabled:opacity-50"
            >
              <span>
                <span className="block text-sm font-bold text-lime-300">Talk to Josh</span>
                <span className="block text-[11px] leading-tight text-zinc-400">A two-minute live call. Ask anything about training, interrupt any time</span>
              </span>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-lime-300">
                <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
              </svg>
            </CallButton>
          </nav>
        )}

        <form onSubmit={submitTyped} className="flex gap-2">
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="…or type it"
            maxLength={300}
            className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-lime-400"
          />
          <button type="submit" disabled={busy || recorder.recording || !typed.trim()} className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-40">
            Send
          </button>
        </form>

        {error && (
          <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}

        {!session && restLeft > 0 && (
          <p className="flex items-baseline justify-between rounded-xl border border-lime-400/30 bg-lime-400/10 px-4 py-2 text-sm text-lime-200">
            <span>Rest before the next set</span>
            <span className="font-mono text-2xl text-zinc-50">
              {Math.floor(restLeft / 60)}:{String(restLeft % 60).padStart(2, "0")}
            </span>
          </p>
        )}

        {summary && !session && <SummaryCard recap={summary} day={today ? formatDay(today) : ""} onClose={() => setSummary(null)} />}

        <section>
          <div role="tablist" aria-label="Your log" className="mb-3 flex gap-1 rounded-xl bg-zinc-900 p-1">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${tab === id ? "bg-zinc-100 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === "history" && <History entries={entries} />}
          {tab === "records" && <Records entries={entries} />}
          {tab === "today" && (
            <div className="flex flex-col gap-3">
              {plan && !session && (
                <PlanCard
                  plan={plan}
                  done={doneToday}
                  busy={busy || recorder.recording || reading}
                  fromChart={!!chartPlan}
                  reading={reading}
                  onStart={startSession}
                  onHear={() => void say({ kind: "plan", plan })}
                  onChart={(file) => void readChart(file)}
                  onClearChart={() => {
                    setChartPlan(null);
                    setEdited(null);
                  }}
                />
              )}
              {today && !session && <NoteCard day={today} lang={lang} note={notes[today]} disabled={busy || recorder.recording} />}
              {!session && <VoiceCard voice={voice} disabled={busy || recorder.recording} />}
              {habitStats && <HabitCard habit={habitStats} onGoal={setGoal} />}
              {todayGroups.length === 0 ? (
                <p className="text-sm text-zinc-500">Nothing logged today yet. Your first set is one sentence away.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {todayGroups.map(([exercise, sets]) => (
                    <li key={exercise} className="rounded-xl border border-zinc-800 p-3">
                      <p className="font-semibold">{exercise}</p>
                      <ul className="mt-1 flex flex-wrap gap-2">
                        {sets.map((s) => (
                          <li key={s.id}>
                            <button type="button" onClick={() => removeEntry(s.id)} title="Remove this set" className="rounded-full bg-zinc-800 px-3 py-1 text-sm hover:bg-red-500/30">
                              {formatSet(s)} <span className="text-zinc-500">×</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        <audio
          ref={player}
          hidden
          onPlay={() => setSpeaking(true)}
          onEnded={() => setSpeaking(false)}
          onPause={() => setSpeaking(false)}
          onError={() => setSpeaking(false)}
        />
        <footer className="pt-2 text-center text-xs text-zinc-600">Your log stays in this browser.</footer>
      </main>
    </div>
  );
}
