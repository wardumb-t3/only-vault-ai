// Guards the hooks the code needs in index.html and style.css, so a design
// change that removes one fails here instead of silently on the live page.
// DESIGN.md lists them for the designer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const main = read("../src/main.ts");
const html = read("../index.html");
const css = read("../src/style.css");

test("every element the code looks up by id is in index.html, once", () => {
  const wanted = [...new Set([...main.matchAll(/\$(?:<[^>]+>)?\("([\w-]+)"\)/g)].map((m) => m[1]))];
  assert.ok(wanted.length > 50, "the id lookups in main.ts were not found");
  const missing = wanted.filter((id) => !html.includes(`id="${id}"`));
  assert.deepEqual(missing, [], `index.html lost these ids: ${missing.join(", ")}`);
  const doubled = wanted.filter((id) => html.split(`id="${id}"`).length > 2);
  assert.deepEqual(doubled, [], `these ids appear more than once: ${doubled.join(", ")}`);
});

test("the class hooks the code relies on are still in index.html", () => {
  assert.match(html, /<h1>[^]*?class="soft"[^]*?<\/h1>/, "the h1's .soft span");
  assert.match(html, /class="[^"]*\bfold\b[^"]*"/, ".fold boxes");
  assert.match(html, /class="[^"]*\bfold-toggle\b[^"]*"/, ".fold-toggle buttons");
  assert.match(html, /id="where-box"[^>]*>\s*<button/, "#where-box buttons");
  const manage = html.slice(html.indexOf('id="s-manage"'));
  assert.ok((manage.match(/class="panel"/g) ?? []).length >= 3, "#s-manage .panel cards");
});

test("hidden things stay hidden", () => {
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
});
