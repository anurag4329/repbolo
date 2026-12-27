"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const MAX_SPEECH_MS = 15_000; // one utterance; Saaras takes up to 30 seconds
const QUIET_MS = 1_400; // this much quiet after speech ends the utterance
const RECYCLE_MS = 4_000; // while waiting, restart the recording this often so little silence is sent
const PATIENCE_MS = 5 * 60_000; // hands-free gives up after this long without speech

export type RecorderState = "idle" | "waiting" | "recording";

type Run = {
  patient: boolean;
  discard: boolean;
  stop: () => void;
};

/**
 * Voice capture in two modes.
 *
 * start(): one tap. Recording stops by itself about a second after the lifter stops
 * talking, so nobody has to tap twice with a barbell in reach.
 *
 * listen(): hands-free. The microphone stays open and waits, through a whole set if
 * need be, and only sends audio once someone actually speaks. While it waits it keeps
 * restarting the recording, so what is sent starts at most a few seconds before the speech.
 */
export function useRecorder(
  onAudio: (blob: Blob, handsFree: boolean) => void,
  onError: (message: string) => void,
  onGaveUp?: () => void,
) {
  const [state, setState] = useState<RecorderState>("idle");
  const callbacks = useRef({ onAudio, onError, onGaveUp });
  useEffect(() => {
    callbacks.current = { onAudio, onError, onGaveUp };
  });
  const run = useRef<Run | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const keepStream = useRef(false);

  /** Let go of the microphone once hands-free is switched off. */
  const release = useCallback(() => {
    keepStream.current = false;
    if (!run.current) {
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    }
  }, []);

  /** Finish now: send what was said, or nothing if nobody spoke. */
  const stop = useCallback(() => run.current?.stop(), []);

  /** Stop without sending anything. */
  const cancel = useCallback(() => {
    if (!run.current) return;
    run.current.discard = true;
    run.current.stop();
  }, []);

  const begin = useCallback(async (patient: boolean) => {
    if (run.current) return;
    const me: Run = { patient, discard: false, stop: () => {} };
    me.stop = () => {
      me.discard = true; // stopped before the microphone opened
    };
    run.current = me; // claimed before the first await so two calls cannot both start
    if (patient) keepStream.current = true;

    let media = stream.current;
    if (!media || !media.active) {
      try {
        media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        run.current = null;
        callbacks.current.onError("Microphone access is blocked. Allow it in the browser, or type your set below.");
        if (patient) callbacks.current.onGaveUp?.();
        return;
      }
      stream.current = media;
    }
    const mic = media;
    if (me.discard) {
      run.current = null;
      if (!keepStream.current) {
        mic.getTracks().forEach((t) => t.stop());
        stream.current = null;
      }
      return;
    }

    const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
    const newRecorder = () => {
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(mic, mimeType ? { mimeType } : undefined);
      rec.ondataavailable = (ev) => {
        if (ev.data.size) chunks.push(ev.data);
      };
      rec.start();
      return { rec, chunks, startedAt: performance.now() };
    };
    let current = newRecorder();

    // Watch the loudness: learn the room, then act on speech followed by quiet.
    const audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 1024;
    audio.createMediaStreamSource(mic).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const startedAt = performance.now();
    let floor = 0;
    let floorCount = 0;
    let loudTicks = 0;
    let speechAt = 0; // when the utterance began; 0 while still waiting
    let lastLoud = startedAt;
    let finished = false;
    const timer: { id?: ReturnType<typeof setInterval> } = {};

    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(timer.id);
      audio.close().catch(() => {});
      const send = !me.discard && (speechAt > 0 || !patient);
      const { rec, chunks } = current;
      const done = () => {
        run.current = null;
        setState("idle");
        if (!keepStream.current) {
          mic.getTracks().forEach((t) => t.stop());
          stream.current = null;
        }
        if (!send) return;
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (blob.size >= 800) callbacks.current.onAudio(blob, patient);
        else if (!patient) callbacks.current.onError("That was too short. Tap, then speak.");
      };
      if (rec.state === "recording") {
        rec.onstop = done;
        rec.stop();
      } else done();
    };
    me.stop = finish;

    timer.id = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += ((v - 128) / 128) ** 2;
      const level = Math.sqrt(sum / samples.length);
      const now = performance.now();
      if (now - startedAt < 300) {
        floor = (floor * floorCount + level) / ++floorCount;
        return;
      }
      const threshold = Math.min(Math.max(0.025, floor * 3), 0.12);
      const loud = level > threshold;
      if (loud) lastLoud = now;
      // While waiting, keep following the room so music starting up does not count as speech for long.
      else if (patient && !speechAt) floor = floor * 0.97 + level * 0.03;

      if (!speechAt) {
        // One loud tick is a dropped plate; a few in a row is a voice.
        loudTicks = loud ? loudTicks + 1 : 0;
        if (loudTicks >= (patient ? 3 : 1)) {
          speechAt = now;
          setState("recording");
        } else if (patient) {
          if (now - startedAt > PATIENCE_MS) {
            me.discard = true;
            finish();
            callbacks.current.onGaveUp?.();
          } else if (now - current.startedAt > RECYCLE_MS && loudTicks === 0) {
            const old = current.rec;
            old.ondataavailable = null;
            if (old.state === "recording") old.stop();
            current = newRecorder();
          }
        } else if (now - startedAt > MAX_SPEECH_MS) finish();
        return;
      }
      if ((now - speechAt > 1100 && now - lastLoud > QUIET_MS) || now - speechAt > MAX_SPEECH_MS) finish();
    }, 80);

    setState(patient ? "waiting" : "recording");
  }, []);

  const start = useCallback(() => begin(false), [begin]);
  const listen = useCallback(() => begin(true), [begin]);

  useEffect(
    () => () => {
      keepStream.current = false;
      if (run.current) {
        run.current.discard = true;
        run.current.stop();
      }
      stream.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  return { state, recording: state === "recording", waiting: state === "waiting", start, listen, stop, cancel, release };
}
