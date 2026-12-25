"use client";

import { useSyncExternalStore } from "react";
import type { Entry } from "./gym";

// The workout log lives in this browser only. No account, no server database.
const KEY = "repbolo.entries.v1";
const EMPTY: Entry[] = [];
let cache: Entry[] | null = null;
const listeners = new Set<() => void>();

function read(): Entry[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? (JSON.parse(raw) as Entry[]) : EMPTY;
  } catch {
    cache = EMPTY;
  }
  return cache;
}

function write(next: Entry[]) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: keep working in memory.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useEntries(): Entry[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function addEntries(items: Omit<Entry, "id" | "at">[]) {
  const now = Date.now();
  const added = items.map((e, i) => ({ ...e, id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`, at: now + i }));
  write([...read(), ...added]);
}

export function removeEntry(id: string) {
  write(read().filter((e) => e.id !== id));
}

export function currentEntries(): Entry[] {
  return read();
}

// ---- Sample history, so the history and records screens can be explored without lifting ----

const DEMO_PREFIX = "demo-";

export function hasDemo(entries: Entry[]): boolean {
  return entries.some((e) => e.id.startsWith(DEMO_PREFIX));
}

export function clearDemo() {
  write(read().filter((e) => !e.id.startsWith(DEMO_PREFIX)));
}

/** Three weeks of push, pull and leg sessions with steady progress, ending two days ago. */
export function loadDemo() {
  const plan: [string, number, number][][] = [
    [["Bench Press", 50, 8], ["Overhead Press", 30, 8], ["Tricep Pushdown", 20, 12]],
    [["Deadlift", 80, 5], ["Lat Pulldown", 40, 10], ["Bicep Curl", 10, 12]],
    [["Squat", 60, 6], ["Leg Press", 100, 10], ["Calf Raise", 40, 15]],
  ];
  const offsets = [20, 18, 16, 13, 11, 9, 6, 4, 2]; // days ago
  const out: Entry[] = [];
  const now = new Date();
  offsets.forEach((daysAgo, session) => {
    const week = Math.floor(session / 3);
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 18, 30).getTime();
    plan[session % 3].forEach(([exercise, weight, reps], i) => {
      const step = exercise === "Bicep Curl" ? 1 : exercise === "Leg Press" || exercise === "Deadlift" ? 5 : 2.5;
      for (let set = 0; set < 3; set++) {
        out.push({
          id: `${DEMO_PREFIX}${session}-${i}-${set}`,
          at: base + (i * 3 + set) * 180_000,
          exercise,
          weightKg: weight + week * step,
          reps: Math.max(reps - set, 3),
        });
      }
    });
  });
  write([...read().filter((e) => !e.id.startsWith(DEMO_PREFIX)), ...out]);
}
