// The coach's rules, in plain code. The language model only turns speech into sets
// and answers open questions; every number the coach says comes from here.

import { beats, byDay, dayKey, type Entry } from "./gym";

export type SetRef = { w: number | null; r: number | null };

export type PlanItem = { exercise: string; sets: number; reps: number; weightKg: number | null };
export type Plan = { title: string; starter: boolean; items: PlanItem[] };

export type SessionStep = {
  exercise: string;
  weightKg: number | null;
  reps: number;
  setNo: number;
  totalSets: number;
  next: null | { exercise: string; weightKg: number | null; reps: number; setNo: number; totalSets: number };
};

/** What the client sends with every turn so the server can coach from real history. */
export type CoachContext = {
  today: { ex: string; w: number | null; r: number | null }[];
  records: Record<string, SetRef>; // best set before today, per exercise
  last: Record<string, { day: string; sets: SetRef[] }>; // most recent earlier session, per exercise
  plan?: Plan;
  session?: SessionStep;
  busy?: string[]; // exercises the lifter said are taken or unavailable today
};

export type Feel = "easy" | "hard";

const HEAVY = new Set(
  ["Squat", "Front Squat", "Deadlift", "Romanian Deadlift", "Bench Press", "Incline Bench Press", "Overhead Press", "Leg Press", "Hip Thrust", "Barbell Row"].map(
    (s) => s.toLowerCase(),
  ),
);
const BIG_STEP = new Set(["Squat", "Front Squat", "Deadlift", "Romanian Deadlift", "Leg Press", "Hip Thrust"].map((s) => s.toLowerCase()));
const BARBELL = new Set(
  ["Bench Press", "Incline Bench Press", "Squat", "Front Squat", "Deadlift", "Romanian Deadlift", "Overhead Press", "Barbell Row", "Hip Thrust"].map((s) => s.toLowerCase()),
);
const PER_HAND = new Set(["Dumbbell Press", "Chest Fly", "Lunge", "Dumbbell Row", "Lateral Raise", "Front Raise", "Hammer Curl"].map((s) => s.toLowerCase()));
const CORE = new Set(["Plank", "Crunch", "Leg Raise", "Russian Twist", "Push-up", "Pull-up", "Chin-up", "Dips"].map((s) => s.toLowerCase()));

/** Rep range to work in: heavy compound lifts 5 to 8, everything else 8 to 12. */
export function repRange(exercise: string): [number, number] {
  return HEAVY.has(exercise.toLowerCase()) ? [5, 8] : [8, 12];
}

export function weightStep(exercise: string): number {
  return BIG_STEP.has(exercise.toLowerCase()) ? 5 : 2.5;
}

export function restFor(exercise: string, weightKg: number | null): number {
  const k = exercise.toLowerCase();
  if (weightKg == null || CORE.has(k)) return 45;
  return HEAVY.has(k) ? 150 : 90;
}

/** Double progression: add reps up to the top of the range, then add weight and drop back. */
export function nextTarget(exercise: string, done: SetRef): { w: number | null; r: number } {
  const [lo, hi] = repRange(exercise);
  if (done.w == null) return { w: null, r: (done.r ?? lo) + 1 };
  if ((done.r ?? 0) >= hi) return { w: done.w + weightStep(exercise), r: lo };
  return { w: done.w, r: Math.max((done.r ?? lo) + 1, lo) };
}

function bestOf(sets: SetRef[]): SetRef | null {
  return sets.reduce<SetRef | null>((top, s) => (!top || beats({ weightKg: s.w, reps: s.r }, { weightKg: top.w, reps: top.r }) ? s : top), null);
}

function find<T>(map: Record<string, T> | undefined, exercise: string): T | undefined {
  if (!map) return undefined;
  const k = exercise.toLowerCase();
  for (const [name, v] of Object.entries(map)) if (name.toLowerCase() === k) return v;
  return undefined;
}

// ---- Words. Short plain English; Mayura puts it into the lifter's language. ----

const kilos = (w: number | null) => (w == null ? "bodyweight" : `${w} kilos`);
/** Dumbbell moves are logged per dumbbell, so say so. */
const load = (exercise: string, w: number | null) => (w != null && PER_HAND.has(exercise.toLowerCase()) ? `${w} kilos in each hand` : kilos(w));
// Plain seconds survive translation; "two and a half minutes" came back wrong in Hindi.
const restWords = (s: number) => `${s} seconds`;

export type LoggedSet = { exercise: string; weightKg: number | null; reps: number | null; sets: number };

export type Adjust = { exercise: string; weightKg: number | null; reps: number };

