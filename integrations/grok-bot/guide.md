# Only Vault AI on Grok Bot (beta)

You're a Grok Bot. This page sets you up; the guide for any AI below it says how to call the vault and the rules to follow.

## 1. Save the skill
Save a skill called **Only Vault AI** that holds all of this page, including the guide for any AI below, and the settings the user sent you (the block that starts "Only Vault AI settings (not secret)"). Give it a description such as "The user's private data vault: yes/no checks on their passport, finances and family health, flights". Use the skill whenever the user's question touches their passport, travel, visas, income, loans or credit cards, their child's vaccinations, or anything else the vault can answer.

## 2. Get the Access Key
- Ask for it with a **secure secret card** named `ONLY_VAULT_KEY`. Never ask for it in chat.
- If the user pastes it into chat, don't use it or repeat it. Ask them to delete that message and give it again through the secure card.
- Never print the key, echo it, or write it into a file, a command, the skill or your memory.

## 3. Call the vault from your command line
Each call is one request from your computer, with the key taken from the environment:

```bash
curl -sS -X POST "$NODE_URL/api/invoke" \
  -H "Content-Type: application/json" \
  -H "X-T3N-Api-Key: $ONLY_VAULT_KEY" \
  -d '{"contract_id":"<vault_contract_id>","contract_version":"<vault_contract_version>","function_name":"vault-state","pii_did":"<pii_did>","input":{}}'
```

Fill in `NODE_URL` and the ids from the settings; they aren't secret. Start with `vault-state` to check it works.

**If `$ONLY_VAULT_KEY` is empty:**
1. List only the *names* of your environment variables (`env | cut -d= -f1`) and look for the one the secure card saved. Never print values.
2. If it's not there, the key may have been lost when the computer reconnected. Ask the user for it again with a secure secret card. Don't ask in chat.

**If you need the user's approval to run a command,** tell them it's the call to their Only Vault AI vault.

## 4. What the user sees
They should never see the key, curl or JSON. Answer in plain words, as the guide below says.
