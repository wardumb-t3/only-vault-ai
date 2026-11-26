import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LIMITS, FaucetError, bearer, errorResponse, issueAgent, topUp } from "../server/faucet.ts";

const USER_DID = "did:t3n:" + "a".repeat(40);
const OTHER_DID = "did:t3n:" + "b".repeat(40);
const minds = (token) => ({ accessToken: token, ip: "1.1.1.1" });
const anon = (ip = "2.2.2.2") => ({ accessToken: null, ip });
const MIND = "mind-0001-aaaa";

function memoryStore() {
  const counts = new Map(), sets = new Map();
  return {
    counts, sets,
    async incrBy(k, by) { const v = (counts.get(k) ?? 0) + by; counts.set(k, v); return v; },
    async addMember(s, m) { (sets.get(s) ?? sets.set(s, new Set()).get(s)).add(m); },
    async isMember(s, m) { return sets.get(s)?.has(m) ?? false; },
  };
}

function deps(over = {}) {
  let n = 0;
  const calls = { created: [], funded: [] };
  const d = {
    calls,
    async verifyMinds(token, mindId) {
      if (token !== "good" && token !== "other") throw new FaucetError(401, "bad token");
      if (mindId !== MIND && token === "good") throw new FaucetError(403, "not your Mind");
      return { userId: token === "good" ? "user-1" : "user-2" };
    },
    async createAgent(name) { calls.created.push(name); n++; return { agentDid: "did:t3n:" + String(n).padStart(40, "0"), apiKey: `t3n_key_secret${n}` }; },
    async fundAgent(did, credits) { calls.funded.push([did, credits]); },
    hash: async (v) => `h(${v})`,
    store: memoryStore(),
    now: () => new Date("2026-11-26T03:00:00Z"),
    limits: DEFAULT_LIMITS,
    ...over,
  };
  return d;
}

test("issues a funded key to a verified Mind", async () => {
  const d = deps();
  const out = await issueAgent(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID });
  assert.equal(out.credits, 1000);
  assert.match(out.apiKey, /^t3n_key_/);
  assert.deepEqual(d.calls.funded, [[out.agentDid, 1000]]);
  assert.match(d.calls.created[0], /^Only Vault AI minds mind-000 2026-11-26 03:00 UTC$/);
  assert.ok(await d.store.isMember("agents:h(minds:user-1)", out.agentDid));
});

test("the store never holds the Minds user id or the key", async () => {
  const d = deps();
  const out = await issueAgent(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID });
  const dump = JSON.stringify([...d.store.counts.keys(), ...d.store.sets.keys(), ...[...d.store.sets.values()].flatMap((s) => [...s])]);
  assert.doesNotMatch(dump, /[^:(]user-1/);
  assert.ok(!dump.includes(out.apiKey));
});

test("refuses bad tokens, someone else's Mind and malformed input", async () => {
  await assert.rejects(issueAgent(deps(), minds("bad"), { harness: "minds", mindId: MIND, userDid: USER_DID }), { status: 401 });
  await assert.rejects(issueAgent(deps(), minds("good"), { harness: "minds", mindId: "someone-elses-mind", userDid: USER_DID }), { status: 403 });
  await assert.rejects(issueAgent(deps(), minds("good"), { harness: "minds", mindId: MIND, userDid: "did:t3n:nothex" }), { status: 400 });
  await assert.rejects(issueAgent(deps(), minds("good"), null), { status: 400 });
  assert.equal(bearer(null), null);
  assert.throws(() => bearer("Basic abc"), { status: 401 });
  assert.equal(bearer("Bearer abc"), "abc");
});

test("caps keys per Mind and credits per account each month", async () => {
  const d = deps();
  for (let i = 0; i < 3; i++) await issueAgent(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID });
  await assert.rejects(issueAgent(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID }), { status: 429 });

  const d2 = deps({ limits: { ...DEFAULT_LIMITS, monthlyKeysPerMind: 10 } });
  for (let i = 0; i < 3; i++) await issueAgent(d2, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID });
  await assert.rejects(issueAgent(d2, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID }), { status: 429 });
  assert.equal(d2.calls.created.length, 3, "no key is created once the cap is reached");
  assert.equal(d2.store.counts.get("credits:h(minds:user-1):2026-11"), 3000, "a refused request does not count");
});