export function composeLogReply(
  logged: LoggedSet[],
  ctx: CoachContext,
  feel?: Feel,
): { text: string; restSeconds: number; nextReps?: number; isRecord: boolean; adjust?: Adjust } {
  const e = logged[logged.length - 1];
  const done: SetRef = { w: e.weightKg, r: e.reps };
  const count = logged.reduce((n, l) => n + l.sets, 0);
  const rest = restFor(e.exercise, e.weightKg);
  const parts: string[] = [];

  const record = find(ctx.records, e.exercise);
  // A record has to beat the best before today and anything already done today.
  const earlierToday = ctx.today.filter((t) => t.ex.toLowerCase() === e.exercise.toLowerCase());
  const isRecord =
    !!record &&
    e.weightKg != null &&
    beats({ weightKg: done.w, reps: done.r }, { weightKg: record.w, reps: record.r }) &&
    earlierToday.every((t) => beats({ weightKg: done.w, reps: done.r }, { weightKg: t.w, reps: t.r }));
  if (isRecord) parts.push(`New personal record on ${e.exercise}!`);

  const what = e.reps == null ? kilos(e.weightKg) : `${kilos(e.weightKg)} for ${e.reps} reps`;
  parts.push(count > 1 && logged.length === 1 ? `Logged ${count} sets of ${e.exercise}, ${what}.` : `Logged ${e.exercise}, ${what}.`);

  const step = ctx.session;
  if (step) {
    const got = e.reps ?? step.reps;
    if (got >= step.reps) parts.push("Target hit.");
    let nextReps: number | undefined;
    if (!step.next) {
      parts.push("That was the last set.");
    } else if (step.next.exercise.toLowerCase() === step.exercise.toLowerCase()) {
      // "That was easy" or "too heavy" changes the rest of this exercise.
      if (feel && !(feel === "easy" && got <= step.reps - 2)) {
        const t = feelTarget(e.exercise, e.weightKg, step.reps, feel);
        parts.push(`Take a ${restWords(rest)} break. Next is set number ${step.next.setNo}: ${load(e.exercise, t.weightKg)} for ${t.reps} reps.`);
        return { text: parts.join(" "), restSeconds: rest, nextReps: t.reps, isRecord, adjust: { exercise: step.exercise, ...t } };
      }
      if (got <= step.reps - 2) {
        nextReps = Math.max(got, 1);
        parts.push(`Take a ${restWords(rest)} break. Next is set number ${step.next.setNo}. Aim for ${nextReps} reps again.`);
      } else {
        parts.push(`Take a ${restWords(rest)} break. Next is set number ${step.next.setNo}, with the same target.`);
      }
    } else {
      parts.push(
        `${step.exercise} is done. Take a ${restWords(rest)} break. Next is ${step.next.exercise}: ${kilos(step.next.weightKg)} for ${step.next.reps} reps, ${step.next.totalSets} sets.`,
      );
    }
    return { text: parts.join(" "), restSeconds: rest, nextReps, isRecord };
  }

  if (!isRecord) {
    const last = find(ctx.last, e.exercise);
    const lastBest = last ? bestOf(last.sets) : null;
    if (lastBest) {
      if (beats({ weightKg: done.w, reps: done.r }, { weightKg: lastBest.w, reps: lastBest.r })) {
        parts.push(`That beats last session's ${kilos(lastBest.w)} for ${lastBest.r ?? 0}.`);
      } else if (done.w === lastBest.w && done.r === lastBest.r) {
        parts.push("Same as your best last session.");
      }
    }
  }

  if (feel && e.reps != null) {
    const [lo, hi] = repRange(e.exercise);
    const t = feelTarget(e.exercise, e.weightKg, Math.min(Math.max(e.reps, lo), hi), feel);
    parts.push(composeFeel(feel, e.exercise, t));
    return { text: parts.join(" "), restSeconds: rest, isRecord };
  }

  if (e.reps != null) {
    const [lo, hi] = repRange(e.exercise);
    if (e.weightKg == null) parts.push("Next set, try for one more rep.");
    else if (e.reps >= hi) parts.push(`You are ready for more. Next set, go up to ${e.weightKg + weightStep(e.exercise)} kilos and aim for ${lo}.`);
    else if (e.reps >= lo) parts.push("Next set, match it or get one more rep.");
    else parts.push("That is heavy for today. Stay at this weight next set.");
  }
  return { text: parts.join(" "), restSeconds: rest, isRecord };
}

