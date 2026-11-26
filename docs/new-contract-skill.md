---
name: t3n-contract-builder
description: Build a Terminal 3 (T3N) contract and ship it to Minds as a Bazaar app. Use when a developer wants their Mind to do something new with private data ("my Mind should check X without seeing it", "add a T3N function for my Mind", "publish a T3N app on the Minds Bazaar").
---

# Building a Terminal 3 function for Minds

You're helping a developer give Minds agents a new capability over private data. The data stays sealed in the user's Terminal 3 vault. A contract running inside the enclave uses it, and the Mind gets only the result.

Work in this order. Don't skip the checks in step 1.

## Step 1: Check that a contract is really needed

Ask the developer what the Mind should do, then check in this order:
1. **Can the existing vault tools answer it?** Yes/no checks on age, nationality and passport validity are in `only-vault-ai`: users add or approve them with no code. Flight search and hold are in the flight contract. If these answer it, write a skill or guide for the AI instead. No contract needed.
2. **Does a core T3N contract already do it?** Run `T3N_Discover` with `contracts.list`, or use the T3N docs. Reuse it before writing anything.
3. **Only then write a tenant contract.** Its source must be public, because users grant access to it.

## Step 2: Set up both CLIs

```bash
npm install -g @animocabrands/minds-cli
```

```bash
npm install -g @terminal3/t3n-sdk
```

- **Minds:** the developer creates a Builder API key in the Minds Builder console and exports it as `MINDS_BUILDER_API_KEY`. They need at least one Mind (`minds mind awaken --name <name> --id <type>`).
- **T3N:** the developer gets a testnet key and free credits at the Terminal 3 claim page and exports it as `T3N_API_KEY`. Never write either key to a file in the repo or into chat.

## Step 3: Write the contract (Rust → WASM)

Start from `contract/` in this repo. It is a minimal tenant contract with a user-set policy, self-only functions, and agent functions that return only booleans. Copy it, rename the package and the WIT `package z:<name>@0.1.0`, and replace the functions.

Rules for every function an agent can call:
- **Return results, never values.** Booleans, counts, references, statuses. Write a test that fails if any input value appears in the output (see `outputs_carry_no_passport_values` in `tests/claims.rs`).
- **Personal data that must leave the enclave** (to an airline, a bank, a form) goes as `{{profile.<field>}}` placeholders over `http-with-placeholders`. The host fills them in, so the contract never holds the value. Import `http` only if you need outbound calls at all; `only-vault-ai` imports neither, so nothing can leave through it.
- **Writes to the user's own records are self-only.** Refuse them when `tenant_context::is_delegated()` is true, so an agent can't change what it is allowed to see.
- **Bound what an agent can learn.** Let the user approve each question, fix its parameters at approval, budget the distinct cuts per field, and cap runs per day, as `only-vault-ai`'s named checks do (`contract/src/claims.rs`).
- **Error messages name fields, never values.**

Build and test:

```bash
rustup target add wasm32-wasip2
```

```bash
cargo test --target x86_64-unknown-linux-gnu && cargo build --release
```

## Step 4: Register it on testnet

Adapt `setup/operator.ts`. It registers the WASM in the developer's tenant, creates the contract's private maps (readable and writable only by this contract), and records the numeric contract id, which T3N can't look up again later. Run it with `npm run operator`. Print the WASM's sha256 so users can match it to the public source.

## Step 5: Let users grant it

Users grant access from their own browser, never through the Mind. Either:
- **Extend the setup page** (`app/`): add the contract to `agentGrantPlan` in `src/flow.ts` (functions, plus `allowed_hosts` if it calls out), and to `vaultReadGrants` if it reads the scanner vault; or
- point users at the T3N dashboard's delegation screen.

## Step 6: Publish a Bazaar app for it

Write one tool per agent function, following the call table in `integrations/any-ai/guide.md`. Each tool is `POST {node_url}/api/invoke` with header `X-T3N-Api-Key` and body `{ contract_id, contract_version, function_name, pii_did, input }`. The `toolDescription` must say:
- the exact input and output shapes, and that no personal data is in either;
- what the Mind must confirm with the user before a write;
- what to do on 401, and on 403 with or without `InsufficientCredit`;
- that the Mind never asks for the underlying values in chat.

Generate the input shapes from the contract itself. `T3N_Discover` with `describe.function` returns them, so the tool text can't drift from the code. Then publish it as a skill through the Minds Builder console (see [integrations/minds](../integrations/minds/README.md)).

## Step 7: Check it end to end

```bash
minds mind apps equip --mind <mind id> --id <app id>
```

```bash
minds send <alias> "<a request that needs the new function>" --wait
```

Then confirm:
- The answer is right for both a yes case and a no case.
- `minds events` shows no personal value anywhere in the conversation.
- With the user's grant removed, the call fails with 403.

## Common errors

| Error | Cause |
|---|---|
| 401 on `/api/invoke` | Wrong, missing or revoked agent key. |
| 403 `InsufficientCredit` | The agent key has no credits. Fund it from the org (`fundAgent`), or top it up on the setup page. |
| 403, function not granted | The user's grant doesn't name this function, or the contract version changed. |
| `egress denied for host …` | The user's grant has no `allowed_hosts` entry for that host. |
| `placeholder not permitted` | The marker isn't `{{profile.<snake_case_field>}}`, or that field isn't allowed. |
| Contract can't read the user's map | The user hasn't added this contract to their map's `extraReadGrants`. Note that each update replaces that list, so send every contract that needs it. |
