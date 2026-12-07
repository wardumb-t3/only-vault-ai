# Running Only Vault AI on your VPS

One Node process serves the setup page and relays `/t3/*` to the Terminal 3 testnet node. Caddy puts HTTPS in front of it.

**The server holds no secrets.** Users fund their AIs' keys from their own Terminal 3 accounts, in their own browsers. Your operator key is used once, by the setup script, to register the contract and seal the sample personas.

You need **Node 22.18 or later** (`node -v`; it runs the TypeScript directly) and Caddy. No Rust: the contract build is committed in `setup/`, with its sha256 in `setup/only_vault_ai.wasm.sha256`.

Pick a hostname. Without a domain, use sslip.io: `vault.<your-ip-with-dashes>.sslip.io`. These steps write it as `vault.example.com`.

## 1. Create the Minds OAuth client (optional)

Only needed for "Sign in with Minds" on the page. Without it, Minds users paste the settings into their Mind instead. In the Minds Builder console, create an OAuth client:
- **Redirect URI:** `https://vault.example.com/`, with the trailing slash. Add `http://localhost:5173/` too if you want to test locally.
- **Authorised origin:** `https://vault.example.com`, with **no** trailing slash (for local testing, `http://localhost:5173`). Minds compares it exactly with the browser's `Origin` header; a trailing slash makes sign-in fail with "Origin is not authorized for this client".
- **Scopes:** `minds:list`, `minds:apps:equip`, `minds:skills:equip`, `conversations:create`, `messaging:send`

Note the **client ID**. It isn't secret.

## 2. Copy the code to the VPS

```bash
sudo useradd --system --no-create-home onlyvault 2>/dev/null; T=$(mktemp -d) && sudo git clone --depth 1 https://github.com/wardumb-t3/only-vault-ai "$T/repo" && sudo rm -rf /opt/only-vault-ai && sudo cp -r "$T/repo" /opt/only-vault-ai && sudo rm -rf "$T"
```

## 3. Register the contract and write the page config (once)

Your operator key is a Terminal 3 testnet key with enough credits to register the contract (get one at the claim page). It goes into a root-only file, never into the repo or a chat.

```bash
cd /opt/only-vault-ai/setup && sudo npm ci && sudo install -m 600 /dev/null .env && sudo nano .env
```

Put in `T3N_API_KEY=<operator key>`. Then run the setup. To offer flights, point `--flight-config` at the muse-vault config (a file on this machine, or its URL). Leave out `--minds-client-id` if you skipped step 1.

```bash
sudo npm run operator -- --base-url https://vault.example.com --minds-client-id <client id> --flight-config /opt/muse-vault/server/public/muse-vault.json
```

It prints the contract's sha256, registers `only-vault-ai`, seals the four sample personas, and writes `../app/public/only-vault.json`. Keep `setup/.env`: re-running setup needs `ONLY_VAULT_AI_CONTRACT_ID` from it.

## 4. Build the page

```bash
cd /opt/only-vault-ai/app && sudo npm ci && sudo npm run build
```

## 5. Start it

```bash
sudo cp /opt/only-vault-ai/app/deploy/only-vault-ai.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now only-vault-ai
```

It listens on `127.0.0.1:3300`. Check nothing else uses that port:

```bash
sudo ss -ltnp | grep ':3300 '
```

Add the block from [`Caddyfile`](Caddyfile) to `/etc/caddy/Caddyfile`, with your hostname, then reload Caddy:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

## 6. Check it

```bash
curl -s https://vault.example.com/only-vault.json
```

This should show **your** `vault.contract_id`, ending `:only-vault-ai`.

```bash
curl -s https://vault.example.com/guides/minds-skill.md | head -1
```

This should print the skill's title. Then open `https://vault.example.com/` in a browser. You should see "Use your favourite AI with your private data".

Logs: `journalctl -u only-vault-ai -f`.

## Counts

The page counts how many visitors reach each step, per AI and per `?from=` tag, per day. Nothing else is kept: no ids, IP addresses or cookies. The counts live in `/var/lib/only-vault-ai/events.json` and are readable only from the VPS itself:

```bash
curl -s http://127.0.0.1:3300/api/stats
```

Steps: `view`, `pick` (chose an AI and pressed Next), `signin`, `connected`, `kit` (downloaded the AI's files), `manage`, `soon` (picked a coming-soon AI) and `notify` (pressed "I want this").

## The launch priority list

People who say yes to their AI's launch offer, or press **I want this launched** while signed in, are kept in the contract's `launch` map. Only the operator can read it:

```bash
cd /opt/only-vault-ai/setup && sudo npm run operator -- --launch-interest
```

It prints the totals by AI and by kind of data, and each account on the list.

## The n8n template

The build writes the generic n8n workflow, for the n8n Creator Hub, to `https://vault.example.com/templates/n8n.json`. It points people to the setup page for their own pre-filled copy.

## After publishing on Minds

If you publish the Minds app and skill on the Bazaar, re-run step 3's operator command with `--app-id <app id> --skill-id <skill id>`, then rebuild and restart, so the page equips both for users:

```bash
cd /opt/only-vault-ai/app && sudo npm run build && sudo systemctl restart only-vault-ai
```

## Updating

Step 2 replaces `/opt/only-vault-ai`, so save the setup's `.env` first:

```bash
sudo cp /opt/only-vault-ai/setup/.env /root/only-vault-ai-setup.env
```

Repeat step 2, then put it back:

```bash
sudo install -m 600 /root/only-vault-ai-setup.env /opt/only-vault-ai/setup/.env
```

Then repeat steps 3 and 4 and restart. Step 3 is quick when the contract hasn't changed: it reuses the registration and rewrites the page config.

```bash
sudo systemctl restart only-vault-ai
```

## A Minds-only page

The same code serves a page that offers Minds alone: run the operator with `--ais minds`. Each page has its own copy of the code, `.env`, port and hostname. Pages that share an operator `.env` share the contract, so a user's vault is the same on both. The Minds OAuth client must list this page's address as a redirect URI and authorised origin.

```bash
sudo npm run operator -- --base-url https://minds.example.com --minds-client-id <client id> --ais minds
```
