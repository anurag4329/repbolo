// Server-only client for the Sarvam products RepBolo uses:
//   Saaras v4 (speech to text), Sarvam 105B (chat), Mayura (translation),
//   Bulbul v4 Flash (text to speech), Document AI (reading a photographed chart),
//   Sarvam Prism (yes/no safety decisions) and a Token Factory open-weight
//   model as the backup when Sarvam 105B does not return usable JSON.
// The key never leaves the server; every call goes through a route handler.

const BASE = "https://api.sarvam.ai";

export const STT_MODEL = "saaras:v4";
export const CHAT_MODEL = process.env.SARVAM_CHAT_MODEL || "sarvam-105b";
export const BACKUP_CHAT_MODEL = "glm5.3-flash"; // Token Factory
export const DECISION_MODEL = "sarvam-prism";
export const TTS_MODEL = "bulbul:v4-flash";
export const TRANSLATE_MODEL = "mayura:v1";
export const DOCUMENT_MODEL = "sarvam-vision-v1";

export class SarvamError extends Error {
  constructor(
    public product: "stt" | "chat" | "tts" | "translate" | "document" | "decide",
    public status: number,
    detail: string,
  ) {
    super(`Sarvam ${product} failed (${status}): ${detail}`);
  }
}

function key(): string {
  const k = process.env.SARVAM_API_KEY;
  if (!k) throw new SarvamError("chat", 500, "SARVAM_API_KEY is not set on the server");
  return k;
}

async function fail(product: SarvamError["product"], res: Response): Promise<never> {
  const body = (await res.text().catch(() => "")).slice(0, 300);
  throw new SarvamError(product, res.status, body || res.statusText);
}

/** Saaras v4: transcribe up to 30 seconds of audio. */
export async function transcribe(
  audio: Blob,
  filename: string,
  opts: { languageCode?: string; keyterms?: string[] } = {},
): Promise<{ transcript: string; languageCode: string | null }> {
  // Browsers label recordings "audio/webm;codecs=opus"; Sarvam rejects the codecs
  // parameter, so send the bare type, and fall back to octet-stream (codec
  // detection is automatic on their side) if that type is refused too.
  const bytes = await audio.arrayBuffer();
  const bareType = audio.type.split(";")[0].trim() || "application/octet-stream";

  const send = (type: string) => {
    const form = new FormData();
    form.append("file", new Blob([bytes], { type }), filename);
    form.append("model", STT_MODEL);
    // codemix keeps English words in English and Indic words in native script,
    // which is how people actually talk in a gym ("bench साठ kilo आठ reps").
    form.append("mode", "codemix");
    if (opts.languageCode) form.append("language_code", opts.languageCode);
    if (opts.keyterms?.length) form.append("keyterms", JSON.stringify(opts.keyterms.slice(0, 50)));
    return fetch(`${BASE}/speech-to-text`, {
      method: "POST",
      headers: { "api-subscription-key": key() },
      body: form,
      signal: AbortSignal.timeout(25_000),
    });
  };

  let res = await send(bareType);
  if (res.status === 400 && bareType !== "application/octet-stream") {
    const body = await res.clone().text().catch(() => "");
    if (body.includes("Invalid file type")) res = await send("application/octet-stream");
  }
  if (!res.ok) await fail("stt", res);
  const data = (await res.json()) as { transcript?: string; language_code?: string | null };
  return { transcript: (data.transcript ?? "").trim(), languageCode: data.language_code ?? null };
}

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** Close whatever a cut-off JSON reply left open: a string, then brackets, innermost first. */
export function closeJson(raw: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of raw) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = inString ? `${raw}"` : raw;
  out = out.replace(/[,:]\s*$/, (m) => (m.trim() === ":" ? ": null" : ""));
  return out + stack.reverse().join("");
}

