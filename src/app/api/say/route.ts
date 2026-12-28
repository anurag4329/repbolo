import { GO_TEXT, composeAnnounce, composePlan, composeRecap, type Plan, type Recap, type SessionStep } from "@/lib/coach";
import { LANGUAGE_NAMES } from "@/lib/gym";
import { bad, refuse } from "@/lib/guard";
import { SarvamError, sayIn, voiceClip } from "@/lib/sarvam";

export const maxDuration = 60;

// The coach speaking on its own: announcing a set, ending a rest, reading the plan,
// wrapping up a workout. The client sends what happened, never the words, so this
// route cannot be used to make the coach say arbitrary text.

type Body =
  | { kind: "announce"; lang: string; step: Omit<SessionStep, "next">; first?: boolean; awayDays?: number }
  | { kind: "go"; lang: string }
  | { kind: "plan"; lang: string; plan: Plan }
  | { kind: "recap"; lang: string; recap: Recap };

const num = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const name = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 40 && /^[\p{L}\p{N} .'-]+$/u.test(v);

function compose(b: Body): string | null {
  if (b.kind === "go") return GO_TEXT;
  if (b.kind === "announce") {
    const s = b.step;
    if (!s || !name(s.exercise) || !(s.weightKg == null || num(s.weightKg, 0.5, 700)) || !num(s.reps, 1, 200) || !num(s.setNo, 1, 20) || !num(s.totalSets, 1, 20)) return null;
    return composeAnnounce(s, !!b.first, num(b.awayDays, 0, 3650) ? Math.floor(b.awayDays!) : 0);
  }
  if (b.kind === "plan") {
    const items = b.plan?.items;
    if (!Array.isArray(items) || items.length > 8 || !name(b.plan.title)) return null;
    if (!items.every((i) => name(i.exercise) && num(i.sets, 1, 20) && num(i.reps, 1, 200) && (i.weightKg == null || num(i.weightKg, 0.5, 700)) && (i.note == null || i.note === "lighter"))) return null;
    return composePlan(b.plan);
  }
  if (b.kind === "recap") {
    const r = b.recap;
    if (!r || !num(r.sets, 0, 200) || !num(r.volumeKg, 0, 1_000_000) || !num(r.weekCount, 0, 7) || !num(r.goal, 1, 7)) return null;
    if (!Array.isArray(r.records) || r.records.length > 20 || !r.records.every(name)) return null;
    return composeRecap(r);
  }
  return null;
}

export async function POST(request: Request) {
  const blocked = refuse(request);
  if (blocked) return bad(blocked, 429);
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return bad("Expected JSON.", 400);
  }
  if (!body || !LANGUAGE_NAMES[body.lang]) return bad("Unsupported language.", 400);
  const english = compose(body);
  if (!english) return bad("Could not understand that request.", 400);
  // Optional: a clip of the voice the coach should speak in, as base64 WAV.
  const raw = (body as { voice?: unknown }).voice;
  const voice = typeof raw === "string" && raw.length < 1_700_000 ? voiceClip(Uint8Array.from(Buffer.from(raw, "base64"))) : null;
  try {
    return Response.json(await sayIn(english, body.lang, voice));
  } catch (e) {
    console.error("[say]", e instanceof SarvamError ? e.message : e);
    return bad("Something went wrong talking to Sarvam. Try again.", 502);
  }
}
