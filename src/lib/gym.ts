// Shared types and static data for the client and the server.

export type Entry = {
  id: string;
  at: number; // epoch ms
  exercise: string; // canonical English name
  weightKg: number | null; // null for bodyweight
  reps: number | null;
};

export type TurnResult = {
  transcript: string;
  intent: "log" | "question" | "plan" | "undo" | "swap" | "feel" | "plates" | "trim" | "max" | "other";
  entries: { exercise: string; weightKg: number | null; reps: number | null; sets: number }[];
  coachText: string;
  trimmed?: { title: string; starter: boolean; items: { exercise: string; sets: number; reps: number; weightKg: number | null; note?: "lighter" }[] }; // "I only have 30 minutes"
  restSeconds: number;
  nextReps?: number; // in a guided session: adjusted target for the next set
  swap?: { from: string; to: { exercise: string; sets: number; reps: number; weightKg: number | null } }; // "the bench is taken"
  adjust?: { exercise: string; weightKg: number | null; reps: number }; // "that was easy" / "too heavy"
  pair?: { exercise: string; last: { weightKg: number | null; reps: number | null }; next: { weightKg: number | null; reps: number } }; // free logging: the set just done and the one to do
  steps?: { product: string; model: string; ms: number }[]; // which Sarvam models handled this turn, and how long each took
  stop?: boolean; // the lifter reported pain or dizziness: no rest countdown, no next target
  audio: string | null; // base64 MP3
  audioError?: string;
};

export const LANGUAGES = [
  { code: "hi-IN", label: "हिन्दी / Hinglish" },
  { code: "en-IN", label: "English" },
  { code: "ta-IN", label: "தமிழ்" },
  { code: "te-IN", label: "తెలుగు" },
  { code: "bn-IN", label: "বাংলা" },
  { code: "mr-IN", label: "मराठी" },
  { code: "kn-IN", label: "ಕನ್ನಡ" },
  { code: "gu-IN", label: "ગુજરાતી" },
  { code: "pa-IN", label: "ਪੰਜਾਬੀ" },
  { code: "ml-IN", label: "മലയാളം" },
  { code: "od-IN", label: "ଓଡ଼ିଆ" },
] as const;

export const LANGUAGE_NAMES: Record<string, string> = {
  "hi-IN": "Hindi (casual, mixed with common English gym words)",
  "en-IN": "Indian English",
  "ta-IN": "Tamil",
  "te-IN": "Telugu",
  "bn-IN": "Bengali",
  "mr-IN": "Marathi",
  "kn-IN": "Kannada",
  "gu-IN": "Gujarati",
  "pa-IN": "Punjabi",
  "ml-IN": "Malayalam",
  "od-IN": "Odia",
};

// Canonical names. Also sent to Saaras as key terms (max 50) so it hears them right.
export const EXERCISES = [
  "Bench Press", "Incline Bench Press", "Dumbbell Press", "Chest Fly", "Push-up",
  "Squat", "Front Squat", "Leg Press", "Lunge", "Leg Extension", "Leg Curl", "Calf Raise",
  "Deadlift", "Romanian Deadlift", "Hip Thrust",
  "Overhead Press", "Shoulder Press", "Lateral Raise", "Front Raise", "Face Pull", "Shrug",
  "Pull-up", "Chin-up", "Lat Pulldown", "Barbell Row", "Dumbbell Row", "Seated Row", "T-Bar Row",
  "Bicep Curl", "Hammer Curl", "Preacher Curl",
  "Tricep Pushdown", "Skull Crusher", "Dips", "Tricep Extension",
  "Plank", "Crunch", "Leg Raise", "Russian Twist",
  "Treadmill", "Cycling", "Rowing Machine",
];

export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatSet(e: { weightKg: number | null; reps: number | null }): string {
  const w = e.weightKg == null ? "bodyweight" : `${e.weightKg} kg`;
  return e.reps == null ? w : `${w} × ${e.reps}`;
}

