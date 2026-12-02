// The setup page's anonymous funnel: one count per (day, step, AI, kind of data, source tag).
// No ids, IPs, user agents or cookies are kept, so it can't tell who did what,
// only how many got how far. Anyone can post a count, so treat it as a rough
// signal, not an audit.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EVENTS, eventAi, eventData, sourceTag } from "../src/flow.ts";

/** Stops junk posts from growing memory without bound: ~10 steps × 14 AIs × a few sources × days. */
const MAX_KEYS = 20_000;

export class Counter {
  private counts = new Map<string, number>();
  private dirty = false;
  private readonly file: string | null;

  constructor(file: string | null) {
    this.file = file;
  }

  static async open(dir: string | undefined): Promise<Counter> {
    if (!dir) return new Counter(null);
    await mkdir(dir, { recursive: true });
    const c = new Counter(join(dir, "events.json"));
    try {
      const saved = JSON.parse(await readFile(c.file!, "utf8")) as Record<string, number>;
      for (const [k, v] of Object.entries(saved)) if (Number.isSafeInteger(v)) c.counts.set(k, v);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    return c;
  }

  /** Counts one event from the page's JSON. Returns false for anything that isn't a known step. */
  add(raw: unknown, now = new Date()): boolean {
    const o = raw as { e?: unknown; ai?: unknown; data?: unknown; from?: unknown } | null;
    if (!o || typeof o.e !== "string" || !(EVENTS as readonly string[]).includes(o.e)) return false;
    const key = [now.toISOString().slice(0, 10), o.e, eventAi(o.ai), sourceTag(typeof o.from === "string" ? o.from : ""), eventData(o.data)].join("|");
    if (!this.counts.has(key) && this.counts.size >= MAX_KEYS) return false;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.dirty = true;
    return true;
  }

  /** Rows of { day, event, ai, data, from, count }, oldest first. Counts saved before `data` existed read as "-". */
  rows() {
    return [...this.counts]
      .map(([k, count]) => {
        const [day, event, ai, from, data = "-"] = k.split("|");
        return { day, event, ai, data, from, count };
      })
      .sort((a, b) => (a.day! + a.event).localeCompare(b.day! + b.event));
  }

  async flush(): Promise<void> {
    if (!this.file || !this.dirty) return;
    this.dirty = false;
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(this.counts)));
    await rename(tmp, this.file);
  }
}
