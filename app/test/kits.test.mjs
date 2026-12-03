import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AIS, HARNESSES, SOON, keysReplacedBy, parseAgentName, settingsJson, sourceTag, vaultKeys, eventAi, agentName, guideUrl,
} from "../src/flow.ts";
import { gptInstructions, kitFor, n8nWorkflow, openApi, skillMd, skillZip } from "../src/kits.ts";
import { Counter } from "../server/counter.ts";

const vault = { contract_id: "z:op:only-vault-ai", contract_numeric_id: 7, contract_version: "0.3.0", operator_tenant_did: "did:t3n:op" };
const flight = { contract_id: "z:op:muse-flight", contract_numeric_id: 9, contract_version: "0.9.1", operator_tenant_did: "did:t3n:op", pay_base_url: "https://pay", duffel_host: "api.duffel.com" };
const cfg = { node_url: "https://node", base_url: "https://app.example/", vault, flight, minds: { oauth_client_id: "" } };
const alex = { kind: "persona", id: "alex" };
const scan = { kind: "scan", requestId: "vault_" + "1".repeat(32) };

test("every AI has a name, a group and a guide; coming-soon ids don't clash", () => {
  for (const h of HARNESSES) {
    assert.equal(AIS[h].id, h);
    assert.ok(AIS[h].name && AIS[h].guide && AIS[h].group);
  }
  assert.equal(guideUrl(cfg, "openclaw"), "https://app.example/guides/local-agent.md");
  for (const s of SOON) assert.ok(!HARNESSES.includes(s.id), s.id);
});

test("key names carry the AI; only the same AI's keys are replaced", () => {
  const n = agentName("claude-code", new Date("2026-12-01T09:05:00Z"));
  assert.deepEqual(parseAgentName(n), { harness: "claude-code", created: "2026-12-01 09:05" });
  assert.deepEqual(parseAgentName("Only Vault AI 2026"), { harness: null, created: null });
  assert.deepEqual(parseAgentName("Only Vault AI (fake) 2026-12-01 09:05 UTC").harness, null);
  const grants = [
    { grantee: "did:a", contract_id: vault.contract_id, function: "run-check" },
    { grantee: "did:b", contract_id: vault.contract_id, function: "run-check" },
    { grantee: "did:b", contract_id: flight.contract_id, function: "hold-offer" },
    { grantee: "did:c", contract_id: vault.contract_id, function: "run-check" },
    { grantee: "did:old", contract_id: vault.contract_id, function: "run-check" },
  ];
  const agents = [
    { did: "did:a", name: "Only Vault AI (muse) 2026-11-01 00:00 UTC", org: "o" },
    { did: "did:b", name: "Only Vault AI (n8n) 2026-11-02 00:00 UTC", org: "o" },
    { did: "did:c", name: "Only Vault AI (muse) 2026-11-03 00:00 UTC", org: "o" },
  ];
  const keys = vaultKeys(grants, agents, cfg);
  assert.deepEqual(keys.map((k) => k.did), ["did:old", "did:a", "did:b", "did:c"]);
  assert.equal(keys.find((k) => k.did === "did:b").travel, true);
  assert.equal(keys.find((k) => k.did === "did:old").org, null);
  assert.deepEqual(keysReplacedBy(keys, "muse"), ["did:a", "did:c"]);
  assert.deepEqual(keysReplacedBy(keys, "chatgpt"), []);
});

test("source tags and counted AIs can't carry anything personal", () => {
  assert.equal(sourceTag(null), "direct");
  assert.equal(sourceTag("N8N-forum"), "n8n-forum");
  assert.equal(sourceTag("me@example.com"), "other");
  assert.equal(sourceTag("x".repeat(40)), "other");
  assert.equal(eventAi("gemini"), "gemini");
  assert.equal(eventAi("<script>"), "-");
});

