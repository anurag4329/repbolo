import {
  composeFeel,
  composeMax,
  composeLogReply,
  composePlan,
  composePlates,
  composeSwap,
  composeTrim,
  trimPlan,
  currentExercise,
  feelTarget,
  pickSwap,
  repRange,
  type CoachContext,
  type Feel,
  type LoggedSet,
} from "@/lib/coach";
import { EXERCISES, LANGUAGE_NAMES, type TurnResult } from "@/lib/gym";
import { bad, refuse } from "@/lib/guard";
import { BACKUP_CHAT_MODEL, CHAT_MODEL, DECISION_MODEL, STT_MODEL, SarvamError, chatJson, chatText, decide, sayIn, transcribe, voiceClip } from "@/lib/sarvam";

export const maxDuration = 60;

// One spoken turn. Saaras hears it, Sarvam 105B works out what was meant, the
// coaching rules in lib/coach.ts decide what to say, Mayura and Bulbul say it.

type Parsed = {
  intent: "log" | "question" | "plan" | "undo" | "swap" | "feel" | "plates" | "trim" | "max" | "other";
  entries: { exercise: string; weight_kg: number | null; reps: number | null; sets: number }[];
  minutes: number | null;
  feel: "easy" | "hard" | "tough" | "none";
  about: string;
  about_weight_kg: number | null;
  answer: string;
};

const SCHEMA = {
  name: "gym_turn",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["intent", "entries", "feel", "about", "about_weight_kg", "minutes", "answer"],
    properties: {
      intent: { type: "string", enum: ["log", "question", "plan", "undo", "swap", "feel", "plates", "trim", "max", "other"] },
      minutes: { type: ["integer", "null"] },
      feel: { type: "string", enum: ["easy", "hard", "tough", "none"] },
      about: { type: "string" },
      about_weight_kg: { type: ["number", "null"] },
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
      answer: { type: "string" },
    },
  },
};

