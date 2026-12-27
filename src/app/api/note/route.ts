import { EXERCISES, LANGUAGE_NAMES } from "@/lib/gym";
import { bad, refuse } from "@/lib/guard";
import { SarvamError, dictate } from "@/lib/sarvam";

export const maxDuration = 60;

// A spoken note about today's workout. Sarvam Dictate turns up to 30 seconds of speech into
// tidy text and pulls out a one-line summary, an energy level and anything that is sore.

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
  if (!(audio instanceof Blob) || audio.size === 0) return bad("I did not get a recording.", 400);
  if (audio.size > 3_000_000) return bad("That note is too long. Keep it under 30 seconds.", 413);
  const ext = audio.type.includes("mp4") ? "mp4" : audio.type.includes("ogg") ? "ogg" : audio.type.includes("wav") ? "wav" : audio.type.includes("mpeg") ? "mp3" : "webm";
  try {
    const t0 = Date.now();
    const note = await dictate(audio, `note.${ext}`, lang, EXERCISES.slice(0, 40));
    if (!note.text) return bad("I did not catch anything. Try again a little louder.", 422);
    return Response.json({ ...note, ms: Date.now() - t0 });
  } catch (e) {
    console.error("[note]", e instanceof SarvamError ? e.message : e);
    const status = e instanceof SarvamError && e.status === 429 ? 429 : 502;
    return bad(status === 429 ? "Sarvam is busy. Try again in a few seconds." : "I could not save that note. Try again.", status);
  }
}
