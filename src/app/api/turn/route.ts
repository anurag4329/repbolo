import { EXERCISES, LANGUAGE_NAMES, type TurnResult } from "@/lib/gym";
import { SarvamError, chatJson, chatText, speak, transcribe, translate } from "@/lib/sarvam";

export const maxDuration = 60;

// Credit guards. In-memory, so they reset when the server instance recycles.
const HOURLY_PER_IP = 40;
const DAILY_CAP = Number(process.env.SARVAM_DAILY_CAP ?? 600);
const hits = new Map<string, number[]>();
let day = "";
let dayCount = 0;

function allow(ip: string): string | null {
  if (process.env.SARVAM_DISABLED === "1") return "Live voice is paused right now. Your saved log still works.";
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; dayCount = 0; }
  if (dayCount >= DAILY_CAP) return "RepBolo has used today's voice budget. Try again tomorrow.";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= HOURLY_PER_IP) return "That is a lot of sets for one hour. Take a breather and try again later.";
  recent.push(now);
  hits.set(ip, recent);
  dayCount++;
  return null;
}

type Parsed = {
  intent: "log" | "question" | "other";
  entries: { exercise: string; weight_kg: number | null; reps: number | null; sets: number }[];
  coach_text: string;
  rest_seconds: number;
};

const SCHEMA = {
  name: "gym_turn",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["intent", "entries", "coach_text", "rest_seconds"],
    properties: {
      intent: { type: "string", enum: ["log", "question", "other"] },
      entries: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["exercise", "weight_kg", "reps", "sets"],
          properties: {
            exercise: { type: "string" },
            weight_kg: { type: ["number", "null"] },
            reps: { type: ["integer", "null"] },
            sets: { type: "integer" },
          },
        },
      },
      coach_text: { type: "string" },
      rest_seconds: { type: "integer" },
    },
  },
};

function systemPrompt(): string {
  return `You are RepBolo, a gym partner who listens to what a lifter says between sets, logs it, and coaches the next set.

The lifter speaks casually, often mixing an Indian language with English, and speech recognition may be imperfect.

LOGGING
- Extract every set they report. Use intent "log" when they report at least one set.
- "exercise" must be a canonical English name. Prefer one from this list: ${EXERCISES.join(", ")}.
- If they give no exercise name, assume the exercise of their most recent set today.
- Understand numbers in any language or script (for example "साठ" or "saath" is 60, "dedh sau" is 150, "ढाई" is 2.5).
- "weight_kg" is in kilograms. Convert pounds (1 lb = 0.4536 kg, round to 0.5). Use null for bodyweight moves.
- "sets" is how many identical sets they reported in this sentence (default 1). "3 sets of 10" means sets 3, reps 10.
- Speech recognition often mishears Hindi number words as English words. Before a unit such as "reps" or "kilo", read "no", "now" or "know" as नौ (9), "do" or "though" as दो (2), "teen" as 3, "char" or "chaar" as 4, "saat" as 7, "aath" or "art" as 8, "das" or "thus" as 10. So "same weight, no reps" means 9 reps.
- "same weight" or "same" means the weight of their most recent set today.
- Never invent a set they did not say. Every logged set needs a rep count (or a duration for holds and cardio, in which case reps is null). If they gave a weight but you cannot tell the reps, log nothing, use intent "other", and ask how many reps in coach_text.
- intent "question" is for a training, exercise or nutrition question; "other" is for anything else. Both have empty entries.

COACHING ("coach_text")
- Always write coach_text in plain, simple English, whatever language the lifter spoke in. It is translated and spoken aloud afterwards, so write the way a friendly gym buddy talks. Never leave it empty.
- At most two short sentences, under 30 words. No lists, no emoji, no markdown.
- When logging: confirm what you logged in a few words, then give exactly one next step.
- Never say anything about personal records, PRs or personal bests. The app works that out itself and adds it.
- Only compare with a previous session if the history contains that exercise. If it does and they matched or beat it, say so. If there is no history for it, do not mention "last time".
- Next step is one of: add 2.5 kg next set (when they did 10 or more reps), or one more rep at the same weight (otherwise). Never both.
- For a question: answer it directly and practically in coach_text, using their history when it helps. Up to three short sentences.
- For anything else, or if a set was unclear, ask them to repeat with the exercise, weight and reps.
- Never give medical advice. If they mention pain or injury, tell them to stop that exercise and see a professional.

REST ("rest_seconds")
- 150 for heavy compound lifts (squat, deadlift, bench, overhead press), 90 for other weighted moves, 45 for core and bodyweight, 0 when nothing was logged.`;
}