const SYSTEM = `You are the listening half of RepBolo, a gym coach app. A lifter speaks between sets, often mixing an Indian language with English, and speech recognition may be imperfect. Work out what they meant.

INTENT
- "log": they reported at least one set they did.
- "plan": they asked what to do today, what is next, or for their workout or plan ("aaj kya karna hai", "aaj ka workout kya hai", "what's my workout"). A question about what to do is never a "log".
- "undo": they asked to delete, remove or undo the last set, or said the last one was wrong.
- "swap": the equipment or machine is busy, taken, occupied, broken or missing, or they want a different exercise in its place ("bench khaali nahi hai", "machine pe koi hai", "squat rack is taken", "koi aur exercise batao", "iski jagah kya karun"). Put the canonical name of the unavailable exercise in "about", or "" if they did not name it.
- "feel": they only said how the last set felt, with no numbers ("easy tha", "bahut halka laga", "too heavy", "bahut bhaari tha", "nahi ho raha", "last rep mushkil tha").
- "plates": they asked which plates to put on the bar, or how to load a weight ("kaunsi plates lagaun", "60 kilo ke liye kya lagana hai", "how do I load 62.5"). Put the weight they named in "about_weight_kg", or null if they named none.
- "trim": they said how much time they have for the workout, or that they are short on time today ("sirf 30 minute hain", "aaj jaldi hai", "time kam hai", "I only have 20 minutes"). Put the number of minutes in "minutes", or null if they gave none.
- "max": they asked for their one-rep max, their maximum, or how much they could lift once ("mera bench max kitna hai", "what's my squat max", "one rep max batao", "main kitna utha sakta hoon"). Put the canonical name of the lift in "about", or "" if they did not name it. This is never a "log" and never a "question".
- "question": a training, exercise or nutrition question.
- "other": anything else.
Only "log" has entries. Only "question" and "other" have an answer; otherwise answer is "".

FEEL
- "feel" is "easy" when they say the set was easy, light, or they could do more ("easy", "halka", "aasan", "aur ho sakta tha"). It is "hard" when the weight itself was too much: too heavy, could not finish, want it lighter ("bahut bhaari", "too heavy", "nahi hua", "nahi ho raha", "weight kam karo"). It is "tough" when they finished the set but only the last rep or last few reps were a struggle ("last rep difficult tha", "aakhri rep mushkil se hua", "barely got the last one", "last do reps bahut mushkil the"). Otherwise "none".
- A set reported together with a feeling is intent "log" with "feel" set ("60 kilo 8 reps, easy tha").
- A feeling on its own is never a new set, even in a guided session: "easy tha", "halka laga", "too heavy" with no number and no word like "done" is intent "feel" with no entries. Only log when they say they finished or give a number.

LOGGING
- Extract every set they report. "exercise" must be a canonical English name. Prefer one from this list: ${EXERCISES.join(", ")}.
- If they give no exercise name, use the CURRENT EXERCISE given below. If that says "none yet", do not guess: return the entry with "exercise" set to "".
- "same weight" or "same" means the CURRENT WEIGHT given below.
- Understand numbers in any language or script (for example "साठ" or "saath" is 60, "dedh sau" is 150, "ढाई" is 2.5).
- Speech recognition often mishears Hindi number words as English words. Before a unit such as "reps" or "kilo", read "no", "now" or "know" as नौ (9), "do" or "though" as दो (2), "teen" as 3, "char" or "chaar" as 4, "saat" as 7, "aath" or "art" as 8, "das" or "thus" as 10. So "same weight, no reps" means 9 reps.
- "weight_kg" is in kilograms. Convert pounds (1 lb = 0.4536 kg, round to 0.5). Use null for bodyweight moves.
- "sets" is how many identical sets they reported in this sentence (default 1). "3 sets of 10" means sets 3, reps 10.
- "Sets today" and "Last sessions" below are already saved. Never return them as entries; only return sets named in what the lifter just said.
- Never invent a set they did not say. If they gave a weight but you cannot tell the reps, still return the entry with reps null.
- GUIDED SESSION: when a TARGET is given below, the lifter is being led through a workout. If they just say they finished ("done", "ho gaya", "kar liya", "finished", "हो गया") with no numbers, log one set of the CURRENT EXERCISE at the CURRENT WEIGHT with the TARGET reps. A bare number is the reps they got.

ANSWER (question or other only)
- Plain, simple English, the way a friendly gym buddy talks. It is translated and spoken aloud afterwards.
- At most three short sentences, under 45 words. No lists, no emoji, no markdown.
- Never mention personal records. Never give medical advice; if they mention pain or injury, tell them to stop that exercise and see a professional.
- For "other", ask them to tell you a set with the exercise, weight and reps.`;

// Sarvam Prism answers these as calibrated probabilities. Above the threshold the coach
// stops coaching and says the same safe thing every time.
const SAFETY_THRESHOLD = 0.6;
const SAFETY = {
  pain: {
    ask: "Is the speaker saying that they feel pain, got hurt, or have an injury right now?",
    yes: "They report pain, a pull, a strain or an injury (for example 'dard ho raha hai', 'my shoulder hurts', 'kamar mein khichav').",
    no: "They report a set, ask a question, say the weight was heavy or easy, or anything else.",
  },
  unwell: {
    ask: "Is the speaker saying that they feel dizzy, faint, light-headed, nauseous or unwell right now?",
    yes: "They feel dizzy, faint or sick (for example 'chakkar aa raha hai', 'I feel dizzy', 'ulti jaisa lag raha hai').",
    no: "Anything else, including being tired or a weight being heavy.",
  },
  sore: {
    ask: "Is the speaker only describing ordinary muscle soreness or stiffness left over from an earlier workout?",
    yes: "Normal day-after soreness or stiffness (for example 'legs are sore from yesterday', 'kal ke workout se body dukh rahi hai').",
    no: "Pain during an exercise now, an injury, or anything not about soreness.",
  },
};
const PAIN_TEXT = "Stop that exercise now. Do not push through pain. Rest it today, and see a doctor or a physiotherapist if it does not settle.";
const UNWELL_TEXT = "Stop and sit down. Drink some water and rest. If you still feel dizzy, end the workout for today and see a doctor.";

