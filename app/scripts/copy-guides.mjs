// Copies the AI guides from ../integrations into public/guides, so the page
// serves them at /guides/*.md for an AI to read from one link.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = new URL("../public/guides/", import.meta.url);
mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ["../../integrations/minds/skill.md", "minds-skill.md"],
  ["../../integrations/muse/guide.md", "muse.md"],
  ["../../integrations/any-ai/guide.md", "any-ai.md"],
  ["../../integrations/n8n/guide.md", "n8n.md"],
  ["../../integrations/chatgpt/guide.md", "chatgpt.md"],
]) copyFileSync(new URL(from, import.meta.url), new URL(to, out));

// Skill-based AIs read their setup on top of the any-AI guide, so the calls and rules have one source.
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const anyAi = read("../../integrations/any-ai/guide.md");
for (const [dir, to] of [["grok-bot", "grok-bot.md"], ["local-agent", "local-agent.md"]]) {
  writeFileSync(new URL(to, out), `${read(`../../integrations/${dir}/guide.md`).trimEnd()}\n\n---\n\n${anyAi}`);
}
