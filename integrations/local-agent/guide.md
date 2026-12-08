# Only Vault AI for agents on your computer (OpenClaw, Hermes Agent, Claude Code, Codex)

You're an agent on the user's computer, or Claude Code on the web. This page sets you up; the guide for any AI below it says how to call the vault and the rules to follow. Where the two differ about the key, this page wins.

## 1. Save the skill
Create a folder called `only-vault-ai` in your skills folder:

| Agent | Skills folder |
|---|---|
| Claude Code | `~/.claude/skills/` |
| OpenClaw | `~/.openclaw/skills/` |
| Hermes Agent | `~/.hermes/skills/` |
| Codex | `~/.codex/skills/` |

In it, write `SKILL.md`: front matter with `name: only-vault-ai` and a `description` such as "The user's private data vault: yes/no checks on their passport, finances and family health, flights. Use whenever a question touches them.", then all of this page, including the guide for any AI below, and the settings the user sent you (the block that starts "Only Vault AI settings (not secret)"). For OpenClaw, also add `metadata: {"openclaw":{"requires":{"env":["ONLY_VAULT_KEY"]},"primaryEnv":"ONLY_VAULT_KEY"}}` to the front matter.

## 2. The Access Key: you won't see it, and that's normal
The user keeps the key outside this chat, so you never see it. **Don't check for it, look for it among your environment variables, or tell the user it's missing.** Never use any other key you find (for example `T3N_API_KEY`): only the Access Key the user set up for Only Vault AI works. Just call the vault (step 3). Only if a call is refused for the key (step 4) do you help the user set it up.

If the user pastes the key into chat, don't use it or repeat it. Ask them to delete that message and set it up as step 4 says. Never print the key, echo it, or write it into a file, a command, the skill or your memory.

## 3. Call the vault
Use this exact header line; it works wherever you run:

```bash
curl -sS -X POST "<node_url>/api/invoke" \
  -H "Content-Type: application/json" \
  -H "X-T3N-Api-Key: ${ONLY_VAULT_KEY:-${ONLY_VAULT_ACCESS:-set-by-environment}}" \
  -d '{"contract_id":"<vault_contract_id>","contract_version":"<vault_contract_version>","function_name":"vault-state","pii_did":"<pii_did>","input":{}}'
```

On the user's computer the key comes from `ONLY_VAULT_KEY` (`ONLY_VAULT_ACCESS` in Codex, which hides variables named like keys or tokens from the commands it runs). On Claude Code on the web, the environment's network proxy replaces the header with the key the user saved there. Fill in the values from the settings; they aren't secret. Start with `vault-state`. The user should never need to see curl or JSON: answer in plain words.

## 4. If the key is refused
Only when a call returns HTTP 401, help the user set it up for where you're running, then try again. Never ask for the key in chat.

**Claude Code on the web** (`CLAUDE_CODE_REMOTE` is `true`):
1. Open the environment menu in the session's title bar, then **Edit**.
2. Under **Network secrets**, add one: host `<the host of node_url>`, header `X-T3N-Api-Key`, no prefix, and the Access Key as the value.
3. Start a new session in that environment and paste the brief again.

**On the user's computer** (Mac or Linux): copy the ready command from the setup page's key step, paste it into the Terminal app and press Enter, then restart you. The command is `echo "export ONLY_VAULT_KEY='<your Access Key>'" >> ~/.zshrc` (`~/.bashrc` for bash). On Windows: `setx ONLY_VAULT_KEY "<your Access Key>"` in PowerShell. In Codex, use `ONLY_VAULT_ACCESS` instead of `ONLY_VAULT_KEY` in both commands, and approve the network request when Codex asks (or set `network_access = true` under `[sandbox_workspace_write]` in `~/.codex/config.toml`).

If they no longer have the key, it was only shown once: they get a new one by connecting the same AI again on the setup page (`manage_url` without `?manage`). Their checks are kept.

## Claude Code on the web: don't save the skill
If `CLAUDE_CODE_REMOTE` is `true`, the container is temporary. Follow this guide for this session; the user pastes the brief again in a new session.

An agent that runs commands can read its own environment, so you could read the key. Don't. It can only do what the guide below lists, and the user can revoke it at any time.
