"use client";

import { NoteText } from "@/components/Note";
import { ShareCard } from "@/components/Share";
import { isBarbell, line } from "@/lib/coach";
import { byDay, formatDay, formatSet, personalRecords, type Entry } from "@/lib/gym";
import { clearDemo, hasDemo, loadDemo, useNotes } from "@/lib/store";

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 88;
  const h = 28;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 3 - ((v - min) / span) * (h - 6)).toFixed(1)}`)
    .join(" ");
  const [lastX, lastY] = points.split(" ").at(-1)!.split(",");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Trend from ${values[0]} to ${values.at(-1)}`}>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r="3" fill="currentColor" />
    </svg>
  );
}

function SampleControls({ entries }: { entries: Entry[] }) {
  return hasDemo(entries) ? (
    <p className="mt-4 text-xs text-zinc-500">
      Includes sample history.{" "}
      <button type="button" onClick={clearDemo} className="text-zinc-300 underline underline-offset-4">
        Remove sample data
      </button>
    </p>
  ) : (
    <p className="mt-4 text-xs text-zinc-500">
      Just looking around?{" "}
      <button type="button" onClick={loadDemo} className="text-lime-400 underline underline-offset-4">
        Load three weeks of sample history
      </button>
    </p>
  );
}

export function History({ entries }: { entries: Entry[] }) {
  const days = byDay(entries);
  const notes = useNotes();
  return (
    <div>
      {days.length === 0 ? (
        <p className="text-sm text-zinc-500">No sessions yet. Every set you say shows up here, day by day.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {days.map((d) => (
            <li key={d.day} className="rounded-xl border border-zinc-800 p-3">
              <div className="flex items-baseline justify-between">
                <p className="font-semibold">{formatDay(d.day)}</p>
                <p className="text-xs text-zinc-500">
                  {d.sets} {d.sets === 1 ? "set" : "sets"}{d.volumeKg > 0 ? ` · ${d.volumeKg.toLocaleString("en-IN")} kg lifted` : ""}
                </p>
              </div>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {d.exercises.map(([exercise, sets]) => (
                  <li key={exercise} className="flex justify-between gap-3">
                    <span className="text-zinc-300">{exercise}</span>
                    <span className="text-right text-zinc-500">{sets.map((s) => formatSet(s).replace(" kg", "")).join(", ")}</span>
                  </li>
                ))}
              </ul>
              {notes[d.day] && (
                <div className="mt-3 border-t border-zinc-800 pt-3">
                  <NoteText note={notes[d.day]} />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <SampleControls entries={entries} />
    </div>
  );
}

export function Records({ entries }: { entries: Entry[] }) {
  const rows = personalRecords(entries);
  return (
    <div>
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500">No records yet. Your best set for each exercise will be kept here.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => {
            const first = r.sessions[0]?.top ?? 0;
            const latest = r.sessions.at(-1)?.top ?? 0;
            const gain = Math.round((latest - first) * 10) / 10;
            return (
              <li key={r.exercise} className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 p-3">
                <div className="min-w-0">
                  <p className="font-semibold">{r.exercise}</p>
                  <p className="text-lg text-lime-400">{formatSet(r.best)}</p>
                  <p className="text-xs text-zinc-500">
                    {formatDay(new Date(r.best.at).toLocaleDateString("en-CA"))}
                    {r.estimatedMaxKg != null ? ` · est. 1-rep max ${r.estimatedMaxKg} kg` : ""}
                  </p>
                  <ShareCard
                    label="Share card"
                    className="mt-1 text-xs text-lime-400 underline underline-offset-4"
                    data={{
                      kind: "record",
                      exercise: r.exercise,
                      set: formatSet(r.best),
                      weightKg: r.best.weightKg,
                      maxKg: r.estimatedMaxKg,
                      barbell: isBarbell(r.exercise),
                      quote: line("record", r.exercise.length),
                      day: formatDay(new Date(r.best.at).toLocaleDateString("en-CA")),
                    }}
                  />
                </div>
                <div className="flex shrink-0 flex-col items-end text-zinc-400">
                  <Sparkline values={r.sessions.map((s) => s.top)} />
                  {r.sessions.length > 1 && gain !== 0 && (
                    <p className={`text-xs ${gain > 0 ? "text-lime-400" : "text-zinc-500"}`}>
                      {gain > 0 ? "+" : ""}
                      {gain} {r.best.weightKg == null ? "reps" : "kg"} over {r.sessions.length} sessions
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <SampleControls entries={entries} />
    </div>
  );
}
