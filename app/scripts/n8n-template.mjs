// Writes public/templates/n8n.json: the generic n8n workflow for the n8n
// Creator Hub, built from this deployment's only-vault.json. A user's own copy,
// with their vault filled in, comes from the setup page.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { settingsJson } from "../src/flow.ts";
import { n8nWorkflow } from "../src/kits.ts";

const cfg = JSON.parse(readFileSync(new URL("../public/only-vault.json", import.meta.url), "utf8"));
const s = settingsJson(cfg, "n8n", "did:t3n:YOUR_DID_FROM_THE_SETUP_PAGE", "", false, { kind: "persona", id: "alex" });
s.data = "the user's vault (a sample persona on testnet)";
const out = new URL("../public/templates/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("n8n.json", out), JSON.stringify(n8nWorkflow(s, { template: true }), null, 2) + "\n");
