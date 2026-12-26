import type { Plan } from "@/lib/coach";
import { EXERCISES } from "@/lib/gym";
import { bad, refuse } from "@/lib/guard";
import { SarvamError, chatJson, readDocument } from "@/lib/sarvam";

export const maxDuration = 60;

// A photo of a trainer's workout chart in, a plan the coach can run out.
// Document AI reads the page; Sarvam 105B turns the text into exercises, sets, reps and weights.

type Parsed = {
  is_workout: boolean;
  title: string;
  items: { exercise: string; sets: number; reps: number; weight_kg: number | null }[];
};

const SCHEMA = {
  name: "workout_chart",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["is_workout", "title", "items"],
    properties: {
      is_workout: { type: "boolean" },
      title: { type: "string" },
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["exercise", "sets", "reps", "weight_kg"],
          properties: {
            exercise: { type: "string" },
            sets: { type: "integer" },
            reps: { type: "integer" },
            weight_kg: { type: ["number", "null"] },
          },
        },
      },
    },
  },
};

const SYSTEM = `You read the text of a gym workout chart, as recognised from a photo, and turn it into a workout plan. The recognition may have small errors.

- "is_workout" is false if the text is not a workout or exercise plan. Then title is "" and items is empty.
- If the chart has several days, use only the first day. "title" is that day's name in a few words (for example "Pull day"), or "Trainer's plan".
- One item per exercise, in the order written, at most 8. "exercise" is a canonical English name; prefer one from this list: ${EXERCISES.join(", ")}.
- "sets" and "reps" are whole numbers. For a range like 8-12 use the lower number. For "max", "AMRAP" or a missing rep count use 8. If sets are missing use 3.
- "weight_kg" is in kilograms; convert pounds (1 lb = 0.4536 kg, round to 0.5). Use null when no weight is written or it is a bodyweight move.
- Skip warm-ups, cardio, stretching and notes. Never invent an exercise that is not in the text.`;

const cleanName = (s: string) => s.replace(/[^\p{L}\p{N} .'-]/gu, "").trim().slice(0, 40);

export async function POST(request: Request) {
  const blocked = refuse(request);
  if (blocked) return bad(blocked, 429);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return bad("Expected form data.", 400);
  }
  const image = form.get("image");
  if (!(image instanceof Blob) || image.size === 0) return bad("Attach a photo of the chart.", 400);
  if (image.size > 4_000_000) return bad("That photo is too large. Try again a little further away.", 413);
  if (!/^image\/(jpeg|png)$/.test(image.type)) return bad("Use a JPEG or PNG photo.", 415);

  try {
    const text = await readDocument(image, image.type === "image/png" ? "chart.png" : "chart.jpg");
    if (text.length < 10) return bad("I could not read any writing in that photo. Try a closer, brighter shot.", 422);

    const parsed = await chatJson<Parsed>(
      [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Chart text:\n${text}` },
      ],
      SCHEMA,
    );
    const items = (parsed.items ?? [])
      .map((i) => ({
        exercise: cleanName(i.exercise ?? ""),
        sets: Math.min(Math.max(Math.round(i.sets) || 3, 1), 10),
        reps: Math.min(Math.max(Math.round(i.reps) || 8, 1), 100),
        weightKg: i.weight_kg != null && i.weight_kg > 0 && i.weight_kg <= 700 ? i.weight_kg : null,
      }))
      .filter((i) => i.exercise)
      .slice(0, 8);
    if (!parsed.is_workout || !items.length) return bad("That does not look like a workout chart. Try a photo of the page with the exercises on it.", 422);

    const plan: Plan = { title: cleanName(parsed.title) || "Trainer's plan", starter: false, items };
    return Response.json({ plan, text });
  } catch (e) {
    console.error("[chart]", e instanceof SarvamError ? e.message : e);
    const status = e instanceof SarvamError && e.status === 402 ? 402 : 502;
    return bad(status === 402 ? "RepBolo is out of credits right now." : "I could not read that chart. Try again with a clearer photo.", status);
  }
}
