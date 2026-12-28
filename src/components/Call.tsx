"use client";

import { useEffect, useRef, useState } from "react";

type Line = { who: "you" | "josh"; text: string };
type Phase = "connecting" | "listening" | "speaking" | "ended";

/** "Talk to Josh": a short live conversation with a Sarvam Voice Agent, interruptible, with a running transcript. */
/** context: a few plain sentences about today's plan and recent bests, handed to the agent as the variable "lifter_context". */
export function CallButton({ disabled, className, children, context }: { disabled?: boolean; className?: string; children: React.ReactNode; context?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => setOpen(true)} className={className}>
        {children}
      </button>
      {open && <Call context={context} onClose={() => setOpen(false)} />}
    </>
  );
}

function Call({ onClose, context }: { onClose: () => void; context?: string }) {
  const [phase, setPhase] = useState<Phase>("connecting");
  const [lines, setLines] = useState<Line[]>([]);
  const [left, setLeft] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let over = false;
    let tick: ReturnType<typeof setInterval> | null = null;
    let agent: { stop: () => Promise<void> } | null = null;

    const end = () => {
      if (over) return;
      over = true;
      if (tick) clearInterval(tick);
      void agent?.stop().catch(() => {});
      setPhase("ended");
      setLeft(null);
    };
    stopRef.current = end;
    // The SDK prints every message it receives; keep that out of the visitor's console.
    const { log, warn } = console;
    const quiet =
      (original: typeof console.log) =>
      (...args: unknown[]) => {
        if (typeof args[0] === "string" && args[0].startsWith("[SDK]")) return;
        original(...args);
      };
    console.log = quiet(log);
    console.warn = quiet(warn);

    (async () => {
      try {
        const res = await fetch("/api/call/config");
        const cfg = await res.json();
        if (!res.ok) throw new Error(cfg.error ?? "Josh could not pick up.");
        // Loaded only when a call starts: it is a large module and needs the browser.
        const { ConversationAgent, BrowserAudioInterface, InteractionType, AgentState } = await import("@sarvam/voice-agents-sdk/browser");
        if (over) return;
        const started = new ConversationAgent({
          apiKey: "", // the server route adds it
          baseUrl: "/api/call/",
          config: {
            org_id: cfg.org,
            workspace_id: cfg.workspace,
            app_id: cfg.app,
            user_identifier: "repbolo-visitor",
            user_identifier_type: "custom",
            interaction_type: InteractionType.CALL,
            input_sample_rate: 16000,
            output_sample_rate: 16000,
            ...(context ? { agent_variables: { lifter_context: context } } : {}),
          },
          audioInterface: new BrowserAudioInterface(16000),
          stateCallback: (state) => {
            if (over) return;
            if (state === AgentState.SPEAKING) setPhase("speaking");
            else if (state === AgentState.LISTENING || state === AgentState.CONNECTED) setPhase("listening");
          },
          transcriptCallback: async (msg) => {
            const text = (msg.content ?? "").trim();
            if (text) setLines((all) => [...all, { who: String(msg.role) === "user" ? "you" : "josh", text }]);
          },
          endCallback: async () => end(),
        });
        agent = started;
        await started.start();
        const connected = await started.waitForConnect(12);
        if (!connected) throw new Error("Josh could not pick up. Try again in a moment.");
        if (over) {
          void started.stop().catch(() => {});
          return;
        }
        // Calls are billed by the minute, so every call has a hard stop.
        const endsAt = Date.now() + (Number(cfg.seconds) || 120) * 1000;
        setPhase("listening");
        setLeft(Math.ceil((endsAt - Date.now()) / 1000));
        tick = setInterval(() => {
          const s = Math.ceil((endsAt - Date.now()) / 1000);
          if (s <= 0) end();
          else setLeft(s);
        }, 500);
      } catch (e) {
        if (over) return;
        const message = e instanceof Error ? e.message : "";
        setError(/three calls|all his calls|not set up|could not pick up|lot for one hour|budget/i.test(message) ? message : "Josh could not pick up. Check the microphone is allowed and try again.");
        end();
      }
    })();

    return () => {
      end();
      console.log = log;
      console.warn = warn;
    };
    // The context is read once, when the call starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  const status = error
    ? error
    : phase === "connecting"
      ? "Calling Josh…"
      : phase === "speaking"
        ? "Josh is speaking. Talk over him to interrupt."
        : phase === "listening"
          ? "Josh is listening. Just talk."
          : "Call ended.";

  return (
    <div role="dialog" aria-modal="true" aria-label="Talk to Josh" className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-4 sm:items-center">
      <div className="flex max-h-[85vh] w-full max-w-sm flex-col rounded-3xl border border-zinc-700 bg-zinc-950 p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-display text-xl font-bold">Talk to Josh</p>
            <p className="text-[11px] text-zinc-500">Live call · Sarvam Voice Agents</p>
          </div>
          {left != null && (
            <p className="font-mono text-lg text-zinc-300" aria-label="Time left">
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
            </p>
          )}
        </div>

        <div className="my-4 flex items-center gap-3">
          <span
            aria-hidden="true"
            className={`h-12 w-12 shrink-0 rounded-full ${
              phase === "speaking" ? "animate-pulse bg-lime-400" : phase === "listening" ? "bg-lime-400/30 ring-4 ring-lime-400/40" : phase === "connecting" ? "animate-pulse bg-zinc-700" : "bg-zinc-800"
            }`}
          />
          <p className={`text-sm ${error ? "text-red-300" : "text-zinc-200"}`} aria-live="polite">
            {status}
          </p>
        </div>

        <div className="min-h-24 flex-1 overflow-y-auto rounded-xl bg-zinc-900 p-3 text-sm">
          {lines.length === 0 ? (
            <p className="text-zinc-500">Ask what to train today, how to warm up, or how to get past a weight you are stuck on. The call ends by itself after two minutes.</p>
          ) : (
            lines.map((l, i) => (
              <p key={i} className={`mb-2 leading-snug ${l.who === "you" ? "text-zinc-400" : "text-zinc-100"}`}>
                <span className={`mr-1.5 text-[11px] uppercase tracking-wide ${l.who === "you" ? "text-zinc-500" : "text-lime-400"}`}>{l.who === "you" ? "You" : "Josh"}</span>
                {l.text}
              </p>
            ))
          )}
          <div ref={bottom} />
        </div>

        {phase === "ended" ? (
          <button type="button" onClick={onClose} className="mt-4 rounded-xl border border-zinc-600 px-4 py-3 text-sm font-semibold text-zinc-100">
            Close
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              stopRef.current?.();
              onClose();
            }}
            className="mt-4 rounded-xl bg-red-500 px-4 py-3 text-sm font-bold text-zinc-950"
          >
            Hang up
          </button>
        )}
      </div>
    </div>
  );
}
