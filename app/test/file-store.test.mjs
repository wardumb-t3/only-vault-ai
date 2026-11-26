import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../server/file-store.ts";

const path = () => join(mkdtempSync(join(tmpdir(), "faucet-")), "sub", "faucet.json");

test("counts, sets and expiry", async () => {
  let t = 1_000_000;
  const s = fileStore(path(), () => t);
  assert.equal(await s.incrBy("k", 5, 10), 5);
  assert.equal(await s.incrBy("k", -2, 10), 3);
  await s.addMember("set", "a", 10);
  assert.ok(await s.isMember("set", "a"));
  assert.ok(!(await s.isMember("set", "b")));
  t += 11_000;
  assert.equal(await s.incrBy("k", 1, 10), 1, "an expired counter starts again");
  assert.ok(!(await s.isMember("set", "a")), "an expired set is empty");
});

test("survives a restart, and the file is private", async () => {
  const p = path();
  const a = fileStore(p);
  await a.incrBy("credits", 1000, 3600);
  await a.addMember("agents", "did:t3n:1", 3600);
  const b = fileStore(p);
  assert.equal(await b.incrBy("credits", 0, 3600), 1000);
  assert.ok(await b.isMember("agents", "did:t3n:1"));
  assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.ok(!readFileSync(p, "utf8").includes("t3n_key_"));
});

test("concurrent increments are not lost", async () => {
  const s = fileStore(path());
  await Promise.all(Array.from({ length: 50 }, () => s.incrBy("n", 1, 60)));
  assert.equal(await s.incrBy("n", 0, 60), 50);
});