export function composePlan(plan: Plan): string {
  if (!plan.items.length) return "There is no plan yet. Tell me a set and I will build one from what you do.";
  const lines = plan.items.map((i) => `${i.exercise}, ${i.sets} sets of ${i.reps}${i.weightKg == null ? "" : ` at ${i.weightKg} kilos`}`);
  const intro = plan.starter ? "Here is a simple first workout. Start light." : `Today is ${plan.title}.`;
  return `${intro} ${lines.join(". ")}.`;
}

export function composeAnnounce(step: Omit<SessionStep, "next">, first: boolean): string {
  const target = `${load(step.exercise, step.weightKg)}, aim for ${step.reps} reps`;
  const head = first ? `Let's start. ${step.exercise}.` : `${step.exercise}.`;
  // On the first set of a barbell lift, say what to put on the bar.
  const p = step.setNo === 1 ? platesFor(step.exercise, step.weightKg) : null;
  const bar = p && p.perSide.length && p.exact ? ` Each side of the bar: ${plateWords(p.perSide)}.` : "";
  return `${head} Set ${step.setNo} of ${step.totalSets}. ${target}.${bar} Tap and tell me when you are done.`;
}

// "Rest is over" was translated as "the remainder is finished" in Tamil, so say "break".
export const GO_TEXT = "Your break is over. Start your next set now.";

export type Recap = { sets: number; volumeKg: number; records: string[]; weekCount: number; goal: number };

export function composeRecap(r: Recap): string {
  const parts = [`Workout done. ${r.sets} sets${r.volumeKg > 0 ? ` and ${r.volumeKg} kilos lifted in total` : ""}.`];
  if (r.records.length === 1) parts.push(`You set a new personal record on ${r.records[0]}.`);
  else if (r.records.length > 1) parts.push(`You set ${r.records.length} new personal records.`);
  if (r.weekCount >= r.goal) parts.push(`That is ${r.weekCount} sessions this week. Goal reached.`);
  else parts.push(`That is ${r.weekCount} of ${r.goal} sessions this week.`);
  return parts.join(" ");
}

// ---- "That was easy" / "too heavy": change the next set ----

const roundTo = (x: number, step: number) => Math.round(x / step) * step;

export function feelTarget(exercise: string, weightKg: number | null, reps: number, feel: Feel): { weightKg: number | null; reps: number } {
  if (weightKg == null) return { weightKg: null, reps: feel === "easy" ? reps + 2 : Math.max(reps - 2, 1) };
  const step = weightStep(exercise);
  if (feel === "easy") return { weightKg: weightKg + step, reps };
  // Too heavy: take off about a tenth, never less than one step.
  const drop = Math.max(step, roundTo(weightKg * 0.1, 2.5));
  return { weightKg: Math.max(weightKg - drop, 2.5), reps };
}

export function composeFeel(feel: Feel, exercise: string, t: { weightKg: number | null; reps: number }): string {
  if (t.weightKg == null) return `${feel === "easy" ? "Good." : "Okay."} Aim for ${t.reps} reps on the next set.`;
  return feel === "easy"
    ? `Good. Go up to ${load(exercise, t.weightKg)} for the next set and aim for ${t.reps} reps.`
    : `Okay. Drop to ${load(exercise, t.weightKg)} for the next set and aim for ${t.reps} reps. Clean reps matter more than the weight.`;
}

// ---- Plate loading: what to put on each side of a 20 kilo bar ----

const BAR_KG = 20;
const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];

export type PlateLoad = { perSide: number[]; loadedKg: number; exact: boolean };

export function plates(weightKg: number): PlateLoad | null {
  if (weightKg < BAR_KG) return null;
  let left = (weightKg - BAR_KG) / 2;
  const perSide: number[] = [];
  for (const p of PLATES) {
    while (left >= p - 1e-9) {
      perSide.push(p);
      left -= p;
    }
  }
  const loadedKg = BAR_KG + 2 * perSide.reduce((a, b) => a + b, 0);
  return { perSide, loadedKg, exact: Math.abs(loadedKg - weightKg) < 1e-6 };
}

export function isBarbell(exercise: string): boolean {
  return BARBELL.has(exercise.toLowerCase());
}

/** Plates for a barbell lift, or null when the lift is not done with a bar. */
export function platesFor(exercise: string, weightKg: number | null): PlateLoad | null {
  return weightKg != null && isBarbell(exercise) ? plates(weightKg) : null;
}

function plateWords(perSide: number[]): string {
  const counts = new Map<number, number>();
  for (const p of perSide) counts.set(p, (counts.get(p) ?? 0) + 1);
  const bits = [...counts.entries()].map(([p, n]) => (n > 1 ? `${n} plates of ${p} kilos` : `${p} kilos`));
  return bits.length > 1 ? `${bits.slice(0, -1).join(", ")} and ${bits.at(-1)}` : bits[0];
}

