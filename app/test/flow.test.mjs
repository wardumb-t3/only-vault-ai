import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  RECOMMENDED, agentGrantPlan, buildPolicy, checksFor, connectMessage, conversationAlias, describePolicy, errorHint,
  guideUrl, newRequestId, normalisePhone, passportReceived, personaTraveller, scanLink, settingsBlock, validRequestId,
  vaultKeyGrantees, vaultReadGrants,
} from "../src/flow.ts";

const vault = { contract_id: "z:op:only-vault-ai", contract_numeric_id: 7, contract_version: "0.3.0", operator_tenant_did: "did:t3n:op" };
const flight = { contract_id: "z:op:muse-flight", contract_numeric_id: 9, contract_version: "0.9.1", operator_tenant_did: "did:t3n:op", pay_base_url: "https://pay", duffel_host: "api.duffel.com" };
const cfg = { node_url: "https://node", base_url: "https://app.example/", vault, flight, minds: { oauth_client_id: "" } };
const personas = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
const scan = { kind: "scan", requestId: "vault_" + "1".repeat(32) };
const alex = { kind: "persona", id: "alex" };

test("request ids are 128-bit hex and validated", () => {
  const id = newRequestId();
  assert.ok(validRequestId(id), id);
  assert.notEqual(id, newRequestId());
  for (const bad of ["", "vault_", "vault_XYZ", "req_" + "0".repeat(32)]) assert.ok(!validRequestId(bad), bad);
  assert.equal(scanLink("vault_ab", "https://s.example"), "https://s.example/?req=vault_ab&types=passport");
});

test("a policy names exactly one data source", () => {
  assert.deepEqual(buildPolicy(scan, 20), { scanner_request_id: scan.requestId, daily_limit: 20 });
  assert.deepEqual(buildPolicy(alex, 500), { persona: "alex", daily_limit: 100 });
  assert.equal(buildPolicy(alex, 0).daily_limit, 1);
});

test("personas are synthetic, varied and in the contract's id format", () => {
  assert.deepEqual(personas.map((p) => p.id), ["alex", "sam", "kim", "jo"]);
  for (const p of personas) {
    assert.match(p.id, /^[a-z]{2,20}$/);
    assert.equal(p.passport.surname, "SAMPLE", "every persona is visibly not a real person");
    assert.match(p.passport.number, /^T3N\d+$/);
  }
  const t = personaTraveller(personas[0]);
  assert.deepEqual(t.passport, { number: "T3N100001", issuing_country: "GBR", expires_on: "2031-04-11", date_of_birth: "1990-04-12", sex: "F" });
  assert.equal(t.title, "ms");
});

test("choices become named checks in the contract's format", () => {
  assert.deepEqual(checksFor({ ages: [21, 18, 21], passportValidity: true, dailyLimit: 20 }).map((c) => c.name), ["over-18", "over-21", "passport-valid-for-trip"]);
  assert.deepEqual(checksFor(RECOMMENDED).map((c) => c.name), ["over-18", "passport-valid-for-trip"]);
  assert.deepEqual(checksFor({ ages: [], passportValidity: false, dailyLimit: 5 }), []);
  assert.match(describePolicy(RECOMMENDED, "Your Mind"), /^Your Mind may ask: are you over 18\? · is your passport valid on a given date\? \(up to 100 questions a day\)/);
});

test("read grants and the key's grants", () => {
  assert.deepEqual(vaultReadGrants(cfg, false), [{ tenant_contract: { tenant: "did:t3n:op", contract: 7 } }]);
  assert.equal(vaultReadGrants(cfg, true).length, 2);
  const plan = agentGrantPlan(cfg, true);
  assert.deepEqual(plan[0].functions, ["vault-state", "run-check", "propose-check", "request-launch"]);
  assert.deepEqual(plan[1].allowed_hosts, ["api.duffel.com"]);
  assert.ok(!plan.flatMap((g) => g.functions).some((f) => ["set-policy", "add-check", "approve-check", "book-offer", "pay-hold"].includes(f)));
});

test("only keys whose every grant is on our contracts are retired", () => {
  const grants = [
    { grantee: "did:t3n:ai1", contract_id: "z:op:only-vault-ai", function: "run-check" },
    { grantee: "did:t3n:other", contract_id: "z:op:only-vault-ai", function: "run-check" },
    { grantee: "did:t3n:other", contract_id: "z:x:payroll", function: "run" },
    { grantee: "did:t3n:pay", contract_id: "z:op:muse-flight", function: "pay-hold" },
  ];
  assert.deepEqual(vaultKeyGrantees(grants, cfg), ["did:t3n:ai1"]);
});