function bad(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const blocked = allow(ip);
  if (blocked) return bad(blocked, 429);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return bad("Expected form data.", 400);
  }
  const lang = String(form.get("lang") ?? "hi-IN");
  if (!LANGUAGE_NAMES[lang]) return bad("Unsupported language.", 400);
  const audio = form.get("audio");
  const typed = String(form.get("text") ?? "").trim().slice(0, 300);
  const context = String(form.get("context") ?? "{}").slice(0, 6000);

  try {
    let transcript = typed;
    if (audio instanceof Blob && audio.size > 0) {
      if (audio.size > 3_000_000) return bad("That recording is too long. Keep it under 30 seconds.", 413);
      const ext = audio.type.includes("mp4") ? "mp4" : audio.type.includes("ogg") ? "ogg" : "webm";
      const heard = await transcribe(audio, `set.${ext}`, { languageCode: lang, keyterms: EXERCISES });
      transcript = heard.transcript;
    }
    if (!transcript) return bad("I did not catch anything. Try again a little louder.", 422);

    const parsed = await chatJson<Parsed>(
      [
        { role: "system", content: systemPrompt() },
        { role: "user", content: `History (JSON): ${context}\n\nThe lifter just said: "${transcript}"` },
      ],
      SCHEMA,
    );

    const entries = (parsed.entries ?? [])
      .filter((e) => e.exercise && (e.reps == null || (e.reps > 0 && e.reps <= 200)))
      .filter((e) => e.weight_kg == null || (e.weight_kg > 0 && e.weight_kg <= 700))
      // A weight with no rep count is half a set: ask, don't log.
      .filter((e) => !(e.weight_kg != null && e.reps == null))
      .slice(0, 10)
      .map((e) => ({
        exercise: e.exercise.trim(),
        weightKg: e.weight_kg,
        reps: e.reps,
        sets: Math.min(Math.max(e.sets || 1, 1), 10),
      }));

    // The model writes the coach line in English; Mayura puts it into the lifter's language.
    let coachText = (parsed.coach_text ?? "").trim();
    const missingReps = (parsed.entries ?? []).find((e) => e.exercise && e.weight_kg != null && e.reps == null);
    if (missingReps && entries.length === 0) {
      coachText = `How many reps did you do on ${missingReps.exercise} at ${missingReps.weight_kg} kilos?`;
    }
    if (!coachText && entries.length) {
      const e = entries[0];
      coachText = `Logged ${e.exercise}${e.weightKg == null ? "" : ` ${e.weightKg} kilos`}${e.reps == null ? "" : ` for ${e.reps} reps`}. Keep going.`;
    }
    // Records are decided here, not by the model, which both missed real ones and invented false ones.
    if (entries.length) {
      try {
        const listed: string[] = JSON.parse(context).records ?? [];
        const best = new Map<string, { w: number; r: number }>();
        for (const line of listed) {
          const m = /^(.+): ([\d.]+) kg(?: × (\d+))?$/.exec(String(line));
          if (m) best.set(m[1].toLowerCase(), { w: Number(m[2]), r: Number(m[3] ?? 0) });
        }
        const broke = entries.find((e) => {
          const b = best.get(e.exercise.toLowerCase());
          return b && e.weightKg != null && (e.weightKg > b.w || (e.weightKg === b.w && (e.reps ?? 0) > b.r));
        });
        if (broke) coachText = `That is a new personal record on ${broke.exercise}! ${coachText}`;
      } catch {
        // Context was not valid JSON; skip the record check.
      }
    }
    if (!coachText) {
      // The schema-constrained call sometimes leaves the line empty for questions; ask again plainly.
      coachText = await chatText([
        {
          role: "system",
          content:
            "You are RepBolo, a friendly gym coach. Answer in plain, simple English in at most three short sentences, under 45 words. No lists, no markdown. If the message is not about training, exercise or nutrition, ask them to tell you a set with the exercise, weight and reps. Never give medical advice.",
        },
        { role: "user", content: `My recent training (JSON): ${context}\n\n${transcript}` },
      ]).catch(() => "");
    }
    if (!coachText) coachText = "Sorry, I missed that. Tell me the exercise, the weight and the reps.";
    if (lang !== "en-IN") {
      try {
        coachText = await translate(coachText, lang);
      } catch (e) {
        console.error("[turn] translate", e instanceof Error ? e.message : e);
      }
    }

    const result: TurnResult = {
      transcript,
      intent: entries.length ? "log" : parsed.intent === "log" ? "other" : parsed.intent,
      entries,
      coachText,
      restSeconds: entries.length ? Math.min(Math.max(parsed.rest_seconds || 90, 0), 300) : 0,
      audio: null,
    };

    // The log matters more than the voice: if speech fails, still return the entry.
    if (result.coachText) {
      try {
        result.audio = await speak(result.coachText, lang, process.env.SARVAM_TTS_SPEAKER || undefined);
      } catch (e) {
        result.audioError = e instanceof Error ? e.message : "speech failed";
        console.error("[turn] tts", result.audioError);
      }
    }
    return Response.json(result);
  } catch (e) {
    if (e instanceof SarvamError) {
      console.error("[turn]", e.message);
      const status = e.status === 429 ? 429 : e.status === 402 ? 402 : 502;
      const message =
        e.status === 402 ? "RepBolo is out of voice credits right now."
        : e.status === 429 ? "Sarvam is busy. Try again in a few seconds."
        : e.status === 500 && e.message.includes("SARVAM_API_KEY") ? "Server is missing its Sarvam API key."
        : "Something went wrong talking to Sarvam. Try again.";
      return bad(message, status);
    }
    console.error("[turn] unexpected", e);
    return bad("Something went wrong. Try again.", 500);
  }
}