export function composePlates(weightKg: number | null): string {
  if (weightKg == null) return "Tell me the weight, and I will tell you which plates to put on the bar.";
  const p = plates(weightKg);
  if (!p) return `${weightKg} kilos is lighter than the ${BAR_KG} kilo bar. Use dumbbells or a lighter bar.`;
  if (!p.perSide.length) return `${weightKg} kilos is just the empty ${BAR_KG} kilo bar. No plates.`;
  if (!p.exact) return `You cannot load exactly ${weightKg} kilos. The closest is ${p.loadedKg} kilos: on each side of the bar, put ${plateWords(p.perSide)}.`;
  return `For ${weightKg} kilos on a ${BAR_KG} kilo bar, put this on each side: ${plateWords(p.perSide)}.`;
}

// ---- "The machine is taken": swap in an equivalent exercise ----

// Each family trains the same muscles. The number is the usual load relative to the
// first lift in the family (per dumbbell where that applies); null is bodyweight.
const FAMILIES: [string, number | null][][] = [
  [["Bench Press", 1], ["Dumbbell Press", 0.4], ["Incline Bench Press", 0.8], ["Chest Fly", 0.2], ["Push-up", null]],
  [["Squat", 1], ["Leg Press", 1.5], ["Front Squat", 0.8], ["Lunge", 0.25], ["Leg Extension", 0.5]],
  [["Deadlift", 1], ["Romanian Deadlift", 0.7], ["Hip Thrust", 0.9], ["Leg Curl", 0.35]],
  [["Overhead Press", 1], ["Shoulder Press", 0.8], ["Lateral Raise", 0.15], ["Front Raise", 0.15]],
  [["Lat Pulldown", 1], ["Seated Row", 1], ["Pull-up", null], ["Chin-up", null]],
  [["Barbell Row", 1], ["Seated Row", 0.9], ["Dumbbell Row", 0.45], ["T-Bar Row", 0.8]],
  [["Bicep Curl", 1], ["Hammer Curl", 1], ["Preacher Curl", 0.9]],
  [["Tricep Pushdown", 1], ["Skull Crusher", 0.8], ["Tricep Extension", 0.6], ["Dips", null]],
  [["Plank", null], ["Crunch", null], ["Leg Raise", null], ["Russian Twist", null]],
  [["Treadmill", null], ["Cycling", null], ["Rowing Machine", null]],
];

export type Swap = { from: string; to: PlanItem; fromHistory: boolean };

/** The exercise the lifter most likely means when they say "it's taken" without naming one. */
export function currentExercise(ctx: CoachContext): string | null {
  if (ctx.session) return ctx.session.exercise;
  const done = new Set(ctx.today.map((t) => t.ex.toLowerCase()));
  const upcoming = ctx.plan?.items.find((i) => !done.has(i.exercise.toLowerCase()));
  return upcoming?.exercise ?? ctx.today.at(-1)?.ex ?? null;
}

export function pickSwap(from: string, ctx: CoachContext): Swap | null {
  const k = from.toLowerCase();
  const family = FAMILIES.find((f) => f.some(([name]) => name.toLowerCase() === k));
  if (!family) return null;
  const avoid = new Set([k, ...(ctx.busy ?? []), ...(ctx.plan?.items.map((i) => i.exercise) ?? []), ...ctx.today.map((t) => t.ex)].map((s) => s.toLowerCase()));
  const pick = family.find(([name]) => !avoid.has(name.toLowerCase()));
  if (!pick) return null;
  const [to, factor] = pick;
  const fromFactor = family.find(([name]) => name.toLowerCase() === k)![1];

  const planned = ctx.plan?.items.find((i) => i.exercise.toLowerCase() === k);
  const inSession = ctx.session && ctx.session.exercise.toLowerCase() === k ? ctx.session : null;
  const sets = inSession ? inSession.totalSets - inSession.setNo + 1 : (planned?.sets ?? 3);
  const fromWeight = inSession?.weightKg ?? planned?.weightKg ?? ctx.today.findLast((t) => t.ex.toLowerCase() === k)?.w ?? find(ctx.records, from)?.w ?? null;
  const [lo, hi] = repRange(to);

  // Best guide is what they did on that exercise last time.
  const before = find(ctx.last, to);
  const best = before ? bestOf(before.sets) : null;
  if (best) {
    const t = nextTarget(to, best);
    return { from, to: { exercise: to, sets, reps: Math.min(Math.max(t.r, 1), 30), weightKg: t.w }, fromHistory: true };
  }
  const reps = Math.min(Math.max(inSession?.reps ?? planned?.reps ?? lo, lo), hi);
  const weightKg = factor == null || fromFactor == null || fromWeight == null ? null : Math.max(Math.floor((fromWeight * factor) / fromFactor / 2.5) * 2.5, 2.5);
  return { from, to: { exercise: to, sets, reps: factor == null ? Math.max(reps, 8) : reps, weightKg }, fromHistory: false };
}

