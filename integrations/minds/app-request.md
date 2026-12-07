# Building the Only Vault AI App on Minds

Paste the message in the box below into your own Mind, in Telegram or email. Your Mind builds the App, and you then check and publish it with the prompts after it. Publishing puts it in the Bazaar, so any Mind can equip it.

The App holds no secrets. Each user saves their own Only Vault AI Access Key in **My Connections → Only Vault AI**, and the platform passes it to the tools. No Mind ever holds the key.

---

```
Build me an App called "Only Vault AI" for the Bazaar. provider: onlyvault. REQUIRED: apiKey.

What it is: Only Vault AI, secured by Terminal 3. A user's private documents (passport, bills, bank statements, vaccination records) are sealed in their Terminal 3 vault. The App asks yes/no questions ("checks") the user approved, and holds flights with their passport, without the Mind ever seeing the data.

Connection: the user saves their Only Vault AI Access Key in My Connections under this App. It looks like t3n_key_ + 16 hex characters + "." + 48 hex characters. Send it only in the X-T3N-Api-Key header to https://cn-api.sg.testnet.t3n.terminal3.io, never anywhere else, never in a tool's output, never in chat or logs.

Every tool is the same HTTP call:
- POST https://cn-api.sg.testnet.t3n.terminal3.io/api/invoke
- Headers: Content-Type: application/json, X-T3N-Api-Key: <apiKey from the Connection>
- Body: {"contract_id": <contract_id>, "contract_version": <contract_version>, "function_name": <function>, "pii_did": <pii_did>, "input": <input>}
- Return the response body as a raw JSON string, and on an error the HTTP status plus the body.
Use the HTTP_Execute pass-through pattern, as Linear Connect does.

Every tool takes two inputs from the user's settings message (it starts "Only Vault AI settings (not secret)"): pii_did (string, the user's did:t3n:...) and contract_version (string: vault_contract_version for VAULT tools, flight_contract_version for FLIGHT tools). The contract_id is fixed per tool:
- VAULT = z:b95ea2519574daaccb34566c4d6c7bd92f0aa865:only-vault-ai
- FLIGHT = z:72ffa900201a07ce9814f86479d14d10578ba91c:muse-flight

Tools:
1. OnlyVault_State: contract VAULT, function "vault-state", input {}. Read. Returns { ready, on_file, checks: [{ name, purpose, status, takes, learns }], checks_left_today, source, about_the_user? }.
2. OnlyVault_RunCheck: contract VAULT, function "run-check", input { name } plus only what the check "takes": date ("YYYY-MM-DD"), countries (array of ISO codes, 10 or more), amount (number) and currency (e.g. "SGD"), days (number), schedule (array of { vaccine, dose, age_months }), vaccines (array of names). Read. Returns { check, holds: true/false/null, reason?, details?, source, checked_on, checks_left_today, launch_offer? }.
3. OnlyVault_ProposeCheck: contract VAULT, function "propose-check", input { name, purpose, all or any: [tests] }. WRITE operation - requires explicit user intent before execution. Returns { name, status: "pending", learns, next_step }.
4. OnlyVault_RequestLaunch: contract VAULT, function "request-launch", input { ai: "minds", answer: "yes" or "no" }. WRITE operation - only with the user's own yes or no. Returns { on_priority_list, already?, declined?, message }.
5. OnlyVault_SearchFlights: contract FLIGHT, function "search-offers", input { origin, destination (IATA codes), departure_date ("YYYY-MM-DD"), cabin_class: "economy", adult_count: 1 }. Read. Returns { offers: [{ id, total_amount, total_currency, holdable, payment_required_by, airline, departing_at, arriving_at, passenger_ids }] }.
6. OnlyVault_HoldFlight: contract FLIGHT, function "hold-offer", input { offer_id, passenger_id, total_amount, total_currency }. WRITE operation - requires explicit user intent before execution. Holds a seat (no payment). Returns { id, pnr, status, total_amount, total_currency, payment_required_by, ticketed, slices }.
7. OnlyVault_FlightStatus: contract FLIGHT, function "order-status", input { order_id }. Read. Same return as OnlyVault_HoldFlight.

Errors to pass back unchanged: 401 (key wrong, revoked or malformed), 403 with InsufficientCredit (the key is out of credits; top up on the manage page), other 403 (the user hasn't granted that function).
```

---

## Then, in the same chat

1. **Check it before publishing:**
   > Show me what this App can do, which host it calls, what it sends, and which tools write. Flag anything it should not touch.

   You should see:
   - the 7 tools;
   - one host only, `cn-api.sg.testnet.t3n.terminal3.io`;
   - the key only in the `X-T3N-Api-Key` header;
   - writes marked on ProposeCheck, RequestLaunch and HoldFlight.
2. **Connect your own key**, to try it: in Minds, open your profile, then **My Connections**, find **Only Vault AI**, paste an Access Key from the setup page, and press **Save Key**.
3. **Try it:**
   > Call OnlyVault_State with my settings.

   It should return `ready: true` and your checks.
4. **Publish it:**
   > Publish this App to the Bazaar as "Only Vault AI" so other Minds can equip it.
5. **Get the App's id** (`appId`), for the setup page. Either ask your Mind for it, or run this on any computer:
```bash
curl -s "https://api.build.hellominds.ai/v1/bazaar/apps?search=Only%20Vault" | python3 -c 'import json,sys; [print(a["appName"], a["appId"]) for a in json.load(sys.stdin)["items"]]'
```

## When the contract is upgraded

The App's tools take the contract versions from the user's settings, so a new contract version needs no App change. A new contract **id**, from a new operator, means updating the two ids above and republishing.
