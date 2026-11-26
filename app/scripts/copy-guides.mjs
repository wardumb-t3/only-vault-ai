// Copies the AI guides from ../integrations into public/guides, so the page
// serves them at /guides/*.md for an AI to read from one link.
import { copyFileSync, mkdirSync } from "node:fs";

const out = new URL("../public/guides/", import.meta.url);
mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ["../../integrations/minds/skill.md", "minds-skill.md"],
  ["../../integrations/muse/guide.md", "muse.md"],
  ["../../integrations/any-ai/guide.md", "any-ai.md"],
]) copyFileSync(new URL(from, import.meta.url), new URL(to, out));