test("the counter keeps counts only, and refuses unknown steps", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ova-"));
  const c = await Counter.open(dir);
  const day = new Date("2026-12-01T10:00:00Z");
  assert.ok(c.add({ e: "pick", ai: "n8n", data: "finance", from: "n8n-hub" }, day));
  assert.ok(c.add({ e: "pick", ai: "n8n", data: "finance", from: "n8n-hub" }, day));
  assert.ok(c.add({ e: "notify", ai: "gemini", email: "me@example.com" }, day));
  assert.ok(!c.add({ e: "rm -rf" }, day));
  assert.ok(!c.add(null, day));
  await c.flush();
  const again = await Counter.open(dir);
  assert.deepEqual(again.rows(), [
    { day: "2026-12-01", event: "notify", ai: "gemini", data: "-", from: "direct", count: 1 },
    { day: "2026-12-01", event: "pick", ai: "n8n", data: "finance", from: "n8n-hub", count: 2 },
  ]);
  assert.doesNotMatch(readFileSync(join(dir, "events.json"), "utf8"), /example\.com/);
});

const settings = (ai, travel = true, src = alex) => settingsJson(cfg, ai, "did:t3n:user", "did:t3n:agent", travel, src);

test("settings.json has what a tool needs, never a key", () => {
  const s = settings("n8n", true, scan);
  assert.equal(s.invoke_url, "https://node/api/invoke");
  assert.equal(s.flight.scanner_request_id, scan.requestId);
  assert.equal(settings("n8n", false).flight, undefined);
  assert.equal(s.manage_url, "https://app.example/?manage");
  assert.doesNotMatch(JSON.stringify(s), /t3n_key_/);
});

test("n8n workflow: every tool is wired to the agent and calls the node with the header credential", () => {
  const w = n8nWorkflow(settings("n8n"));
  const tools = w.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequestTool");
  assert.equal(tools.length, 13);
  for (const t of tools) {
    assert.equal(t.parameters.url, "https://node/api/invoke");
    assert.equal(t.parameters.genericAuthType, "httpHeaderAuth");
    assert.match(t.parameters.jsonBody, /pii_did: "did:t3n:user"/);
    assert.deepEqual(w.connections[t.name], { ai_tool: [[{ node: "AI Agent", type: "ai_tool", index: 0 }]] });
  }
  assert.equal(n8nWorkflow(settings("n8n", false)).nodes.filter((n) => n.type === "n8n-nodes-base.httpRequestTool").length, 10);
  assert.equal(new Set(w.nodes.map((n) => n.name)).size, w.nodes.length, "node names are unique");
  assert.doesNotMatch(JSON.stringify(w), /t3n_key_/);
});

test("the skill zip is a valid archive with an executable script", () => {
  const s = settings("openclaw", false);
  const dir = mkdtempSync(join(tmpdir(), "ova-zip-"));
  const file = join(dir, "skill.zip");
  writeFileSync(file, skillZip(s));
  const list = execFileSync("unzip", ["-Z1", file], { encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(list, ["only-vault-ai/SKILL.md", "only-vault-ai/settings.json", "only-vault-ai/scripts/vault.py", "only-vault-ai/scripts/vault.mjs"]);
  execFileSync("unzip", ["-tq", file]);
  execFileSync("unzip", ["-q", file, "-d", dir]);
  assert.ok(statSync(join(dir, "only-vault-ai/scripts/vault.py")).mode & 0o100);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "only-vault-ai/settings.json"), "utf8")), s);
  assert.match(skillMd(s), /^---\nname: only-vault-ai\ndescription: /);
  // Without the key, the scripts stop before any request.
  for (const [cmd, script] of [["python3", "vault.py"], ["node", "vault.mjs"]]) {
    let err;
    try { execFileSync(cmd, [join(dir, "only-vault-ai/scripts", script), "vault-state"], { env: { PATH: process.env.PATH }, stdio: "pipe" }); }
    catch (e) { err = e; }
    assert.match(String(err?.stderr), /ONLY_VAULT_KEY is not set/, cmd);
  }
});