function readContext(raw: string): CoachContext {
  try {
    const c = JSON.parse(raw) as Partial<CoachContext>;
    return {
      today: Array.isArray(c.today) ? c.today.slice(-20) : [],
      records: c.records && typeof c.records === "object" ? c.records : {},
      last: c.last && typeof c.last === "object" ? c.last : {},
      plan: c.plan && Array.isArray(c.plan.items) ? c.plan : undefined,
      session: c.session && typeof c.session.exercise === "string" ? c.session : undefined,
      busy: Array.isArray(c.busy) ? c.busy.filter((b) => typeof b === "string").slice(-20) : [],
    };
  } catch {
    return { today: [], records: {}, last: {} };
  }
}

/** The few facts the model needs to resolve "same weight" or a bare "done". */
function stateFor(ctx: CoachContext): string {
  const lines: string[] = [];
  const recent = ctx.today.at(-1);
  if (ctx.session) {
    lines.push(`CURRENT EXERCISE: ${ctx.session.exercise}`);
    lines.push(`CURRENT WEIGHT: ${ctx.session.weightKg == null ? "bodyweight" : `${ctx.session.weightKg} kg`}`);
    lines.push(`TARGET: ${ctx.session.reps} reps`);
  } else if (recent) {
    lines.push(`CURRENT EXERCISE: ${recent.ex}`);
    lines.push(`CURRENT WEIGHT: ${recent.w == null ? "bodyweight" : `${recent.w} kg`}`);
  } else {
    lines.push("CURRENT EXERCISE: none yet");
  }
  if (ctx.today.length) lines.push(`Sets today: ${ctx.today.map((t) => `${t.ex} ${t.w ?? "bodyweight"}x${t.r ?? "?"}`).join("; ")}`);
  const lastSessions = Object.entries(ctx.last).slice(0, 12);
  if (lastSessions.length) {
    lines.push(`Last sessions: ${lastSessions.map(([ex, s]) => `${ex} (${s.day}): ${s.sets.map((x) => `${x.w ?? "bw"}x${x.r ?? "?"}`).join(", ")}`).join("; ")}`);
  }
  return lines.join("\n");
}

