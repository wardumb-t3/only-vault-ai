/**
 * Operator setup for Only Vault AI, run once by whoever hosts it (e.g. Terminal 3).
 *
 *   npm run operator -- --base-url https://<your domain> [--minds-client-id <oauth client id>] \
 *     [--flight-config <muse-vault.json URL or file>] [--app-id <bazaar app>] [--skill-id <bazaar skill>] [--ais minds]
 *   npm run operator -- --launch-interest      prints who asked for the launch on real data
 *
 * Registers the only-vault-ai contract in the operator's tenant, creates its
 * private maps, seals the sample personas (../app/public/personas.json), and
 * writes ../app/public/only-vault.json, the page's public config. Users fund
 * their own AIs' keys, so the operator only pays for this setup.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  T3nClient, TenantClient, createEthAuthInput, eth_get_address, getContractVersion, getNodeUrl,
  loadWasmComponent, metamask_sign, resolveTrustAnchor, setEnvironment,
} from "@terminal3/t3n-sdk";

const TAIL = "only-vault-ai";
// Keyed by contract name, so a renamed contract never reuses another one's id.
const ID_KEY = "ONLY_VAULT_AI_CONTRACT_ID";
const VERSION = (() => {
  const toml = readFileSync(new URL("../contract/Cargo.toml", import.meta.url), "utf8");
  const v = toml.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  if (!v) throw new Error("could not read the contract version from contract/Cargo.toml");
  return v;
})();
// A fresh local build wins; otherwise the committed build (its sha256 is in only_vault_ai.wasm.sha256),
// so a VPS can run this without a Rust toolchain.
const WASM_CANDIDATES = [
  new URL("../contract/target/wasm32-wasip2/release/only_vault_ai.wasm", import.meta.url),
  new URL("./only_vault_ai.wasm", import.meta.url),
];
const OUT = new URL("../app/public/only-vault.json", import.meta.url);
const PERSONAS = new URL("../app/public/personas.json", import.meta.url);

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set. Add it to setup/.env (see .env.example); never paste it into a chat.`);
  return v;
}
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
function recordEnv(key: string, value: string) {
  const line = `${key}=${value}`;
  const env = existsSync(".env") ? readFileSync(".env", "utf8") : "";
  const re = new RegExp(`^${key}=.*$`, "m");
  writeFileSync(".env", re.test(env) ? env.replace(re, line) : `${env.trimEnd()}\n${line}\n`.trimStart());
}

const baseUrl = arg("--base-url")?.replace(/\/+$/, "");
const clientId = arg("--minds-client-id");
const launchInterest = process.argv.includes("--launch-interest");
if (!launchInterest && !baseUrl?.startsWith("https://")) {
  throw new Error("usage: npm run operator -- --base-url https://<your domain> [--minds-client-id <id>] [--flight-config <url or file>]");
}

setEnvironment("testnet");
const key = need("T3N_API_KEY");
const address = eth_get_address(key);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent: await loadWasmComponent(),
  handlers: { EthSign: metamask_sign(address, undefined, key) },
});
await t3n.handshake();
const did = (await t3n.authenticate(createEthAuthInput(address))).value;
const tenant = new TenantClient({ t3n, baseUrl: getNodeUrl(), tenantDid: did });
const contractId = `z:${did.slice("did:t3n:".length)}:${TAIL}`;

if (launchInterest) {
  const version = await getContractVersion(getNodeUrl(), contractId);
  const out = await t3n.executeAndDecode({ contract_id: contractId, contract_version: version, function_name: "launch-interest", input: {} });
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}

let deployed: string | null = null;
try { deployed = await getContractVersion(getNodeUrl(), contractId); } catch { /* not registered yet */ }
let id: number;
if (deployed !== VERSION) {
  const wasmUrl = WASM_CANDIDATES.find((u) => existsSync(u));
  if (!wasmUrl) throw new Error("No contract build: run `cargo build --release` in contract/.");
  const wasm = readFileSync(wasmUrl);
  console.log(`wasm sha256 ${createHash("sha256").update(wasm).digest("hex")}`);
  id = (await tenant.contracts.register({ tail: TAIL, version: VERSION, wasm })).contract_id;
  recordEnv(ID_KEY, String(id));
  console.log(`registered ${contractId} ${VERSION} as contract id ${id}`);
} else {
  // T3N has no call that looks an existing contract's id up again.
  id = Number(process.env[ID_KEY]);
  if (!id) throw new Error(`${contractId} ${VERSION} is registered but ${ID_KEY} is not in setup/.env`);
  console.log(`${contractId} ${VERSION} already registered (contract id ${id})`);
}

