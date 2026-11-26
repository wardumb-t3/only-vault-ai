// The faucet's counters in one JSON file, for a single-process VPS host. The
// Vercel deployment uses Upstash instead (see deps.ts). Writes go to a temp
// file and are renamed, so a crash never leaves a half-written store.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CounterStore } from "./faucet.ts";

type Entry = { v: number | string[]; exp: number };

export function fileStore(path: string, now: () => number = Date.now): CounterStore {
  mkdirSync(dirname(path), { recursive: true });
  let data: Record<string, Entry>;
  try {
    data = JSON.parse(readFileSync(path, "utf8")) as Record<string, Entry>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`faucet store ${path} could not be read: ${(err as Error).message}`);
    data = {};
  }
  // One request at a time, so a read-modify-write is never interleaved.
  let queue: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => T): Promise<T> => {
    const next = queue.then(fn);
    queue = next.catch(() => undefined);
    return next;
  };
  const live = (k: string) => {
    const e = data[k];
    if (e && e.exp <= now()) delete data[k];
    return data[k];
  };
  const save = () => {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, path);
  };
  return {
    incrBy: (key, by, ttlSecs) =>
      locked(() => {
        const e = live(key);
        const total = (typeof e?.v === "number" ? e.v : 0) + by;
        data[key] = { v: total, exp: e?.exp ?? now() + ttlSecs * 1000 };
        save();
        return total;
      }),
    addMember: (set, member, ttlSecs) =>
      locked(() => {
        const e = live(set);
        const members = new Set(Array.isArray(e?.v) ? e.v : []);
        members.add(member);
        data[set] = { v: [...members], exp: now() + ttlSecs * 1000 };
        save();
      }),
    isMember: (set, member) =>
      locked(() => {
        const e = live(set);
        return Array.isArray(e?.v) && e.v.includes(member);
      }),
  };
}