test("GPT kit: instructions fit ChatGPT's 8,000 characters; the action uses the key header", () => {
  for (const travel of [true, false]) {
    const s = settings("chatgpt", travel, scan);
    assert.ok(gptInstructions(s).length < 8000, `${gptInstructions(s).length} characters`);
  }
  const api = openApi(settings("chatgpt"));
  assert.deepEqual(api.components.securitySchemes.apiKey, { type: "apiKey", in: "header", name: "X-T3N-Api-Key" });
  const props = api.paths["/api/invoke"].post.requestBody.content["application/json"].schema.properties;
  assert.deepEqual(props.pii_did.enum, ["did:t3n:user"]);
  assert.ok(props.function_name.enum.includes("hold-offer"));
  assert.ok(!props.function_name.enum.includes("approve-check"));
});

test("only AIs with a kit get downloads", () => {
  assert.equal(kitFor(cfg, settings("minds")), null);
  assert.equal(kitFor(cfg, settings("other")), null);
  assert.equal(kitFor(cfg, settings("n8n")).files[0].name, "only-vault-ai-n8n.json");
  assert.equal(kitFor(cfg, settings("hermes")).files[0].type, "application/zip");
  assert.equal(kitFor(cfg, settings("chatgpt")).files.length, 2);
});

test("each kind of data gets its own sample answers and questions", async () => {
  const { checksForIntent, previewAnswers, sampleDocuments, buildPolicy, INTENT_INFO } = await import("../src/flow.ts");
  const personas = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
  const alex = personas.find((p) => p.id === "alex");
  const today = new Date("2026-12-02T00:00:00Z");
  assert.deepEqual(previewAnswers("passport", alex, today).map((a) => a.yes), [true, true, true]);
  assert.match(previewAnswers("passport", alex, today)[0].a, /^Cheapest: 14 Jan/);
  const sam19 = personas.find((p) => p.id === "sam");
  assert.match(previewAnswers("passport", sam19, today)[2].a, /^You haven't hit the required age of 21 yet\. Why not go for Tomorrowland 2028/);
  assert.match(previewAnswers("passport", alex, today)[2].a, /^Booked/);
  const jo = personas.find((p) => p.id === "jo");
  assert.match(previewAnswers("passport", jo, today)[0].a, /Renew it first/, "Jo's passport runs out on 20 Jan 2027");
  const fin = previewAnswers("finance", alex, today);
  assert.equal(fin[0].a, "You qualify for Everyday Card and Rewards Card.");
  assert.equal(fin[1].a, "It requires a higher yearly income (SGD 100,000). What about the Rewards Plus Card? It has similar features, and you'd qualify.");
  assert.match(fin[2].a, /^Merlion Bank and Lion Home Loans would consider you\. About SGD 315,000 to SGD 360,000/);
  const sam = personas.find((p) => p.id === "sam");
  assert.match(previewAnswers("finance", sam, today)[0].a, /over-21s/);
  assert.deepEqual(checksForIntent("passport", alex).map((c) => c.name), ["over-18", "passport-valid-for-trip", "visa-free-entry"]);
  assert.deepEqual(checksForIntent("finance", alex).map((c) => c.name), ["over-21", "lives-in-sgp", "address-proof-recent", "income-at-least"]);
  const docs = sampleDocuments(alex, "finance", today);
  assert.deepEqual(docs.map((d) => d.kind), ["bill", "bank", "passport"]);
  assert.deepEqual(Object.fromEntries(docs[1].fields)["Yearly income"], "SGD 72,000.00");
  assert.equal(Object.fromEntries(docs[0].fields)["Bill date"], "12 Nov 2026", "20 days before today");
  assert.equal(sampleDocuments(alex, "passport", today)[0].mrz.length, 44);
  const { personaTitle } = await import("../src/flow.ts");
  assert.equal(personaTitle(alex), "Persona: Alex");
  assert.equal(buildPolicy({ kind: "persona", id: "alex" }, 20, "finance").intent, "finance");
  assert.match(INTENT_INFO.passport.examples[0], /cheapest flight from Singapore to Tokyo/);
  assert.equal(INTENT_INFO.finance.examples[0], "Find me the credit cards I'm eligible for.");
  for (const p of personas) {
    assert.ok(p.bills && p.bills.income_currency.length === 3, p.id);
    for (const i of ["passport", "finance"]) assert.ok(previewAnswers(i, p, today).length >= 2);
  }
});

test("the AI is told about the launch offer and the new questions", () => {
  const s = settings("chatgpt", true, scan);
  const text = gptInstructions(s);
  for (const needle of ["launch_offer", "request-launch", "visa-free-entry", "income-at-least"]) assert.ok(text.includes(needle), needle);
  assert.ok(text.length < 8000, `${text.length} characters`);
  const w = n8nWorkflow(settings("n8n", false));
  assert.ok(w.nodes.some((n) => n.name === "Join launch list" && n.parameters.jsonBody.includes("request-launch")));
});

test("health is a live kind of data with its own questions and sample records", async () => {
  const { checksForIntent, previewAnswers, sampleDocuments, sampleTitle, nextDose, isLiveIntent } = await import("../src/flow.ts");
  const personas = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
  const alex = personas.find((p) => p.id === "alex");
  assert.ok(isLiveIntent("health"));
  assert.deepEqual(checksForIntent("health", alex).map((c) => c.name), ["vaccine-due-soon", "vaccinated-for-trip", "next-vaccination"]);
  const today = new Date("2026-12-03T00:00:00Z");
  const next = nextDose(alex.health, today);
  assert.equal(next.vaccine, "DTaP-IPV-Hib");
  assert.equal(next.dose, 4);
  assert.ok(next.due > "2026-12-03" && next.due <= "2026-12-17", next.due);
  assert.equal(sampleTitle(alex, "health"), "Persona: Mia, 17 months");
  assert.deepEqual(sampleDocuments(alex, "health").map((d) => d.kind), ["birth", "health"]);
  const answers = previewAnswers("health", alex, today);
  assert.match(answers[0].a, /^Mia's next one is DTaP-IPV-Hib \(dose 4\), due from 1\d December\.$/);
  assert.match(answers[3].q, /^Weekly check/);
  const { personaAbout, settingsBlock } = await import("../src/flow.ts");
  assert.equal(personaAbout(alex, "health"), "your child is Mia, 17 months old");
  assert.equal(personaAbout(alex, "finance"), "you live in Singapore");
  assert.ok(gptInstructions(settings("chatgpt", true, scan)).includes("vaccine-due-soon"));
});

test("the page writes each document where the vault reads it, in a format it reads", async () => {
  const { sampleEntries, ownMapsPolicy, OWN_DOCUMENTS } = await import("../src/flow.ts");
  const personas = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
  const alex = personas.find((p) => p.id === "alex");
  const entries = sampleEntries(alex);
  assert.deepEqual(entries.map((e) => `${e.map}/${e.key}`), OWN_DOCUMENTS.map((d) => `${d.map}/alex/${d.key}`));
  // The contract's tests read this same file, so the two sides can't drift apart.
  const fixture = new URL("../../contract/tests/fixtures/alex-own-maps.json", import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(fixture, "utf8")), entries, "regenerate with: node scripts/own-maps-fixture.mjs");
  const sam = sampleEntries(personas.find((p) => p.id === "sam"));
  assert.equal(sam.find((e) => e.key === "sam/vaccination-record").value, "", "no child: health entries are cleared");
  assert.deepEqual(ownMapsPolicy("alex", 500, "health"), { own_maps: true, sample: "alex", daily_limit: 100, intent: "health" });
});
