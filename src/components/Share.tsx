"use client";

import { useEffect, useState } from "react";
import { drawCard, type CardData } from "@/lib/card";

/** Draws the card, shows it, and lets the lifter share or save it. */
export function ShareCard({ data, label = "Share card", className }: { data: CardData; label?: string; className?: string }) {
  const [shown, setShown] = useState<{ url: string; file: File } | null>(null);
  const [failed, setFailed] = useState(false);
  const [canShare, setCanShare] = useState(false);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setShown(null);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      URL.revokeObjectURL(shown.url);
    };
  }, [shown]);

  async function open() {
    setFailed(false);
    try {
      const blob = await drawCard(data);
      const file = new File([blob], `repbolo-${data.kind}.png`, { type: "image/png" });
      setCanShare(!!navigator.canShare?.({ files: [file] }));
      setShown({ url: URL.createObjectURL(blob), file });
    } catch {
      setFailed(true);
    }
  }

  async function share() {
    if (!shown) return;
    const text = data.kind === "record" ? `New personal record: ${data.exercise}, ${data.set}. Logged by voice with RepBolo.` : "Workout done. Logged by voice with RepBolo.";
    // Closing the share sheet without sending is not an error.
    await navigator.share({ files: [shown.file], text }).catch(() => {});
  }

  return (
    <>
      <button type="button" onClick={() => void open()} className={className ?? "text-sm text-lime-400 underline underline-offset-4"}>
        {failed ? "Could not make the card. Try again" : label}
      </button>
      {shown && (
        <div role="dialog" aria-modal="true" aria-label="Your card" onClick={() => setShown(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-5">
          <div onClick={(e) => e.stopPropagation()} className="flex w-full max-w-sm flex-col gap-3">
            {/* A picture made in this browser a moment ago; there is nothing for next/image to optimise. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shown.url} alt={data.kind === "record" ? `New personal record: ${data.exercise}, ${data.set}` : "Workout summary"} className="w-full rounded-3xl" />
            <div className="flex gap-2">
              {canShare && (
                <button type="button" onClick={() => void share()} className="flex-1 rounded-xl bg-lime-400 px-4 py-3 text-sm font-bold text-zinc-950">
                  Share
                </button>
              )}
              <a href={shown.url} download={shown.file.name} className={`flex-1 rounded-xl px-4 py-3 text-center text-sm font-bold ${canShare ? "border border-zinc-600 text-zinc-100" : "bg-lime-400 text-zinc-950"}`}>
                Save picture
              </a>
              <button type="button" onClick={() => setShown(null)} className="rounded-xl border border-zinc-600 px-4 py-3 text-sm text-zinc-300">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