/** Sarvam 105B, then a Token Factory model: chat completion constrained to a JSON schema. */
export async function chatJson<T>(
  messages: ChatMessage[],
  schema: { name: string; schema: Record<string, unknown> },
  onModel?: (model: string) => void, // told which model's answer was used
): Promise<T> {
  const k = key();
  let lastRaw = "";
  // Sarvam 105B occasionally returns cut-off JSON; one retry clears it almost every time.
  // If it still fails, or is rate limited or down, a Token Factory model takes the turn.
  const models = [CHAT_MODEL, CHAT_MODEL, BACKUP_CHAT_MODEL];
  for (let attempt = 0; attempt < models.length; attempt++) {
    const last = attempt === models.length - 1;
    const res = await fetch(`${BASE}/v2/chat/completions`, {
      method: "POST",
      headers: {
        "api-subscription-key": k,
        Authorization: `Bearer ${k}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: models[attempt],
        messages,
        // Reasoning tokens count toward max_tokens, so leave headroom.
        max_tokens: 2000,
        temperature: attempt === 0 ? 0.2 : 0,
        response_format: {
          type: "json_schema",
          json_schema: { name: schema.name, schema: schema.schema, strict: true },
        },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      if (!last && (res.status === 429 || res.status >= 500)) {
        console.error(`[sarvam] ${models[attempt]} answered ${res.status} (attempt ${attempt + 1})`);
        continue;
      }
      await fail("chat", res);
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    lastRaw = (data.choices?.[0]?.message?.content ?? "").replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
    try {
      const parsed = JSON.parse(lastRaw) as T;
      onModel?.(models[attempt]);
      return parsed;
    } catch {
      // Most failures are a reply that simply stops early; closing it is enough.
      try {
        return JSON.parse(closeJson(lastRaw)) as T;
      } catch {
        console.error(`[sarvam] ${models[attempt]} returned invalid JSON (attempt ${attempt + 1})`);
      }
    }
  }
  throw new SarvamError("chat", 502, `model did not return JSON: ${lastRaw.slice(0, 120)}`);
}

/**
 * Sarvam Prism: the probability that a yes/no statement is true of the text.
 * It returns calibrated probabilities and no prose, so there is nothing to parse.
 * Returns null if Prism cannot be reached; callers treat that as "no decision".
 */
export async function decide(state: string, questions: Record<string, { ask: string; yes: string; no: string }>): Promise<Record<string, number> | null> {
  try {
    const res = await fetch(`${BASE}/v2/systemone`, {
      method: "POST",
      headers: { "api-subscription-key": key(), "content-type": "application/json" },
      body: JSON.stringify({
        model: DECISION_MODEL,
        state,
        questions: Object.fromEntries(
          Object.entries(questions).map(([id, q]) => [id, { type: "noul", instructions: q.ask, criteria: { true: q.yes, false: q.no } }]),
        ),
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      console.error(`[sarvam] prism answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return null;
    }
    const data = (await res.json()) as { answers?: Record<string, { noul?: number }> };
    const out: Record<string, number> = {};
    for (const id of Object.keys(questions)) out[id] = data.answers?.[id]?.noul ?? 0;
    return out;
  } catch (e) {
    console.error("[sarvam] prism unreachable", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Sarvam 105B: plain short answer, used when the coach needs to answer a question. */
export async function chatText(messages: ChatMessage[]): Promise<string> {
  const k = key();
  const res = await fetch(`${BASE}/v2/chat/completions`, {
    method: "POST",
    headers: {
      "api-subscription-key": k,
      Authorization: `Bearer ${k}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ model: CHAT_MODEL, messages, max_tokens: 1200, temperature: 0.4 }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) await fail("chat", res);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return (data.choices?.[0]?.message?.content ?? "").replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
}

const translateCache = new Map<string, string>();

/** Mayura: put a short English line into everyday spoken language. */
export async function translate(text: string, targetLanguageCode: string): Promise<string> {
  // The coach repeats itself ("Rest is over..."), so remember translations too.
  const cacheKey = `${targetLanguageCode}|${text}`;
  const hit = translateCache.get(cacheKey);
  if (hit) return hit;
  const res = await fetch(`${BASE}/translate`, {
    method: "POST",
    headers: { "api-subscription-key": key(), "content-type": "application/json" },
    body: JSON.stringify({
      input: text.slice(0, 900),
      source_language_code: "en-IN",
      target_language_code: targetLanguageCode,
      model: TRANSLATE_MODEL,
      mode: "modern-colloquial",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) await fail("translate", res);
  const data = (await res.json()) as { translated_text?: string };
  const out = (data.translated_text ?? "").trim();
  if (!out) throw new SarvamError("translate", 502, "empty translation");
  if (translateCache.size > 1000) translateCache.clear();
  translateCache.set(cacheKey, out);
  return out;
}

// Same text, language and speaker always gives the same clip, so never pay twice.
// In-memory only: good enough within one warm server instance.
const ttsCache = new Map<string, string>();

/** English line in, the lifter's language out, as text and speech. Speech failure is not fatal. */
export async function sayIn(
  english: string,
  languageCode: string,
): Promise<{ text: string; audio: string | null; audioError?: string; steps: { product: string; model: string; ms: number }[] }> {
  let text = english;
  const steps: { product: string; model: string; ms: number }[] = [];
  if (languageCode !== "en-IN") {
    const t0 = Date.now();
    try {
      text = await translate(english, languageCode);
      steps.push({ product: "Mayura", model: TRANSLATE_MODEL, ms: Date.now() - t0 });
    } catch (e) {
      console.error("[sarvam] translate", e instanceof Error ? e.message : e);
    }
  }
  const t1 = Date.now();
  try {
    const audio = await speak(text, languageCode, process.env.SARVAM_TTS_SPEAKER || undefined);
    steps.push({ product: "Bulbul", model: TTS_MODEL, ms: Date.now() - t1 });
    return { text, audio, steps };
  } catch (e) {
    const audioError = e instanceof Error ? e.message : "speech failed";
    console.error("[sarvam] tts", audioError);
    return { text, audio: null, audioError, steps };
  }
}

/** Bulbul v4 Flash: short spoken line, returned as base64 MP3. */
export async function speak(
  text: string,
  languageCode: string,
  speaker?: string,
): Promise<string> {
  const clipped = text.slice(0, 600);
  const cacheKey = `${languageCode}|${speaker ?? ""}|${clipped}`;
  const hit = ttsCache.get(cacheKey);
  if (hit) return hit;

  const res = await fetch(`${BASE}/text-to-speech`, {
    method: "POST",
    headers: { "api-subscription-key": key(), "content-type": "application/json" },
    body: JSON.stringify({
      text: clipped,
      language_code: languageCode,
      model: TTS_MODEL,
      output_audio_codec: "mp3",
      ...(speaker ? { speaker } : {}),
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) await fail("tts", res);
  const data = (await res.json()) as { audios?: string[] };
  const audio = data.audios?.[0];
  if (!audio) throw new SarvamError("tts", 502, "no audio in response");
  if (ttsCache.size > 500) ttsCache.clear();
  ttsCache.set(cacheKey, audio);
  return audio;
}

type ParseBlock = { text?: string; reading_order?: number };
type ParseResults = { documents?: { pages?: { blocks?: ParseBlock[] }[] }[] };

/** Document AI (Sarvam Vision): read the text off a photographed page. A job, polled until done. */
export async function readDocument(image: Blob, filename: string): Promise<string> {
  const headers = { "api-subscription-key": key() };
  const form = new FormData();
  form.append("file", image, filename);
  form.append("model", DOCUMENT_MODEL);
  form.append("language", "en-IN");
  form.append("content_type", "mixed"); // printed headings with handwritten numbers is the usual gym chart
  form.append("output_format", "md");
  form.append("auto_orient", "true");
  const created = await fetch(`${BASE}/doc-ai/v1/job/parse`, { method: "POST", headers, body: form, signal: AbortSignal.timeout(30_000) });
  if (!created.ok) await fail("document", created);
  const { job_id: jobId } = (await created.json()) as { job_id?: string };
  if (!jobId) throw new SarvamError("document", 502, "no job id");

  const deadline = Date.now() + 40_000;
  let status = "pending";
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200));
    const res = await fetch(`${BASE}/doc-ai/v1/job/${jobId}/status`, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) await fail("document", res);
    status = ((await res.json()) as { status?: string }).status ?? "pending";
    if (status !== "pending" && status !== "running") break;
  }
  if (status !== "completed" && status !== "partially_completed") throw new SarvamError("document", 502, `job ${status}`);

  const res = await fetch(`${BASE}/doc-ai/v1/job/${jobId}/results`, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) await fail("document", res);
  const data = (await res.json()) as ParseResults;
  const blocks = (data.documents ?? []).flatMap((d) => (d.pages ?? []).flatMap((p) => p.blocks ?? []));
  return blocks
    .sort((a, b) => (a.reading_order ?? 0) - (b.reading_order ?? 0))
    .map((b) => (b.text ?? "").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 6000);
}
