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
  return {
    today: todays.slice(-20).map((e) => `${e.exercise}: ${formatSet(e)}`),
    lastSession: Object.entries(lastSession)
      .slice(0, 15)
      .map(([exercise, s]) => `${exercise} on ${s.day}: ${s.sets.join(", ")}`),
  };
}
