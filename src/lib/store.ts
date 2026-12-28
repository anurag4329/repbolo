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
          // Overhead Press is stuck on purpose, so the sample shows what a stalled lift looks like.
          weightKg: exercise === "Overhead Press" ? weight : weight + week * step,
          reps: Math.max(reps - set, 3),
        });
      }
    });
  });
  write([...read().filter((e) => !e.id.startsWith(DEMO_PREFIX)), ...out]);
}

// ---- Settings and the client's clock ----

const GOAL_KEY = "repbolo.goal.v1";
let goalCache: number | null = null;

function readGoal(): number {
  if (goalCache != null) return goalCache;
  try {
    const n = Number(localStorage.getItem(GOAL_KEY));
    goalCache = n >= 1 && n <= 7 ? n : 3;
  } catch {
    goalCache = 3;
  }
  return goalCache;
}

/** How many sessions a week the lifter is aiming for. */
export function useGoal(): number {
  return useSyncExternalStore(subscribe, readGoal, () => 3);
}

export function setGoal(n: number) {
  goalCache = Math.min(Math.max(Math.round(n), 1), 7);
  try {
    localStorage.setItem(GOAL_KEY, String(goalCache));
  } catch {
    // Keep it in memory.
  }
  listeners.forEach((l) => l());
}

let clientDay: string | null = null;
const never = () => () => {};

/** Today's date as the browser sees it; null while the page is still being rendered on the server. */
export function useToday(): string | null {
  return useSyncExternalStore(
    never,
    () => {
      if (!clientDay) {
        const d = new Date();
        clientDay = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      }
      return clientDay;
    },
    () => null,
  );
}

// ---- A plan read from the lifter's own chart, which replaces the automatic one ----

import type { Plan } from "./coach";

const PLAN_KEY = "repbolo.chartplan.v1";
let planCache: Plan | null | undefined;

function readChartPlan(): Plan | null {
  if (planCache !== undefined) return planCache;
  try {
    const raw = localStorage.getItem(PLAN_KEY);
    planCache = raw ? (JSON.parse(raw) as Plan) : null;
  } catch {
    planCache = null;
  }
  return planCache;
}

export function useChartPlan(): Plan | null {
  return useSyncExternalStore(subscribe, readChartPlan, () => null);
}

export function setChartPlan(plan: Plan | null) {
  planCache = plan;
  try {
    if (plan) localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
    else localStorage.removeItem(PLAN_KEY);
  } catch {
    // Keep it in memory.
  }
  listeners.forEach((l) => l());
}

// ---- Spoken training notes, one per day ----

export type Note = { text: string; summary: string | null; energy: number | null; sore: string[]; at: number };

const NOTES_KEY = "repbolo.notes.v1";
const NO_NOTES: Record<string, Note> = {};
let notesCache: Record<string, Note> | null = null;

function readNotes(): Record<string, Note> {
  if (notesCache) return notesCache;
  try {
    const raw = localStorage.getItem(NOTES_KEY);
    notesCache = raw ? (JSON.parse(raw) as Record<string, Note>) : NO_NOTES;
  } catch {
    notesCache = NO_NOTES;
  }
  return notesCache;
}

export function useNotes(): Record<string, Note> {
  return useSyncExternalStore(subscribe, readNotes, () => NO_NOTES);
}

export function setNote(day: string, note: Note | null) {
  const next = { ...readNotes() };
  if (note) next[day] = note;
  else delete next[day];
  notesCache = next;
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(next));
  } catch {
    // Keep it in memory.
  }
  listeners.forEach((l) => l());
}

// ---- The voice the coach speaks in: a short clip recorded by the lifter, kept in this browser ----

export type CoachVoice = { wav: string; name: string; seconds: number }; // wav: base64, 16 kHz mono

const VOICE_KEY = "repbolo.voice.v1";
let voiceCache: CoachVoice | null | undefined;

function readVoice(): CoachVoice | null {
  if (voiceCache !== undefined) return voiceCache;
  try {
    const raw = localStorage.getItem(VOICE_KEY);
    voiceCache = raw ? (JSON.parse(raw) as CoachVoice) : null;
  } catch {
    voiceCache = null;
  }
  return voiceCache;
}

export function useVoice(): CoachVoice | null {
  return useSyncExternalStore(subscribe, readVoice, () => null);
}

export function currentVoice(): CoachVoice | null {
  return readVoice();
}

export function setVoice(voice: CoachVoice | null) {
  voiceCache = voice;
  try {
    if (voice) localStorage.setItem(VOICE_KEY, JSON.stringify(voice));
    else localStorage.removeItem(VOICE_KEY);
  } catch {
    // Too big for storage: it still works until the page is closed.
  }
  listeners.forEach((l) => l());
}
