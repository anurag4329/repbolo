// Server-only client for the three Sarvam products RepBolo uses:
//   Saaras v4 (speech to text), Sarvam 105B (chat), Mayura (translation),
//   Bulbul v4 Flash (text to speech).
// The key never leaves the server; every call goes through a route handler.

const BASE = "https://api.sarvam.ai";

export const STT_MODEL = "saaras:v4";
export const CHAT_MODEL = "sarvam-105b";
export const TTS_MODEL = "bulbul:v4-flash";
export const TRANSLATE_MODEL = "mayura:v1";

export class SarvamError extends Error {
  constructor(
    public product: "stt" | "chat" | "tts" | "translate",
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

/** Sarvam 105B: chat completion constrained to a JSON schema. */
export async function chatJson<T>(
  messages: ChatMessage[],
  schema: { name: string; schema: Record<string, unknown> },
): Promise<T> {
  const k = key();
  let lastRaw = "";
  // The model occasionally returns cut-off JSON; one retry clears it almost every time.
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`${BASE}/v2/chat/completions`, {
      method: "POST",
      headers: {
        "api-subscription-key": k,
        Authorization: `Bearer ${k}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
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
    if (!res.ok) await fail("chat", res);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    lastRaw = (data.choices?.[0]?.message?.content ?? "").replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
    try {
      return JSON.parse(lastRaw) as T;
    } catch {
      console.error(`[sarvam] chat returned invalid JSON (attempt ${attempt + 1})`);
    }
  }
  throw new SarvamError("chat", 502, `model did not return JSON: ${lastRaw.slice(0, 120)}`);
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

/** Mayura: put a short English line into everyday spoken language. */
export async function translate(text: string, targetLanguageCode: string): Promise<string> {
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
  return out;
}

// Same text, language and speaker always gives the same clip, so never pay twice.
// In-memory only: good enough within one warm server instance.
const ttsCache = new Map<string, string>();

/** Bulbul v4 Flash: short spoken line, returned as base64 MP3. */
export async function speak(
  text: string,
  languageCode: string,
  speaker?: string,
): Promise<string> {
  const clipped = text.slice(0, 400);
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
