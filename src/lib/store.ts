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
