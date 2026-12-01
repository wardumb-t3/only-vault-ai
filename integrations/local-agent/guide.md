# Only Vault AI for agents on your computer (OpenClaw, Hermes Agent, Claude Code)

Give an agent on your computer yes/no answers about your private data (age, nationality, passport validity) without it ever seeing the data. It's sealed in your own Terminal 3 vault, inside a hardware enclave.

## 1. Get the skill and key

On the setup page, choose your agent and finish the steps. Step 5 gives you:
- **only-vault-ai-skill.zip**: a skill folder with your settings filled in (`SKILL.md`, `settings.json` and a small call script in Python and Node);
- **the key**, shown once. Copy it with the **Copy key** button.

## 2. Put the skill where your agent looks

Unzip it so you get an `only-vault-ai` folder, then move that folder into your agent's skills folder:

| Agent | Skills folder (usual location) |
|---|---|
| Claude Code | `~/.claude/skills/` (or `.claude/skills/` inside a project) |
| OpenClaw | `~/.openclaw/skills/` (or `skills/` in your workspace) |
| Hermes Agent | `~/.hermes/skills/` |

If your version uses a different folder, its docs say where skills go. The skill uses the common `SKILL.md` format.

## 3. Give it the key

The script reads the key from the `ONLY_VAULT_KEY` environment variable. Never paste it into the chat.

- **Claude Code and Hermes:** add `export ONLY_VAULT_KEY='<your key>'` to your shell profile (`~/.zshrc` or `~/.bashrc`), or for Hermes to `~/.hermes/.env` as `ONLY_VAULT_KEY=<your key>`. Then restart the agent.
- **OpenClaw:** in `~/.openclaw/openclaw.json`, set the skill's key:
  ```json
  { "skills": { "entries": { "only-vault-ai": { "apiKey": "<your key>" } } } }
  ```

Check it works, from a terminal:

```bash
python3 ~/.claude/skills/only-vault-ai/scripts/vault.py vault-state
```

(Use your agent's skills folder in the path.) You should see your checks, as JSON.

## 4. Try it

Ask your agent: **"Use Only Vault AI: am I over 18?"**

## What the key can do

Only run the checks you approved, suggest new ones for you to approve, and, if you turned flights on, hold flights you still have to pay for. Approve suggested checks, top the key up or disconnect it at the manage page (`manage_url` in `settings.json`).

## Honest limits

- An agent that can run commands on your computer can read its own environment, so it could read the key. The key can only do what's listed above, and you can revoke it at any time. Your data stays in the vault either way.
- The model sees yes/no answers and check names, never your data.
- Testnet: use a sample persona, not your real passport.
