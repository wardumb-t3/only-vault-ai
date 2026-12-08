# Publishing the skill

`only-vault-ai/SKILL.md` is the public, generic version of the skill: no user settings, no key. Each user gets their own settings and key from the setup page.

## ClawHub (OpenClaw)

```bash
npm i -g clawhub
```
```bash
clawhub login
```
```bash
clawhub skill publish ./skills/only-vault-ai --slug only-vault-ai --name "Only Vault AI" --version 1.0.0 --tags latest,privacy,vault --changelog "First release: testnet preview with sample personas"
```

Run these from the repo root. ClawHub scans new skills before listing them.

## Installing it

| Agent | Command |
|---|---|
| OpenClaw | `clawhub install only-vault-ai` |
| Hermes Agent, from ClawHub | `hermes skills install clawhub/only-vault-ai` |
| Hermes Agent, from GitHub | `hermes skills install wardumb-t3/only-vault-ai/skills/only-vault-ai` |
| Claude Code, Codex and others | `npx skills add wardumb-t3/only-vault-ai` |

Hermes Agent lists ClawHub skills in its own marketplace, so publishing to ClawHub covers Hermes too.

Without any installer, copy the folder into the agent's skills folder: `~/.claude/skills/` (Claude Code), `~/.agents/skills/` (Codex), `~/.hermes/skills/` (Hermes Agent) or `~/.openclaw/skills/` (OpenClaw).