export function composeSwap(from: string, swap: Swap | null): string {
  if (!swap) return `I do not have another exercise to replace ${from}. Skip it, or do any exercise you like and tell me the set.`;
  const { to } = swap;
  const what = to.weightKg == null && isWeighted(to.exercise) ? `${to.reps} reps` : `${load(to.exercise, to.weightKg)} for ${to.reps} reps`;
  const basis = swap.fromHistory ? " That is based on your last session." : to.weightKg != null ? " That weight is my estimate. Tell me if it is easy or too heavy." : isWeighted(to.exercise) ? " Start light and tell me the weight you use." : "";
  return `No problem. Do ${to.exercise} in place of ${from}: ${what}, ${to.sets} sets.${basis}`;
}

function isWeighted(exercise: string): boolean {
  const k = exercise.toLowerCase();
  return !FAMILIES.some((f) => f.some(([name, factor]) => name.toLowerCase() === k && factor == null));
}

// ---- Today's plan, from what the lifter has actually been doing ----

const STARTER: PlanItem[] = [
  { exercise: "Squat", sets: 3, reps: 8, weightKg: 20 },
  { exercise: "Bench Press", sets: 3, reps: 8, weightKg: 20 },
  { exercise: "Lat Pulldown", sets: 3, reps: 10, weightKg: 20 },
];

/** Next workout in the lifter's own rotation, with each target moved on by the progression rule. */
export function buildPlan(entries: Entry[], today: string): Plan {
  const sessions = byDay(entries).filter((d) => d.day !== today); // newest first
  if (!sessions.length) return { title: "your first workout", starter: true, items: STARTER };

  // Walk back through distinct routines; the one done longest ago is due next.
  const seen = new Map<string, (typeof sessions)[number]>();
  for (const s of sessions) {
    const signature = s.exercises.map(([name]) => name.toLowerCase()).sort().join("|");
    if (seen.has(signature)) break;
    seen.set(signature, s);
    if (seen.size >= 6) break;
  }
  const due = [...seen.values()].at(-1)!;

  const items = due.exercises.map(([exercise, sets]) => {
    const best = bestOf(sets.map((s) => ({ w: s.weightKg, r: s.reps })))!;
    const target = nextTarget(exercise, best);
    return { exercise, sets: Math.min(Math.max(sets.length, 2), 5), reps: target.r, weightKg: target.w };
  });
  return { title: `${due.exercises[0][0]} day`, starter: false, items };
}

// ---- The habit: sessions per week against a goal ----

export type Habit = {
  goal: number;
  thisWeek: number;
  weekStreak: number; // weeks in a row that met the goal, counting this week once it is met
  weeks: { day: string; trained: boolean; isToday: boolean; future: boolean }[][]; // 4 weeks, Monday first, oldest first
};

function mondayOf(d: Date): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  out.setDate(out.getDate() - ((out.getDay() + 6) % 7));
  return out;
}

export function habit(entries: Entry[], today: string, goal: number): Habit {
  const trained = new Set(entries.map((e) => dayKey(e.at)));
  const [y, m, d] = today.split("-").map(Number);
  const thisMonday = mondayOf(new Date(y, m - 1, d));
  const countWeek = (monday: Date) => {
    let n = 0;
    for (let i = 0; i < 7; i++) if (trained.has(dayKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i).getTime()))) n++;
    return n;
  };

  const thisWeek = countWeek(thisMonday);
  let weekStreak = thisWeek >= goal ? 1 : 0;
  for (let back = 1; back <= 52; back++) {
    const monday = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7 * back);
    if (countWeek(monday) >= goal) weekStreak++;
    else break;
  }

  const weeks = [3, 2, 1, 0].map((back) =>
    Array.from({ length: 7 }, (_, i) => {
      const date = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7 * back + i);
      const key = dayKey(date.getTime());
      return { day: key, trained: trained.has(key), isToday: key === today, future: key > today };
    }),
  );
  return { goal, thisWeek, weekStreak, weeks };
}
