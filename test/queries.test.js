// Tests for the Profile queries, run against the real profile so a content
// edit that breaks a date or a tool list fails here. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { baseSkill, careerSpans, newestProjects, usedIn, years } from "../public/queries.js";

const profile = JSON.parse(readFileSync(new URL("../public/profile.json", import.meta.url), "utf8"));
const allSkills = Object.values(profile.skills).flatMap((g) => [...g.top, ...(g.more || [])]);

test("years reads every way a period is written", () => {
  assert.deepEqual(years("Jun 2021 – Mar 2022"), { from: 2021, to: 2022 });
  assert.deepEqual(years("Jan 2025 – now"), { from: 2025, to: null });
  assert.deepEqual(years("2025 – now"), { from: 2025, to: null });
  assert.deepEqual(years("Sep – Oct 2019"), { from: 2019, to: 2019 });
  assert.deepEqual(years("Sep 2025"), { from: 2025, to: 2025 });
  assert.deepEqual(years("2017"), { from: 2017, to: 2017 });
  assert.deepEqual(years("soon"), { from: null, to: null });
});

test("every date in the profile can be read", () => {
  for (const j of profile.experience) assert.ok(years(j.period).from, j.org);
  for (const p of profile.projects) assert.equal(years(p.when).from, p.from, p.name);
  for (const s of profile.stacks) assert.equal(years(s.when).from, s.from, s.where);
});

test("side projects come newest first, by month within a year", () => {
  const fake = { projects: [{ name: "a", when: "2025 – now" }, { name: "b", when: "Dec 2026 – now" }, { name: "c", when: "Sep 2025" }, { name: "d", when: "Jun – Aug 2026" }, { name: "e", when: "2024 – Jan 2026" }] };
  assert.deepEqual(newestProjects(fake).map((p) => p.name), ["b", "d", "c", "a", "e"]);
  assert.deepEqual(fake.projects.map((p) => p.name), ["a", "b", "c", "d", "e"]); // the profile is not reordered
  assert.equal(newestProjects(profile).length, profile.projects.length);
});

test("career spans: one bar per employer, the current one left open", () => {
  const spans = careerSpans(profile);
  assert.equal(spans.length, profile.experience.length);
  assert.equal(spans.filter((s) => s.to === null).length, 1);
  for (const s of spans) {
    assert.ok(s.label && s.from >= 1990, s.label);
    assert.ok(s.to === null || s.to >= s.from, s.label);
  }
});

test("a skill is matched on its name, ignoring case and a bracketed remark", () => {
  const fake = {
    stacks: [{ where: "Acme", when: "2020", what: "built", tools: ["Kafka (basics)", "ELK"] }, { where: "Other", when: "2021", what: "ran", tools: ["Java"] }],
    projects: [{ name: "Toy", when: "2025", tag: "demo", tools: ["kafka"] }, { name: "No tools", when: "2025", tag: "x" }],
  };
  assert.equal(baseSkill("Kafka (basics)"), "Kafka");
  assert.deepEqual(usedIn(fake, "KAFKA (streams)"), [
    { title: "Acme", when: "2020", what: "built" },
    { title: "Toy (side project)", when: "2025", what: "demo" },
  ]);
  assert.deepEqual(usedIn(fake, "Elasticsearch").map((f) => f.title), ["Acme"]); // listed there as ELK
  assert.deepEqual(usedIn(fake, "Rust"), []);
});

test("most listed skills point at a real engagement or side project", () => {
  const found = allSkills.filter((s) => usedIn(profile, s).length > 0);
  assert.ok(found.length >= allSkills.length * 0.8, `${found.length} of ${allSkills.length}`);
  for (const s of ["Elasticsearch", "Spring", "Angular"]) {
    if (allSkills.some((x) => baseSkill(x) === s)) assert.ok(usedIn(profile, s).length > 0, s);
  }
});
