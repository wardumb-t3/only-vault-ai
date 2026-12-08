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

## Everyone else (Claude Code, Codex, Hermes Agent and others)

The skill follows the open Agent Skills format, so it installs straight from this public repo:

```bash
npx skills add wardumb-t3/only-vault-ai
```

Hermes Agent has no official publishing flow for its skills hub yet; its users can install with the command above or copy the folder into `~/.hermes/skills/`.