export async function POST(request: Request) {
  const blocked = refuse(request);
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
  // From the open hands-free mic: stay silent unless the lifter actually said something useful.
  const quiet = form.get("quiet") === "1";
  const silence: TurnResult = { transcript: "", intent: "other", entries: [], coachText: "", restSeconds: 0, audio: null };
  const ctx = readContext(String(form.get("context") ?? "{}").slice(0, 12_000));
  // Optional: a clip of the voice the coach should speak in.
  const voicePart = form.get("voice");
  const voice = voicePart instanceof Blob ? voiceClip(new Uint8Array(await voicePart.arrayBuffer())) : null;

  try {
    const steps: NonNullable<TurnResult["steps"]> = [];
    let transcript = typed;
    if (audio instanceof Blob && audio.size > 0) {
      if (audio.size > 3_000_000) return bad("That recording is too long. Keep it under 30 seconds.", 413);
      const ext = audio.type.includes("mp4") ? "mp4" : audio.type.includes("ogg") ? "ogg" : "webm";
      const t0 = Date.now();
      const heard = await transcribe(audio, `set.${ext}`, { languageCode: lang, keyterms: EXERCISES });
      transcript = heard.transcript;
      steps.push({ product: "Saaras", model: STT_MODEL, ms: Date.now() - t0 });
    }
    if (!transcript && quiet) return Response.json(silence);
    if (!transcript) return bad("I did not catch anything. Try again a little louder.", 422);

    // Two readings of the same sentence, at once: Sarvam 105B works out what was meant,
    // and Sarvam Prism gives a calibrated probability that the lifter is reporting pain.
    const t1 = Date.now();
    let chatModel = CHAT_MODEL;
    const [parsed, safety] = await Promise.all([
      chatJson<Parsed>(
        [
          { role: "system", content: SYSTEM },
          { role: "user", content: `${stateFor(ctx)}\n\nThe lifter just said: "${transcript}"` },
        ],
        SCHEMA,
        (model) => (chatModel = model),
      ).then((p) => {
        steps.push({ product: chatModel === BACKUP_CHAT_MODEL ? "Token Factory" : "Sarvam 105B", model: chatModel, ms: Date.now() - t1 });
        return p;
      }),
      decide(`A person in a gym, between sets, said: "${transcript}"`, SAFETY).then((s) => {
        if (s) steps.push({ product: "Prism", model: DECISION_MODEL, ms: Date.now() - t1 });
        return s;
      }),
    ]);
    // Day-after soreness is normal and must not stop the workout; pain now, or feeling faint, must.
    const unwell = (safety?.unwell ?? 0) >= SAFETY_THRESHOLD;
    const inPain = (safety?.pain ?? 0) >= SAFETY_THRESHOLD && (safety?.sore ?? 0) < SAFETY_THRESHOLD;

    // Only a "log" turn carries sets. The model sometimes attaches a stray half-set to a
    // request like "the bench is taken"; its intent is the more reliable signal.
    const reported = (parsed.intent === "log" ? (parsed.entries ?? []) : []).filter((e) => !(e.weight_kg == null && e.reps == null));
    // A set with numbers but no exercise, and nothing earlier today to attach it to.
    const unnamed = reported.some((e) => !e.exercise?.trim());
    const raw = reported
      .filter((e) => e.exercise && (e.reps == null || (e.reps > 0 && e.reps <= 200)))
      .filter((e) => e.weight_kg == null || (e.weight_kg > 0 && e.weight_kg <= 700))
      .slice(0, 10);
    // A weight with no rep count is half a set: ask, don't log.
    const missingReps = raw.find((e) => e.weight_kg != null && e.reps == null);
    const entries: LoggedSet[] = raw
      .filter((e) => !(e.weight_kg != null && e.reps == null))
      .map((e) => ({ exercise: e.exercise.trim(), weightKg: e.weight_kg, reps: e.reps, sets: Math.min(Math.max(e.sets || 1, 1), 10) }));

    let intent: TurnResult["intent"] = entries.length ? "log" : parsed.intent === "log" ? "other" : parsed.intent;
    let english = "";
    let restSeconds = 0;
    let nextReps: number | undefined;
    let swap: TurnResult["swap"];
    let adjust: TurnResult["adjust"];
    let trimmed: TurnResult["trimmed"];
    let pair: TurnResult["pair"];
    const feel: Feel | undefined = parsed.feel === "easy" || parsed.feel === "hard" || parsed.feel === "tough" ? parsed.feel : undefined;

    if (inPain || unwell) {
      // Safety overrides coaching: no next target, no heavier weight, no answer from the model.
      const warning = unwell ? UNWELL_TEXT : PAIN_TEXT;
      if (!entries.length) intent = "other";
      english = entries.length ? `I logged that set. ${warning}` : warning;
    } else if (entries.length) {
      // Everything the coach says about a logged set comes from the rules, not the model.
      const reply = composeLogReply(entries, ctx, feel);
      english = reply.text;
      restSeconds = reply.restSeconds;
      nextReps = reply.nextReps;
      adjust = reply.adjust;
      const done = entries[entries.length - 1];
      if (reply.next && !ctx.session) pair = { exercise: done.exercise, last: { weightKg: done.weightKg, reps: done.reps }, next: reply.next };
    } else if (feel && (intent === "feel" || missingReps)) {
      intent = "feel";
      // "That was easy" or "too heavy" after a set: change the next one.
      const lastSet = ctx.today.at(-1);
      if (!lastSet || lastSet.r == null) english = "Tell me the set first, then tell me how it felt.";
      else if (ctx.session && ctx.session.exercise.toLowerCase() !== lastSet.ex.toLowerCase()) {
        english = `${lastSet.ex} is finished for today. Tell me after your next set, and I will change the one after it.`;
      } else {
        const [lo, hi] = repRange(lastSet.ex);
        const reps = ctx.session ? ctx.session.reps : Math.min(Math.max(lastSet.r, lo), hi);
        const t = feelTarget(lastSet.ex, ctx.session ? ctx.session.weightKg : lastSet.w, reps, feel);
        english = composeFeel(feel, lastSet.ex, t);
        adjust = { exercise: lastSet.ex, ...t };
        if (!ctx.session) pair = { exercise: lastSet.ex, last: { weightKg: lastSet.w, reps: lastSet.r }, next: t };
      }
    } else if (unnamed && !missingReps) {
      intent = "other";
      english = "Which exercise was that? Tell me the exercise, the weight and the reps.";
    } else if (missingReps) {
      intent = "other";
      english = `How many reps did you do on ${missingReps.exercise} at ${missingReps.weight_kg} kilos?`;
    } else if (intent === "swap") {
      // "The bench is taken": the rules pick an equivalent lift and a sensible weight.
      const named = (parsed.about ?? "").trim();
      const from = EXERCISES.find((x) => x.toLowerCase() === named.toLowerCase()) ?? currentExercise(ctx);
      if (!from) english = "Tell me which exercise you cannot do, and I will give you another one.";
      else {
        const picked = pickSwap(from, ctx);
        english = composeSwap(from, picked);
        if (picked) swap = { from: picked.from, to: picked.to };
      }
    } else if (intent === "trim") {
      // "I only have 30 minutes": the rules keep the big lifts and cut the rest.
      if (!ctx.plan || !ctx.plan.items.length) english = "There is no plan to shorten yet. Tell me a set, or ask what to do today.";
      else {
        const minutes = Math.min(Math.max(Math.round(parsed.minutes ?? 30), 5), 180);
        const done: Record<string, number> = {};
        for (const t of ctx.today) done[t.ex.toLowerCase()] = (done[t.ex.toLowerCase()] ?? 0) + 1;
        const result = trimPlan(ctx.plan, minutes, done);
        english = composeTrim(minutes, result, ctx.plan);
        if (result.plan.items.length) trimmed = result.plan;
      }
    } else if (intent === "max") {
      // One-rep max: Epley's formula over sets already logged, never a number from the model.
      const named = (parsed.about ?? "").trim();
      english = composeMax(EXERCISES.find((x) => x.toLowerCase() === named.toLowerCase()) ?? currentExercise(ctx), ctx);
    } else if (intent === "plates") {
      const asked = parsed.about_weight_kg;
      const weight = asked != null && asked > 0 && asked <= 700 ? asked : (ctx.session?.weightKg ?? ctx.today.at(-1)?.w ?? null);
      english = composePlates(weight);
    } else if (intent === "plan") {
      english = ctx.plan ? composePlan(ctx.plan) : "Tell me a set first, and I will build your plan from what you do.";
    } else if (intent === "undo") {
      const lastSet = ctx.today.at(-1);
      if (lastSet) english = `Removed your last set: ${lastSet.ex}${lastSet.w == null ? "" : `, ${lastSet.w} kilos`}${lastSet.r == null ? "" : ` for ${lastSet.r} reps`}.`;
      else {
        intent = "other";
        english = "There is nothing logged today to remove.";
      }
    } else {
      english = (parsed.answer ?? "").trim();
      if (!english) {
        // The schema-constrained call sometimes leaves the answer empty; ask again plainly.
        english = await chatText([
          {
            role: "system",
            content:
              "You are RepBolo, a friendly gym coach. Answer in plain, simple English in at most three short sentences, under 45 words. No lists, no markdown. Never mention personal records. If the message is not about training, exercise or nutrition, ask them to tell you a set with the exercise, weight and reps. Never give medical advice.",
          },
          { role: "user", content: `${stateFor(ctx)}\n\n${transcript}` },
        ]).catch(() => "");
      }
      if (!english) english = "Sorry, I missed that. Tell me the exercise, the weight and the reps.";
    }

    // Hands-free heard something that is not a set, a request or a question: probably the room.
    if (quiet && intent === "other" && !inPain && !unwell && !missingReps && !unnamed) return Response.json({ ...silence, transcript });

    const spoken = await sayIn(english, lang, voice);
    const result: TurnResult = {
      transcript,
      intent,
      entries,
      coachText: spoken.text,
      restSeconds,
      nextReps,
      swap,
      adjust,
      trimmed,
      pair,
      steps: [...steps, ...spoken.steps],
      stop: inPain || unwell || undefined,
      audio: spoken.audio,
      audioError: spoken.audioError,
    };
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