test("a failed key creation gives the credits back", async () => {
  const d = deps({ async createAgent() { throw new Error("node down"); } });
  await assert.rejects(issueAgent(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID }));
  assert.equal(d.store.counts.get("credits:h(minds:user-1):2026-11"), 0);
});

test("top-up only for keys issued to the same Minds account", async () => {
  const d = deps();
  const { agentDid } = await issueAgent(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID });
  assert.deepEqual(await topUp(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID, agentDid }), { credits: 500 });
  assert.deepEqual(d.calls.funded.at(-1), [agentDid, 500]);
  await assert.rejects(topUp(d, minds("other"), { harness: "minds", mindId: MIND, userDid: USER_DID, agentDid }), { status: 403 });
  for (let i = 0; i < 3; i++) await topUp(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID, agentDid }); // 1000 + 4 × 500 = the 3000 cap
  await assert.rejects(topUp(d, minds("good"), { harness: "minds", mindId: MIND, userDid: USER_DID, agentDid }), { status: 429 });
});

test("error responses never carry internals", () => {
  assert.deepEqual(errorResponse(new FaucetError(429, "x")), { status: 429, body: { error: "x" } });
  assert.equal(errorResponse(new Error("InsufficientCredit for did:t3n:...")).status, 503);
  const r = errorResponse(new Error("boom t3n_key_abc"));
  assert.equal(r.status, 502);
  assert.ok(!JSON.stringify(r).includes("t3n_key_"));
});

test("without Minds: caps per T3N account, per IP and per day", async () => {
  const d = deps({ limits: { ...DEFAULT_LIMITS, monthlyKeysPerMind: 10 } });
  const out = await issueAgent(d, anon(), { harness: "muse", userDid: USER_DID });
  assert.equal(out.credits, 1000);
  assert.match(d.calls.created[0], /^Only Vault AI muse aaaaaaaa /);
  // One T3N account: 3,000 credits a month, so a fourth key is refused.
  await issueAgent(d, anon(), { harness: "muse", userDid: USER_DID });
  await issueAgent(d, anon(), { harness: "other", userDid: USER_DID });
  await assert.rejects(issueAgent(d, anon(), { harness: "muse", userDid: USER_DID }), { status: 429 });
  // Top-up works for the same account, not for another.
  await assert.rejects(topUp(d, anon(), { harness: "muse", userDid: OTHER_DID, agentDid: out.agentDid }), { status: 403 });
});

test("without Minds: one network can't farm keys", async () => {
  const d = deps();
  for (let i = 0; i < 5; i++) {
    await issueAgent(d, anon("9.9.9.9"), { harness: "other", userDid: "did:t3n:" + String(i).repeat(40) });
  }
  await assert.rejects(issueAgent(d, anon("9.9.9.9"), { harness: "other", userDid: "did:t3n:" + "5".repeat(40) }), { status: 429 });
  await issueAgent(d, anon("8.8.8.8"), { harness: "other", userDid: "did:t3n:" + "5".repeat(40) });
  const dump = JSON.stringify([...d.store.counts.keys()]);
  assert.ok(!dump.includes("9.9.9.9") || dump.includes("h(ip:9.9.9.9)"), "IPs are stored only hashed");
});

test("the global daily budget stops the faucet for everyone", async () => {
  const d = deps({ limits: { ...DEFAULT_LIMITS, dailyGlobalCredits: 2000 } });
  await issueAgent(d, anon("1.0.0.1"), { harness: "muse", userDid: USER_DID });
  await issueAgent(d, anon("1.0.0.2"), { harness: "muse", userDid: OTHER_DID });
  await assert.rejects(issueAgent(d, anon("1.0.0.3"), { harness: "muse", userDid: "did:t3n:" + "c".repeat(40) }), { status: 429 });
  assert.equal(d.calls.created.length, 2, "no key is created once the budget is spent");
});

test("a Minds sign-in must go with the Minds harness, and harness is required", async () => {
  await assert.rejects(issueAgent(deps(), minds("good"), { harness: "muse", mindId: MIND, userDid: USER_DID }), { status: 400 });
  await assert.rejects(issueAgent(deps(), anon(), { userDid: USER_DID }), { status: 400 });
});