/** History the coach needs, as data: today's sets, best set ever and last session per exercise. */
export function buildContext(entries: Entry[], now = Date.now()) {
  const today = dayKey(now);
  const records: Record<string, { w: number | null; r: number | null }> = {};
  const last: Record<string, { day: string; sets: { w: number | null; r: number | null }[] }> = {};
  for (const e of [...entries].sort((a, b) => b.at - a.at)) {
    const day = dayKey(e.at);
    if (day === today) continue;
    const rec = records[e.exercise];
    if (!rec || beats(e, { weightKg: rec.w, reps: rec.r })) records[e.exercise] = { w: e.weightKg, r: e.reps };
    const cur = last[e.exercise];
    if (!cur) last[e.exercise] = { day, sets: [{ w: e.weightKg, r: e.reps }] };
    else if (cur.day === day) cur.sets.unshift({ w: e.weightKg, r: e.reps });
  }
  const keep = <T,>(map: Record<string, T>) => Object.fromEntries(Object.entries(map).slice(0, 30));
  return {
    today: entries
      .filter((e) => dayKey(e.at) === today)
      .slice(-20)
      .map((e) => ({ ex: e.exercise, w: e.weightKg, r: e.reps })),
    records: keep(records),
    last: keep(last),
  };
}

// ---- History and personal records ----

export type DaySummary = {
  day: string;
  exercises: [string, Entry[]][];
  sets: number;
  volumeKg: number; // sum of weight × reps for weighted sets
};

export function byDay(entries: Entry[]): DaySummary[] {
  const days = new Map<string, Entry[]>();
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    const k = dayKey(e.at);
    days.set(k, [...(days.get(k) ?? []), e]);
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, list]) => {
      const groups = new Map<string, Entry[]>();
      for (const e of list) groups.set(e.exercise, [...(groups.get(e.exercise) ?? []), e]);
      return {
        day,
        exercises: [...groups.entries()],
        sets: list.length,
        volumeKg: Math.round(list.reduce((sum, e) => sum + (e.weightKg ?? 0) * (e.reps ?? 0), 0)),
      };
    });
}

/** Heavier wins; at the same weight, more reps wins. Bodyweight moves compare reps only. */
export function beats(a: { weightKg: number | null; reps: number | null }, b: { weightKg: number | null; reps: number | null }): boolean {
  const aw = a.weightKg ?? 0;
  const bw = b.weightKg ?? 0;
  if (aw !== bw) return aw > bw;
  return (a.reps ?? 0) > (b.reps ?? 0);
}

/** Epley estimate of a one-rep max, in kg. Above 12 reps a set is too far from a single to say anything. */
export function estimatedMax(weightKg: number | null, reps: number | null): number | null {
  if (weightKg == null || reps == null || reps < 1 || reps > 12) return null;
  if (reps === 1) return weightKg;
  return Math.round(weightKg * (1 + reps / 30) * 2) / 2;
}

export type RecordRow = {
  exercise: string;
  best: Entry;
  estimatedMaxKg: number | null;
  sessions: { day: string; top: number }[]; // heaviest weight (or most reps) per session, oldest first
};

export function personalRecords(entries: Entry[]): RecordRow[] {
  const perExercise = new Map<string, Entry[]>();
  for (const e of entries) perExercise.set(e.exercise, [...(perExercise.get(e.exercise) ?? []), e]);
  return [...perExercise.entries()]
    .map(([exercise, list]) => {
      const best = list.reduce((top, e) => (beats(e, top) ? e : top));
      const perDay = new Map<string, number>();
      for (const e of [...list].sort((a, b) => a.at - b.at)) {
        const k = dayKey(e.at);
        const value = e.weightKg ?? e.reps ?? 0;
        perDay.set(k, Math.max(perDay.get(k) ?? 0, value));
      }
      const maxes = list.map((e) => estimatedMax(e.weightKg, e.reps)).filter((v): v is number => v != null);
      return {
        exercise,
        best,
        estimatedMaxKg: maxes.length ? Math.max(...maxes) : null,
        sessions: [...perDay.entries()].map(([day, top]) => ({ day, top })),
      };
    })
    .sort((a, b) => b.best.at - a.best.at);
}

export function formatDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}
