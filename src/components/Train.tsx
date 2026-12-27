"use client";

import { ShareCard } from "@/components/Share";
import { line, type Habit, type Plan, type PlateLoad, type Recap, type SessionStep } from "@/lib/coach";

const target = (weightKg: number | null, reps: number) => (weightKg == null ? `${reps} reps` : `${weightKg} kg × ${reps}`);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The resolution itself: sessions this week against the goal, and the last four weeks. */
export function HabitCard({ habit, onGoal }: { habit: Habit; onGoal: (n: number) => void }) {
  const met = habit.thisWeek >= habit.goal;
  return (
    <div className="rounded-2xl border border-zinc-800 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">This week</p>
          <p className="font-display whitespace-nowrap text-xl font-bold">
            <span className={met ? "text-lime-400" : ""}>{habit.thisWeek}</span>
            <span className="text-zinc-500"> of {habit.goal} sessions</span>
          </p>
        </div>
        <p
          className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold ${
            habit.weekStreak > 0 ? "bg-lime-400 text-zinc-950" : "bg-zinc-800 text-zinc-400"
          }`}
        >
          {habit.weekStreak > 0 ? `${habit.weekStreak}-week streak` : "No streak yet"}
        </p>
      </div>

      <div className="mt-3 grid grid-cols-7 gap-1.5" role="img" aria-label={`Sessions over the last four weeks. ${habit.thisWeek} this week.`}>
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <span key={i} className="text-center text-[10px] text-zinc-600">
            {d}
          </span>
        ))}
        {habit.weeks.flat().map((d) => (
          <span
            key={d.day}
            title={d.day}
            className={`h-5 rounded-md ${
              d.trained ? "bg-lime-400" : d.future ? "bg-zinc-900" : "bg-zinc-800"
            } ${d.isToday ? "ring-2 ring-zinc-100 ring-offset-2 ring-offset-zinc-950" : ""}`}
          />
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between text-xs text-zinc-500">
        <span>Goal: sessions a week</span>
        <span className="flex items-center gap-2">
          <button type="button" onClick={() => onGoal(habit.goal - 1)} disabled={habit.goal <= 1} aria-label="Lower the weekly goal" className="h-6 w-6 rounded-full bg-zinc-800 text-zinc-200 disabled:opacity-40">
            −
          </button>
          <span className="w-4 text-center text-sm text-zinc-100">{habit.goal}</span>
          <button type="button" onClick={() => onGoal(habit.goal + 1)} disabled={habit.goal >= 7} aria-label="Raise the weekly goal" className="h-6 w-6 rounded-full bg-zinc-800 text-zinc-200 disabled:opacity-40">
            +
          </button>
        </span>
      </div>
    </div>
  );
}

/** What to do today, worked out from the lifter's own rotation. */
export function PlanCard({
  plan,
  done,
  busy,
  fromChart,
  reading,
  onStart,
  onHear,
  onChart,
  onClearChart,
}: {
  plan: Plan;
  done: Record<string, number>;
  busy: boolean;
  fromChart: boolean;
  reading: boolean;
  onStart: () => void;
  onHear: () => void;
  onChart: (file: File) => void;
  onClearChart: () => void;
}) {
  return (
    <div className="rounded-2xl border border-zinc-800 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
        Today&apos;s plan{fromChart ? " · from your chart" : ""}
      </p>
      <p className="font-display text-xl font-bold capitalize">{plan.title}</p>
      {plan.starter && <p className="mt-1 text-xs text-zinc-500">A simple first workout. Start light; the plan follows your own sessions from here.</p>}
      <ul className="mt-3 flex flex-col gap-2 text-sm">
        {plan.items.map((i) => {
          const n = Math.min(done[i.exercise] ?? 0, i.sets);
          return (
            <li key={i.exercise} className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className={n >= i.sets ? "text-zinc-500 line-through" : "text-zinc-100"}>{i.exercise}</span>
                {i.note === "lighter" && (
                  <span className="mt-0.5 block w-fit whitespace-nowrap rounded-full bg-amber-400/15 px-2 py-0.5 text-xs text-amber-300" title="No progress for three sessions, so today is lighter on purpose">
                    stalled · lighter today
                  </span>
                )}
              </span>
              <span className="shrink-0 whitespace-nowrap text-right text-zinc-400">
                {i.sets} × {target(i.weightKg, i.reps)}
                {n > 0 && <span className="ml-2 text-lime-400">{n}/{i.sets}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onStart} disabled={busy} className="rounded-full bg-lime-400 px-4 py-2 text-sm font-bold text-zinc-950 transition hover:bg-lime-300 disabled:opacity-50">
          Start guided session
        </button>
        <button type="button" onClick={onHear} disabled={busy} className="rounded-full border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-100 transition hover:border-zinc-500 disabled:opacity-50">
          Hear the plan
        </button>
      </div>
      <div className="mt-3 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
        {reading ? (
          <p aria-live="polite">Reading your chart…</p>
        ) : (
          <p>
            <label className="cursor-pointer font-semibold text-lime-400 underline underline-offset-4">
              {fromChart ? "Photograph a different chart" : "Have a trainer’s chart? Photograph it"}
              <input
                type="file"
                accept="image/jpeg,image/png"
                capture="environment"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) onChart(file);
                }}
              />
            </label>
            {fromChart ? (
              <>
                {" · "}
                <button type="button" onClick={onClearChart} className="underline underline-offset-4 hover:text-zinc-300">
                  Back to my automatic plan
                </button>
              </>
            ) : (
              " and the coach will run it."
            )}
          </p>
        )}
      </div>
    </div>
  );
}

/** The coach leading the workout: one exercise, one set, one target at a time. */
export function SessionCard({
  title,
  step,
  plates,
  exerciseNo,
  exerciseCount,
  restLeft,
  handsFree,
  onHandsFree,
  onSkipRest,
  onSkipExercise,
  onEnd,
}: {
  title: string;
  step: SessionStep;
  plates: PlateLoad | null;
  exerciseNo: number;
  exerciseCount: number;
  restLeft: number;
  handsFree: boolean;
  onHandsFree: (on: boolean) => void;
  onSkipRest: () => void;
  onSkipExercise: () => void;
  onEnd: () => void;
}) {
  return (
    <section className="rounded-2xl border border-lime-400/40 bg-lime-400/5 p-4" aria-live="polite">
      <p className="text-xs font-semibold uppercase tracking-wide text-lime-400">
        Guided session · <span className="capitalize">{title}</span> · exercise {exerciseNo} of {exerciseCount}
      </p>
      <p className="font-display mt-1 text-3xl font-bold leading-tight">{step.exercise}</p>
      <div className="mt-2 flex items-end justify-between gap-3">
        <div>
          <p className="text-sm text-zinc-400">
            Set {step.setNo} of {step.totalSets}
          </p>
          <p className="font-display text-2xl font-bold text-lime-400">{target(step.weightKg, step.reps)}</p>
        </div>
        <div className="flex gap-1.5" aria-hidden="true">
          {Array.from({ length: step.totalSets }, (_, i) => (
            <span key={i} className={`h-2.5 w-6 rounded-full ${i < step.setNo - 1 ? "bg-lime-400" : i === step.setNo - 1 ? "bg-zinc-100" : "bg-zinc-700"}`} />
          ))}
        </div>
      </div>

      {plates && plates.exact && plates.perSide.length > 0 && <Barbell perSide={plates.perSide} />}

      {restLeft > 0 ? (
        <div className="mt-3 flex items-center justify-between rounded-xl bg-zinc-900 px-3 py-2">
          <span className="text-sm text-zinc-300">
            Rest <span className="font-mono text-xl text-zinc-50">{clock(restLeft)}</span>
          </span>
          <button type="button" onClick={onSkipRest} className="text-sm font-semibold text-lime-400 underline underline-offset-4">
            Skip rest
          </button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-zinc-300">
          {handsFree ? "Do the set, then just say “done” or the reps you got." : "Do the set, then tap the mic and say “done” or the reps you got."}
        </p>
      )}

      <button
        type="button"
        role="switch"
        aria-checked={handsFree}
        onClick={() => onHandsFree(!handsFree)}
        className="mt-3 flex w-full items-center justify-between gap-3 rounded-xl bg-zinc-900 px-3 py-2 text-left"
      >
        <span>
          <span className="block text-sm font-semibold text-zinc-100">Hands-free</span>
          <span className="block text-xs text-zinc-400">
            {handsFree ? "The mic is open. Say “done” after each set; no tapping." : "Keep the mic open so you never touch the phone."}
          </span>
        </span>
        <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${handsFree ? "bg-lime-400" : "bg-zinc-700"}`} aria-hidden="true">
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-zinc-950 transition-all ${handsFree ? "left-[22px]" : "left-0.5"}`} />
        </span>
      </button>

      <div className="mt-3 flex gap-4 text-xs text-zinc-500">
        <button type="button" onClick={onSkipExercise} className="underline underline-offset-4 hover:text-zinc-300">
          Skip this exercise
        </button>
        <button type="button" onClick={onEnd} className="underline underline-offset-4 hover:text-zinc-300">
          End session
        </button>
      </div>
    </section>
  );
}

// Plate colours follow the usual competition set, so the picture matches the rack.
const PLATE_STYLE: Record<number, string> = {
  25: "h-14 w-4 bg-red-500",
  20: "h-14 w-4 bg-blue-500",
  15: "h-12 w-3.5 bg-yellow-400",
  10: "h-10 w-3 bg-green-500",
  5: "h-8 w-2.5 bg-zinc-100",
  2.5: "h-7 w-2 bg-zinc-400",
  1.25: "h-6 w-1.5 bg-zinc-500",
};

/** One end of the bar, drawn with the plates to load. */
function Barbell({ perSide }: { perSide: number[] }) {
  return (
    <div className="mt-3 rounded-xl bg-zinc-900 px-3 py-2">
      <p className="text-xs uppercase tracking-wide text-zinc-500">On each side of the 20 kg bar</p>
      <div className="mt-1 flex items-center gap-3">
        <div className="flex items-center" aria-hidden="true">
          <span className="h-2 w-10 rounded-l bg-zinc-500" />
          <span className="h-5 w-2 bg-zinc-400" />
          {perSide.map((p, i) => (
            <span key={i} className={`ml-0.5 rounded-sm ${PLATE_STYLE[p] ?? "h-6 w-2 bg-zinc-400"}`} />
          ))}
          <span className="h-2 w-4 rounded-r bg-zinc-500" />
        </div>
        <p className="font-mono text-sm text-zinc-200">{perSide.join(" + ")} kg</p>
      </div>
    </div>
  );
}

export function SummaryCard({ recap, day, onClose }: { recap: Recap; day: string; onClose: () => void }) {
  return (
    <section className="rounded-2xl border border-lime-400/40 bg-lime-400/5 p-4">
      <div className="flex items-start justify-between">
        <p className="font-display text-2xl font-bold">Workout done</p>
        <button type="button" onClick={onClose} aria-label="Close the summary" className="text-zinc-500 hover:text-zinc-200">
          ×
        </button>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
        {[
          [String(recap.sets), "sets"],
          [recap.volumeKg.toLocaleString("en-IN"), "kg lifted"],
          [`${recap.weekCount}/${recap.goal}`, "this week"],
        ].map(([value, label]) => (
          <div key={label} className="rounded-xl bg-zinc-900 px-2 py-3">
            <dt className="sr-only">{label}</dt>
            <dd className="font-display text-xl font-bold text-lime-400">{value}</dd>
            <dd className="text-xs text-zinc-500">{label}</dd>
          </div>
        ))}
      </dl>
      {recap.records.length > 0 && (
        <p className="mt-3 rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-zinc-950">
          New personal {recap.records.length === 1 ? "record" : "records"}: {recap.records.join(", ")}
        </p>
      )}
      <ShareCard
        label="Share this workout"
        className="mt-3 w-full rounded-xl border border-lime-400/50 px-4 py-2.5 text-sm font-semibold text-lime-300 transition hover:bg-lime-400/10"
        data={{
          kind: "workout",
          sets: recap.sets,
          volumeKg: recap.volumeKg,
          week: `${recap.weekCount}/${recap.goal}`,
          records: recap.records,
          quote: line(recap.weekCount >= recap.goal ? "goal" : "done", recap.sets),
          day,
        }}
      />
    </section>
  );
}
