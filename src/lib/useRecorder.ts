"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const MAX_MS = 15_000;

/**
 * One-tap voice capture. Recording stops by itself about a second after the
 * lifter stops talking, so nobody has to tap twice with a barbell in reach.
 * A second tap still stops it, and there is a hard cap for noisy rooms.
 */
export function useRecorder(onAudio: (blob: Blob) => void, onError: (message: string) => void) {
  const [recording, setRecording] = useState(false);
  const callbacks = useRef({ onAudio, onError });
  useEffect(() => {
    callbacks.current = { onAudio, onError };
  });
  const recorder = useRef<MediaRecorder | null>(null);
  const cleanup = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const start = useCallback(async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      callbacks.current.onError("Microphone access is blocked. Allow it in the browser, or type your set below.");
      return;
    }
    const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };

    // Watch the loudness: learn the room for a moment, then stop after speech followed by quiet.
    const audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 1024;
    audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const startedAt = performance.now();
    let floor = 0;
    let floorCount = 0;
    let heardSpeech = false;
    let lastLoud = startedAt;
    const watcher = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += ((v - 128) / 128) ** 2;
      const level = Math.sqrt(sum / samples.length);
      const elapsed = performance.now() - startedAt;
      if (elapsed < 300) {
        floor = (floor * floorCount + level) / ++floorCount;
        return;
      }
      const threshold = Math.min(Math.max(0.025, floor * 3), 0.12);
      if (level > threshold) {
        heardSpeech = true;
        lastLoud = performance.now();
      }
      if ((heardSpeech && elapsed > 1500 && performance.now() - lastLoud > 1400) || elapsed > MAX_MS) stop();
    }, 80);

    cleanup.current = () => {
      clearInterval(watcher);
      audio.close().catch(() => {});
      stream.getTracks().forEach((t) => t.stop());
    };
    rec.onstop = () => {
      cleanup.current?.();
      cleanup.current = null;
      setRecording(false);
      const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
      if (blob.size < 800) callbacks.current.onError("That was too short. Tap, then speak.");
      else callbacks.current.onAudio(blob);
    };
    rec.start();
    recorder.current = rec;
    setRecording(true);
  }, [stop]);

  useEffect(() => () => cleanup.current?.(), []);

  return { recording, start, stop };
}
