"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PitchMore, PitchTop } from "@/components/Pitch";
import { History, Records } from "@/components/Progress";
import { HabitCard, PlanCard, SessionCard, SummaryCard } from "@/components/Train";
import { buildPlan, habit, isBarbell, platesFor, type Plan, type PlanItem, type Recap, type SessionStep } from "@/lib/coach";
import { LANGUAGES, beats, buildContext, dayKey, formatSet, type Entry, type TurnResult } from "@/lib/gym";
import { shrinkPhoto } from "@/lib/image";
import { addEntries, currentEntries, loadDemo, removeEntry, setChartPlan, setGoal, useChartPlan, useEntries, useGoal, useToday } from "@/lib/store";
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
  | { kind: "announce"; step: Omit<SessionStep, "next">; first?: boolean }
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
  const [last, setLast] = useState<{ transcript?: string; coachText: string; canReplay: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [tab, setTab] = useState<Tab>("today");
  const [newRecords, setNewRecords] = useState<string[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [summary, setSummary] = useState<Recap | null>(null);
  const [reading, setReading] = useState(false);
  const chartPlan = useChartPlan();
  // Changes the lifter asked for by voice today: swapped exercises and what they said is taken.
  const [edited, setEdited] = useState<{ base: string; plan: Plan } | null>(null);
  const [busyGear, setBusyGear] = useState<string[]>([]);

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
          body: JSON.stringify({ ...body, lang: live.current.lang }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
        setLast({ coachText: data.text, canReplay: !!data.audio });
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
    void say({ kind: "announce", step, first: true });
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

  async function send(body: FormData) {
    const s = session;
    setBusy(true);
    setError(null);
    body.append("lang", lang);
    body.append("context", JSON.stringify({ ...buildContext(currentEntries()), plan: plan ?? undefined, session: s ? stepOf(s) : undefined, busy: busyGear }));
    try {
      const res = await fetch("/api/turn", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      const turn = data as TurnResult;
      setLast({ transcript: turn.transcript, coachText: turn.coachText, canReplay: !!turn.audio });

      // A set that beats everything logged before for that exercise is a personal record.
      const before = currentEntries();
      const records = turn.entries.filter((e) => {
        const prior = before.filter((p) => p.exercise === e.exercise);
        return prior.length > 0 && prior.every((p) => beats(e, p));
      });
      setNewRecords(records.map((e) => `${e.exercise} ${formatSet(e)}`));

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
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  const recorder = useRecorder(
    (blob) => {
      const body = new FormData();
      body.append("audio", blob);
      void sendRef.current(body);
    },
    (message) => setError(message),
  );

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
    document.getElementById("coach")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const micLabel = recorder.recording
    ? "Listening… I stop when you do"
    : busy
      ? "Thinking…"
      : session
        ? "Tap and say “done”, or the reps you got"
        : "Tap and say your set";
  const sessionStep = session ? stepOf(session) : null;
  // Things worth saying right now. Tapping one sends it, so the app can be tried without a microphone.
  const hints = sessionStep
    ? ["done", "easy tha", "bahut bhaari tha", `${sessionStep.exercise} khaali nahi hai`, ...(isBarbell(sessionStep.exercise) ? ["kaunsi plates lagaun?"] : [])]
    : ["bench press 60 kilo 8 reps", "aaj kya karna hai?", "100 kilo ke liye kaunsi plates?", ...(todayGroups.length ? ["easy tha", "delete the last set"] : [])];

  return (
    <div className="mx-auto grid w-full max-w-6xl flex-1 gap-10 px-5 py-8 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-x-16 lg:gap-y-10 lg:py-14">
      <div className="order-1 lg:col-start-1 lg:row-start-1">
        <PitchTop onSample={showSample} />
      </div>
      <div className="order-3 lg:col-start-1 lg:row-start-2">
        <PitchMore />
      </div>
      <main
        id="coach"
        className="order-2 mx-auto flex w-full max-w-md scroll-mt-4 flex-col gap-5 lg:sticky lg:top-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-h-[calc(100vh-4rem)] lg:self-start lg:overflow-y-auto lg:rounded-[2.25rem] lg:border lg:border-zinc-800 lg:bg-zinc-950 lg:p-6 lg:shadow-[0_0_80px_-20px_rgba(163,230,53,0.25)]"
      >
        <header className="flex items-center justify-between">
          <div>
            <p className="font-display text-2xl font-bold tracking-tight">
              Rep<span className="text-lime-400">Bolo</span>
            </p>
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

        {session && (
          <SessionCard
            title={session.title}
            step={sessionStep!}
            plates={platesFor(sessionStep!.exercise, sessionStep!.weightKg)}
            exerciseNo={session.idx + 1}
            exerciseCount={session.items.length}
            restLeft={restLeft}
            onSkipRest={skipRest}
            onSkipExercise={skipExercise}
            onEnd={() => finishSession(session)}
          />
        )}

        <section className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={recorder.recording ? recorder.stop : recorder.start}
            disabled={busy}
            aria-pressed={recorder.recording}
            aria-label={micLabel}
            className={`flex items-center justify-center rounded-full text-5xl font-black text-zinc-950 shadow-[0_0_60px_-10px_rgba(163,230,53,0.6)] transition active:scale-95 disabled:opacity-60 ${
              session ? "h-28 w-28" : "h-36 w-36"
            } ${recorder.recording ? "animate-pulse bg-red-500" : "bg-lime-400 hover:bg-lime-300"}`}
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
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <span className="text-xs text-zinc-500">Say, or tap to try:</span>
            {hints.map((h) => (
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
          </div>
        </section>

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

        {last && (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
            {last.transcript && (
              <>
                <p className="text-xs uppercase tracking-wide text-zinc-500">You said</p>
                <p className="mb-3 text-sm text-zinc-300">{last.transcript}</p>
              </>
            )}
            <p className="text-xs uppercase tracking-wide text-lime-400">Coach</p>
            <p className="text-lg leading-snug">{last.coachText}</p>
            {newRecords.map((r) => (
              <p key={r} className="mt-3 rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-zinc-950">
                New personal record: {r}
              </p>
            ))}
            {last.canReplay && (
              <button type="button" onClick={() => player.current?.play().catch(() => {})} className="mt-3 text-sm text-lime-400 underline underline-offset-4">
                Hear it again
              </button>
            )}
          </section>
        )}

        {summary && !session && <SummaryCard recap={summary} onClose={() => setSummary(null)} />}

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
              {habitStats && <HabitCard habit={habitStats} onGoal={setGoal} />}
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

        <audio ref={player} hidden />
        <footer className="pt-2 text-center text-xs text-zinc-600">Your log stays in this browser.</footer>
      </main>
    </div>
  );
}
