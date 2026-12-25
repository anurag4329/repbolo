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
  intent: "log" | "question" | "other";
  entries: { exercise: string; weightKg: number | null; reps: number | null; sets: number }[];
  coachText: string;
  restSeconds: number;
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

/** Compact history the coach needs: today's sets, and the last earlier session per exercise. */
export function buildContext(entries: Entry[], now = Date.now()) {
  const today = dayKey(now);
  const todays = entries.filter((e) => dayKey(e.at) === today);
  const lastSession: Record<string, { day: string; sets: string[] }> = {};
  for (const e of [...entries].sort((a, b) => b.at - a.at)) {
    const day = dayKey(e.at);
    if (day === today) continue;
    const cur = lastSession[e.exercise];
    if (!cur) lastSession[e.exercise] = { day, sets: [formatSet(e)] };
    else if (cur.day === day) cur.sets.unshift(formatSet(e));
  }
  // Best set ever per exercise before today, so the coach can call out a new record.
  const records: Record<string, Entry> = {};
  for (const e of entries) {
    if (dayKey(e.at) === today) continue;
    const cur = records[e.exercise];
    if (!cur || (e.weightKg ?? 0) > (cur.weightKg ?? 0) || ((e.weightKg ?? 0) === (cur.weightKg ?? 0) && (e.reps ?? 0) > (cur.reps ?? 0))) {
      records[e.exercise] = e;
    }
  }
  return {
    records: Object.entries(records)
      .slice(0, 20)
      .map(([exercise, e]) => `${exercise}: ${formatSet(e)}`),
    today: todays.slice(-20).map((e) => `${e.exercise}: ${formatSet(e)}`),
    lastSession: Object.entries(lastSession)
      .slice(0, 15)
      .map(([exercise, s]) => `${exercise} on ${s.day}: ${s.sets.join(", ")}`),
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

/** Epley estimate of a one-rep max, in kg. */
export function estimatedMax(weightKg: number | null, reps: number | null): number | null {
  if (weightKg == null || reps == null || reps < 1) return null;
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