test("each AI gets its own guide and the same settings, never a key", () => {
  assert.equal(guideUrl(cfg, "minds"), "https://app.example/guides/minds-skill.md");
  assert.equal(guideUrl(cfg, "muse"), "https://app.example/guides/muse.md");
  assert.equal(guideUrl(cfg, "other"), "https://app.example/guides/any-ai.md");
  assert.equal(guideUrl(cfg, "grok-bot"), "https://app.example/guides/grok-bot.md");
  for (const h of ["minds", "muse", "grok-bot", "other"]) {
    const m = connectMessage(cfg, h, "did:t3n:user", "did:t3n:agent", true, scan);
    assert.match(m, /vault_contract_id: z:op:only-vault-ai/);
    assert.match(m, /manage_url: https:\/\/app.example\/\?manage/);
    assert.doesNotMatch(m, /t3n_key_/);
  }
  assert.match(connectMessage(cfg, "muse", "d", "a", false, alex), /custom connector called "Only Vault AI"/);
  assert.match(connectMessage(cfg, "minds", "d", "a", false, alex), /HTTP_Execute and TENET/);
  const finance = connectMessage(cfg, "muse", "d", "a", false, { ...alex, intent: "finance" });
  assert.match(finance, /ask what I'd like to know/);
  assert.match(finance, /Which mortgage providers would lend to me/);
  assert.doesNotMatch(finance, /tell me which checks/);
  const grok = connectMessage(cfg, "grok-bot", "d", "a", false, alex);
  assert.match(grok, /skill called "Only Vault AI"/);
  assert.match(grok, /secure secret card named ONLY_VAULT_KEY/);
});

test("a persona's flights need no scan reference; a scan's do", () => {
  assert.ok(settingsBlock(cfg, "d", "a", true, scan).some((l) => l.startsWith("scanner_request_id: vault_")));
  const p = settingsBlock(cfg, "d", "a", true, alex);
  assert.ok(!p.some((l) => l.startsWith("scanner_request_id")));
  assert.ok(p.some((l) => l.includes("Treat it as theirs")));
  assert.ok(!settingsBlock(cfg, "d", "a", false, scan).some((l) => l.startsWith("flight_contract_id")));
});

test("helpers", () => {
  assert.equal(normalisePhone("+65 9123-4567"), "+6591234567");
  assert.ok(passportReceived({ received: true, documents: [{ doc_type: "passport" }] }));
  assert.equal(conversationAlias("0123456789abcdef"), "only-vault-01234567");
  assert.match(errorHint("HTTP 403 InsufficientCredit"), /out of credits/);
  assert.match(errorHint("Today's free sandbox allowance is used up"), /allowance/);
  assert.match(errorHint("tenant fuel rate limit exceeded"), /Wait a minute/);
  assert.match(errorHint("contract error: you already have 10 approved checks; remove one first"), /manage page/);
});

test("own credits: the key gets up to 1,000 and the user keeps 300", async () => {
  const { fundingPlan, agentName, isVaultAgentName } = await import("../src/flow.ts");
  assert.deepEqual(fundingPlan(20000), { amount: 1000, enough: true });
  assert.deepEqual(fundingPlan(650), { amount: 350, enough: true });
  assert.deepEqual(fundingPlan(350), { amount: 0, enough: false });
  const n = agentName("muse", new Date("2026-11-26T03:04:00Z"));
  assert.equal(n, "Only Vault AI (muse) 2026-11-26 03:04 UTC");
  assert.ok(isVaultAgentName(n));
  assert.ok(!isVaultAgentName("Muse (muse-vault) 2026-11-26"));
});

test("a lives-in question from another persona is dropped, nothing else", async () => {
  const { staleResidenceChecks } = await import("../src/flow.ts");
  const wanted = [{ name: "lives-in-sgp" }, { name: "over-21" }];
  assert.deepEqual(staleResidenceChecks(["over-18", "lives-in-fra", "lives-in-sgp", "my-airdrop"], wanted), ["lives-in-fra"]);
  assert.deepEqual(staleResidenceChecks(["lives-in-sgp"], [{ name: "over-18" }]), [], "a passport setup keeps the bills question");
});

test("a page can offer one AI only", async () => {
  const { offeredAis, HARNESSES } = await import("../src/flow.ts");
  const open = HARNESSES.filter((h) => h !== "minds");
  assert.deepEqual(offeredAis({}), open, "Minds is parked: not offered by default");
  assert.ok(open.includes("codex"));
  assert.deepEqual(offeredAis({ ais: ["minds"] }), ["minds"]);
  assert.deepEqual(offeredAis({ ais: ["nope"] }), open);
});

test("a persona's passport name becomes the profile name the airline gets", async () => {
  const { personaName } = await import("../src/flow.ts");
  assert.deepEqual(personaName({ passport: { given_names: "ALEX", surname: "SAMPLE" } }), { first_name: "Alex", last_name: "Sample" });
  assert.deepEqual(personaName({ passport: { given_names: "MARY-JO ANN", surname: "O'NEIL" } }), { first_name: "Mary-Jo Ann", last_name: "O'Neil" });
});

test("the flight details card shows the stored record, and a stale one is caught", async () => {
  const { travelDoc, travellerMatches, personaTraveller } = await import("../src/flow.ts");
  const list = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
  for (const p of list) {
    assert.match(p.phone, /^\+[1-9]\d{6,14}$/);
    const stored = { ...personaTraveller(p), passport: { ...personaTraveller(p).passport, issuing_country: "GB", sex: "f" } };
    assert.equal(travellerMatches(stored, p), true);
    assert.equal(travellerMatches({ ...stored, phone_number: "+447700900101" }, p), false);
    assert.equal(travellerMatches(null, p), false);
    assert.deepEqual(travelDoc(p, stored).fields.find(([k]) => k === "Phone"), ["Phone", "+44 20 8016 0509"]);
  }
});

test("vaults with flights always get the passport check the AI runs before booking", async () => {
  const { withFlightChecks, checksForIntent, PASSPORT_TRIP_CHECK } = await import("../src/flow.ts");
  const list = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
  for (const intent of ["passport", "finance", "health"]) {
    const names = withFlightChecks(checksForIntent(intent, list[0]), true).map((c) => c.name);
    assert.equal(names.filter((n) => n === PASSPORT_TRIP_CHECK.name).length, 1, intent);
  }
  assert.ok(!withFlightChecks(checksForIntent("health", list[0]), false).some((c) => c.name === PASSPORT_TRIP_CHECK.name));
});
