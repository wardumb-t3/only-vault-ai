# Running Only Vault AI on your VPS

One Node process serves the page, relays `/t3/*` to the Terminal 3 testnet node, and runs the sandbox-credit faucet (`/api/agent`, `/api/topup`). Caddy puts HTTPS in front of it, the same way as the muse-vault pay server on the same machine.

You need: **Node 22.18 or later** (`node -v`; it runs the TypeScript directly) and Caddy. No Rust: the contract build is committed in `setup/` (its sha256 is in `setup/only_vault_ai.wasm.sha256`).

Pick a hostname. Without a domain, use sslip.io: `vault.<your-ip-with-dashes>.sslip.io`. These steps write it as `vault.example.com`.

## 1. Create the Minds OAuth client (optional)

Only needed for "Sign in with Minds" on the page. Without it, Minds users paste the settings into their Mind instead. In the Minds Builder console, create an OAuth client:
- **Redirect URI:** `https://vault.example.com/` (with the trailing slash). Add `http://localhost:5173/` too if you want to test locally.
- **Authorised origin:** `https://vault.example.com`, with **no** trailing slash (for local testing, `http://localhost:5173`). Minds compares it exactly with the browser's `Origin` header, and a slash makes sign-in fail with "Origin is not authorized for this client".
- **Scopes:** `minds:list`, `minds:apps:equip`, `minds:skills:equip`, `conversations:create`, `messaging:send`

Note the **client ID**. It isn't secret.

## 2. Copy the code to the VPS

```bash
sudo useradd --system --no-create-home onlyvault 2>/dev/null; T=$(mktemp -d) && sudo git clone --depth 1 https://github.com/wardumb-t3/only-vault-ai "$T/repo" && sudo rm -rf /opt/only-vault-ai && sudo cp -r "$T/repo" /opt/only-vault-ai && sudo rm -rf "$T"
```


## 3. Register the contract and write the page config (once)

The operator key is your Terminal 3 testnet key, funded with credits for the faucet (about 5,000–10,000 for testing). It goes into a root-only file and never into the repo or a chat.

```bash
cd /opt/only-vault-ai/setup && sudo npm ci && sudo install -m 600 /dev/null .env && sudo nano .env
```

Put in `T3N_API_KEY=<operator key>`. Then run the setup. If muse-vault is on the same machine, point `--flight-config` at its config file; leave it out to test without flights.

```bash
sudo npm run operator -- --base-url https://vault.example.com --minds-client-id <client id> --flight-config /opt/muse-vault/server/public/muse-vault.json
```

Leave out `--minds-client-id` if you skipped step 1. It prints the contract's sha256, seals the five sample personas, prints the **faucet org DID** (also saved in `.env` as `FAUCET_ORG_DID`), and writes `../app/public/only-vault.json`. Keep `setup/.env`: re-running setup needs `VAULT_CONTRACT_ID` from it.

## 4. Build the page

```bash
cd /opt/only-vault-ai/app && sudo npm ci && sudo npm run build
```

## 5. The service's secrets

```bash
sudo install -m 600 /dev/null /etc/only-vault-ai.env && sudo nano /etc/only-vault-ai.env
```

Put in:
```
T3N_OPERATOR_KEY=<the same operator key>
T3N_ORG_DID=<faucet org DID from step 3>
FAUCET_HASH_SECRET=<output of: openssl rand -hex 32>
# Optional limits (defaults shown):
# FAUCET_AGENT_CREDITS=1000
# FAUCET_TOPUP_CREDITS=500
# FAUCET_MONTHLY_CAP=3000
# FAUCET_KEYS_PER_MIND=3
# FAUCET_KEYS_PER_IP=5
# FAUCET_DAILY_BUDGET=50000
```

Don't set `KV_REST_API_URL` here: without it, the faucet keeps its monthly counters in `/var/lib/only-vault-ai/faucet.json`.

## 6. Start it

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

## 7. Check it

```bash
curl -s https://vault.example.com/only-vault.json
```

This should show **your** `vault.contract_id` (ending `:only-vault-ai`).

```bash
curl -s -X POST https://vault.example.com/api/agent
```

This should answer `{"error":"harness is missing or malformed"}`. Then open `https://vault.example.com/` in a browser. You should see "Use your favourite AI with your private data".

Logs: `journalctl -u only-vault-ai -f`. Each request is one JSON line. Keys and tokens are never logged.

## After publishing the Bazaar app and skill

Re-run step 3's operator command, adding `--app-id <app id> --skill-id <skill id>`, then rebuild and restart, so the page equips both for users:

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
