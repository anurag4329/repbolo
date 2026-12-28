import { bad, refuse } from "@/lib/guard";

export const maxDuration = 30;

// "Talk to Josh": a live conversation run by Sarvam Voice Agents. The browser SDK asks
// this route for a one-time connection address; the key is added here and never leaves
// the server. Calls are billed by the minute, so this is also where they are rationed.

const RUNTIME = "https://apps.sarvam.ai/api/app-runtime/";
const PER_HOUR_EACH = 3;
const PER_DAY_ALL = Number(process.env.SARVAM_CALLS_PER_DAY ?? 30);
const recent = new Map<string, number[]>();
let day = "";
let dayCount = 0;

function agent() {
  const key = process.env.SARVAM_AGENT_KEY;
  const org = process.env.SARVAM_AGENT_ORG;
  const workspace = process.env.SARVAM_AGENT_WORKSPACE;
  const app = process.env.SARVAM_AGENT_APP;
  return key && org && workspace && app ? { key, org, workspace, app } : null;
}

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const a = agent();
  if (!a) return bad("Live calls are not set up on this server.", 503);
  const { path } = await params;

  // /api/call/config: which agent to ask for. These IDs are not secret; the key is.
  if (path.length === 1 && path[0] === "config") return Response.json({ org: a.org, workspace: a.workspace, app: a.app, seconds: 120 });

  // /api/call/orgs/<org>/workspaces/<workspace>/apps/<app>/url: the SDK's own request, for our agent only.
  const expected = ["orgs", a.org, "workspaces", a.workspace, "apps", a.app, "url"];
  if (path.length !== expected.length || path.some((p, i) => p !== expected[i])) return bad("Not found.", 404);

  const blocked = refuse(request);
  if (blocked) return bad(blocked, 429);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    dayCount = 0;
  }
  if (dayCount >= PER_DAY_ALL) return bad("Josh has taken all his calls for today. The coach under the mic still works.", 429);
  const now = Date.now();
  const mine = (recent.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (mine.length >= PER_HOUR_EACH) return bad("That is three calls this hour. Try again later, or use the mic.", 429);

  const upstream = new URL(`${RUNTIME}${expected.join("/")}`);
  upstream.searchParams.set("interaction_type", "call");
  try {
    const res = await fetch(upstream, { headers: { "X-API-Key": a.key }, signal: AbortSignal.timeout(15_000) });
    const body = await res.text();
    if (!res.ok) {
      console.error("[call]", res.status, body.slice(0, 200));
      return bad("Josh could not pick up. Try again in a moment.", 502);
    }
    mine.push(now);
    recent.set(ip, mine);
    dayCount++;
    return new Response(body, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    console.error("[call]", e);
    return bad("Josh could not pick up. Try again in a moment.", 502);
  }
}
