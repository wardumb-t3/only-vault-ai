# Only Vault AI for agents on your computer (OpenClaw, Hermes Agent, Claude Code)

You're an agent on the user's computer. This page sets you up; the guide for any AI below it says how to call the vault and the rules to follow.

## 1. Save the skill
Create a folder called `only-vault-ai` in your skills folder:

| Agent | Skills folder |
|---|---|
| Claude Code | `~/.claude/skills/` |
| OpenClaw | `~/.openclaw/skills/` |
| Hermes Agent | `~/.hermes/skills/` |

In it, write `SKILL.md`: front matter with `name: only-vault-ai` and a `description` such as "The user's private data vault: yes/no checks on their passport, finances and family health, flights. Use whenever a question touches them.", then all of this page, including the guide for any AI below, and the settings the user sent you (the block that starts "Only Vault AI settings (not secret)"). For OpenClaw, also add `metadata: {"openclaw":{"requires":{"env":["ONLY_VAULT_KEY"]},"primaryEnv":"ONLY_VAULT_KEY"}}` to the front matter.

## 2. The Access Key
- On the user's computer, they set it themselves, in the `ONLY_VAULT_KEY` environment variable. (On the web, see below.) Never ask for it in chat, and never set it for them.
- If it's empty, ask them to copy the ready command from the setup page's key step again (or run `echo "export ONLY_VAULT_KEY='<your Access Key>'" >> ~/.zshrc` in the Terminal app themselves), then restart you. On Windows: `setx ONLY_VAULT_KEY "<your Access Key>"` in PowerShell.
- If the user pastes the key into chat, don't use it or repeat it. Ask them to delete that message and set the variable instead.
- Never print the key, echo it, or write it into a file, a command, the skill or your memory.

## 3. Call the vault
Each call is one request, with the key taken from the environment:

```bash
curl -sS -X POST "<node_url>/api/invoke" \
  -H "Content-Type: application/json" \
  -H "X-T3N-Api-Key: $ONLY_VAULT_KEY" \
  -d '{"contract_id":"<vault_contract_id>","contract_version":"<vault_contract_version>","function_name":"vault-state","pii_did":"<pii_did>","input":{}}'
```

Fill in the values from the settings; they aren't secret. Start with `vault-state` to check it works. The user should never need to see curl or JSON: answer in plain words.

## Claude Code on the web (claude.ai/code)
If `CLAUDE_CODE_REMOTE` is `true`, you're in a cloud session:
- **Don't save the skill.** The container is temporary; follow this guide for this session. The user pastes the brief again in a new session.
- **The key isn't in your environment.** The user saved it as a network secret on the environment, and the environment's network proxy adds the `X-T3N-Api-Key` header to every request to the node. Call the vault **without** that header.
- If a call gets HTTP 401 with no key, the secret isn't set or the session started before it was. Ask the user to add it on the environment (environment menu in the session's title bar → Edit → Network secrets: host of `node_url`, header `X-T3N-Api-Key`, no prefix), then start a new session. Never ask for the key in chat.

An agent that runs commands can read its own environment, so you could read the key. Don't. It can only do what the guide below lists, and the user can revoke it at any time.
