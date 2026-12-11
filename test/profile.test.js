// Guards against facts drifting between the profile and the pages that quote it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const profile = JSON.parse(read("public/profile.json"));

test("every 'N years' on the static page matches the profile", () => {
  const said = [...read("public/index.html").matchAll(/(\w+) years of/gi)].map((m) => m[1].toLowerCase());
  assert.ok(said.length > 0);
  for (const word of said) assert.equal(word, profile.years);
  assert.ok(profile.tagline.toLowerCase().includes(`${profile.years} years`));
});

test("the scripts take the years from the profile instead of repeating them", () => {
  for (const file of ["public/app.js", "src/worker.js", "src/framing.js"]) {
    assert.ok(!new RegExp(`\\b${profile.years} years`, "i").test(read(file)), file);
  }
});

test("counts shown in the sidebar are not written into the page", () => {
  assert.ok(!/\d+ stops/.test(read("public/index.html")));
});
