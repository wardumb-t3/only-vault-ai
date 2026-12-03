// Writes contract/tests/fixtures/alex-own-maps.json: Alex's sample documents
// exactly as the setup page writes them into a user's own maps. The contract's
// tests read it, and the page's tests check it's current.
import { readFileSync, writeFileSync } from "node:fs";
import { sampleEntries } from "../src/flow.ts";

const personas = JSON.parse(readFileSync(new URL("../public/personas.json", import.meta.url), "utf8"));
const out = new URL("../../contract/tests/fixtures/alex-own-maps.json", import.meta.url);
writeFileSync(out, JSON.stringify(sampleEntries(personas.find((p) => p.id === "alex")), null, 2) + "\n");