for (const tail of ["policies", "checks", "usage", "personas", "launch"]) {
  const acl = { readers: { only: [id] }, writers: { only: [id] } };
  try {
    await tenant.maps.create({ tail, visibility: "private", ...acl });
  } catch (err) {
    if (!/already.?exists/i.test(String((err as Error).message))) throw err;
    await tenant.maps.update(tail, acl);
  }
  console.log(`map ${tenant.canonicalName(tail)} → contract ${id}`);
}

// Sample personas: a synthetic passport, bills and (for some) a child's health record, in the Private Doc Scanner's record format, owned by no one.
// Bills give the address proof's age, not a date, so the sample never goes stale.
type Persona = {
  id: string;
  passport: Record<string, string>;
  bills: Record<string, string | number>;
  health?: { child_age_days: number; vaccinations: unknown[] };
  unconfirmed?: string[];
};
const personas = JSON.parse(readFileSync(PERSONAS, "utf8")) as Persona[];
for (const p of personas) {
  const pp = p.passport;
  const values: Record<string, string> = {
    document_number: pp.number, surname: pp.surname, given_names: pp.given_names, nationality: pp.nationality,
    issuing_country: pp.issuing_country, date_of_birth: pp.date_of_birth, sex: pp.sex, date_of_expiry: pp.date_of_expiry,
  };
  const fieldsOf = (vals: Record<string, string | number>) => Object.fromEntries(Object.entries(vals).map(([k, value]) => [
    k, { value: String(value), source: "persona", validated: !(p.unconfirmed ?? []).includes(k), user_edited: false },
  ]));
  const documents = [
    { doc_type: "passport", fields: fieldsOf(values) },
    { doc_type: "bills", fields: fieldsOf(p.bills) },
    // Only the fields checks read: the child's age (in days, so the sample never goes stale) and the doses on record.
    ...(p.health
      ? [{ doc_type: "health", fields: fieldsOf({ child_age_days: p.health.child_age_days, vaccinations: JSON.stringify(p.health.vaccinations) }) }]
      : []),
  ];
  const record = { owner: "persona", received_at: 0, submission: { schema: "pde.submission/v1", documents } };
  await tenant.maps.entrySet("personas", p.id, JSON.stringify(record));
}
console.log(`sealed ${personas.length} sample personas: ${personas.map((p) => p.id).join(", ")}`);

const flightSource = arg("--flight-config");
const flight = flightSource
  ? JSON.parse(/^https?:\/\//.test(flightSource) ? await (await fetch(flightSource)).text() : readFileSync(flightSource, "utf8"))
  : undefined;

const config = {
  node_url: getNodeUrl(),
  base_url: baseUrl!,
  vault: { contract_id: contractId, contract_numeric_id: id, contract_version: VERSION, operator_tenant_did: did },
  ...(flight
    ? {
        flight: {
          contract_id: flight.contract_id,
          contract_numeric_id: flight.contract_numeric_id,
          contract_version: flight.contract_version,
          operator_tenant_did: flight.operator_tenant_did,
          pay_base_url: flight.pay_base_url,
          duffel_host: flight.duffel_host,
        },
      }
    : {}),
  minds: { oauth_client_id: clientId ?? "", app_id: arg("--app-id") ?? "", skill_id: arg("--skill-id") ?? "" },
  // A page that offers only these AIs, such as a Minds-only demo.
  ...(arg("--ais") ? { ais: arg("--ais")!.split(",").map((a) => a.trim()).filter(Boolean) } : {}),
};
writeFileSync(OUT, JSON.stringify(config, null, 2) + "\n");
console.log(`wrote ${OUT.pathname}`);
console.log("\nNext: build and serve the page (app/deploy/README.md). The server needs no secrets: users fund their own AIs' keys.");
