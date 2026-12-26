// Credit guards shared by every route that calls Sarvam.
// Counters live in memory, so they are approximate on serverless hosting.

const HOURLY_PER_IP = 60;
const DAILY_CAP = Number(process.env.SARVAM_DAILY_CAP ?? 600);
const hits = new Map<string, number[]>();
let day = "";
let dayCount = 0;

/** Returns a message when the request should be refused, or null to let it through. */
export function refuse(request: Request): string | null {
  if (process.env.SARVAM_DISABLED === "1") return "Live voice is paused right now. Your saved log still works.";
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    dayCount = 0;
  }
  if (dayCount >= DAILY_CAP) return "RepBolo has used today's voice budget. Try again tomorrow.";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= HOURLY_PER_IP) return "That is a lot for one hour. Take a breather and try again later.";
  recent.push(now);
  hits.set(ip, recent);
  dayCount++;
  return null;
}

export function bad(message: string, status: number) {
  return Response.json({ error: message }, { status });
}
