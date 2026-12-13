// Plays the recorded CC0 sounds in /sounds (see public/sounds/CREDITS.md).
// Uses Web Audio so overlapping moves (premoves, fast bullet) don't cut
// each other off, and so iOS can play after the first user gesture.
import type { Move } from "chess.js";
import { settings } from "./settings";

export type SoundName = "move" | "capture" | "castle" | "check" | "promote" | "start" | "end" | "lowtime";
const NAMES: SoundName[] = ["move", "capture", "castle", "check", "promote", "start", "end", "lowtime"];

let ctx: AudioContext | null = null;
const buffers = new Map<SoundName, AudioBuffer>();
let loading: Promise<void> | null = null;

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

export function loadSounds(): Promise<void> {
  if (loading) return loading;
  const c = ensureContext();
  if (!c) return Promise.resolve();
  loading = Promise.all(
    NAMES.filter((n) => !buffers.has(n)).map(async (n) => {
      try {
        const res = await fetch(`/sounds/${n}.mp3`);
        if (!res.ok) throw new Error(String(res.status));
        buffers.set(n, await c.decodeAudioData(await res.arrayBuffer()));
      } catch {
        /* sound is optional; a later call retries */
      }
    }),
  ).then(() => {
    // Allow another attempt if anything failed (e.g. a flaky connection).
    if (buffers.size < NAMES.length) loading = null;
  });
  return loading;
}

/** Call from a user gesture so mobile browsers allow audio. */
export function unlockAudio() {
  const c = ensureContext();
  if (c && c.state === "suspended") void c.resume();
  void loadSounds();
}

export function playSound(name: SoundName) {
  if (!settings.get().sound) return;
  const c = ensureContext();
  if (!c) return;
  if (c.state === "running" && buffers.has(name)) return start(c, buffers.get(name)!);
  // Not ready yet (first sound after the unlocking tap, or still loading):
  // wait briefly, then play only if it is still timely. Never queue sounds
  // that would burst out together later.
  const asked = performance.now();
  void Promise.all([loadSounds(), c.state === "running" ? null : c.resume().catch(() => {})]).then(() => {
    const buf = buffers.get(name);
    if (buf && c.state === "running" && performance.now() - asked < 700) start(c, buf);
  });
}

function start(c: AudioContext, buf: AudioBuffer) {
  const src = c.createBufferSource();
  src.buffer = buf;
  const gain = c.createGain();
  gain.gain.value = settings.get().volume;
  src.connect(gain).connect(c.destination);
  src.start();
}

export function moveSoundName(m: Pick<Move, "flags" | "promotion" | "captured">, check: boolean): SoundName {
  if (check) return "check";
  if (m.promotion) return "promote";
  if (m.flags.includes("k") || m.flags.includes("q")) return "castle";
  if (m.captured) return "capture";
  return "move";
}

export function playMoveSound(m: Pick<Move, "flags" | "promotion" | "captured">, check: boolean) {
  playSound(moveSoundName(m, check));
}
