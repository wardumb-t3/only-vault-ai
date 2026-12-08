# Launch posts

Drafts. Every post says it's a testnet preview with sample data. Post from a personal account, answer every comment in the first two hours, and don't cross-post the same day: space them a day or two apart.

Links:
- Setup page: https://onlyvault.72-60-43-195.sslip.io
- Source: https://github.com/wardumb-t3/only-vault-ai

---

## r/openclaw

**Title:** I made a skill that lets OpenClaw check my passport without ever seeing it

My agent kept needing private stuff: "is my passport valid for this trip?", "can I afford this?", "is my kid's vaccination up to date?". I didn't want any of it in the agent's context or memory.

So the data sits in a sealed vault (a Terminal 3 TEE), and the skill only asks yes/no questions I approved first. OpenClaw gets "yes, valid until after your return", never the passport number. It can also hold a flight with my passport details without seeing them.

- Install: `clawhub install only-vault-ai` (Hermes Agent: `hermes skills install clawhub/only-vault-ai`), then the setup page gives you the key command
- Key stays in an env var, never in chat
- Each check is approved by you, and you can revoke the key any time

**Testnet preview, sample personas only: please don't put real data in it.** I'd love feedback on whether the yes/no model is useful or too limiting.

---

## r/ClaudeAI

**Title:** A Claude Code skill that answers questions about my private documents without Claude seeing them

Built this as a skill for Claude Code (works on the web too, via the environment's network secrets).

The idea: instead of pasting a passport or bank statement into the chat, the documents sit in a confidential-computing vault. Claude can only ask questions you've approved, like "is this passport valid on Nov 12?" or "is monthly income above X?", and gets yes/no back. Nothing personal lands in the context window, so nothing can leak from it.

Setup takes about two minutes: pick Claude Code on the page, choose a sample persona, paste the brief.

**It's a testnet preview with sample data only.** Curious what checks you'd want.

---

## r/LocalLLaMA

**Title:** Keeping personal data out of the context window entirely: yes/no checks against a TEE vault

Most "privacy" for agents is about where the model runs. This is about what the model sees at all.

The agent (OpenClaw, Hermes Agent, Claude Code, Codex, anything that can curl) never receives the data. It calls a contract running in a TEE that holds the documents and returns only the answer to a check the user pre-approved: `holds: true/false` plus a reason. The contract decides what can be asked; the model can propose new checks, but they stay pending until the user approves them.

Works the same with a local model: the agent just needs to make one HTTP call.

**Testnet, sample personas only.** Code is open: happy to go into the trust model, what the TEE attests to, and where it's weak.

---

## r/codex

**Title:** Only Vault AI skill for Codex: private-data checks without the data

A skill for Codex that answers questions about your private documents (passport, finances, family health) without Codex ever seeing them. It asks a sealed vault yes/no questions you approved.

One Codex-specific note: network is off in workspace-write by default, so set `network_access = true` under `[sandbox_workspace_write]` in `~/.codex/config.toml`.

Install: `npx skills add wardumb-t3/only-vault-ai`. **Testnet preview with sample data only.**

---

## Show HN

**Title:** Show HN: Only Vault AI – let your agent check your passport without seeing it

Agents increasingly need personal data to be useful (book a flight, check eligibility, budget), and the default today is pasting it into the chat, where it ends up in logs, memory and training pipelines.

Only Vault AI keeps the documents in a Terminal 3 vault running in a TEE. The agent gets a key that can only run checks the user approved, each returning yes/no with a short reason. For travel, it can hold a flight using the passport details server side.

It works as a skill for OpenClaw, Hermes Agent, Claude Code and Codex, as a custom GPT, and as an n8n workflow.

Install: `clawhub install only-vault-ai` (OpenClaw), `hermes skills install clawhub/only-vault-ai` (Hermes Agent) or `npx skills add wardumb-t3/only-vault-ai` (Claude Code, Codex).

This is a **testnet preview with sample personas**: no real data, please. The setup page and source are open. I'd especially like criticism of the trust model.

https://onlyvault.72-60-43-195.sslip.io
