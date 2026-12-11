// Profile queries: the questions the page and the Worker both ask of
// profile.json, answered in one place. Pure functions of the profile, so
// they are tested against the real file under `npm test`.
//
//   years(text)              -> { from, to }   years in a period; to is null while it is still going
//   newestProjects(profile)  -> side projects, most recently started first
//   careerSpans(profile)     -> [{ label, note, from, to }] one bar per employer
//   usedIn(profile, skill)   -> [{ title, when, what }] engagements and side projects that list the skill
//   baseSkill(skill)         -> the skill's name without a bracketed remark

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// Periods are written by hand: "Jun 2021 – Mar 2022", "Sep – Oct 2019",
// "2025 – now", "Sep 2025", "2017".
export function years(text) {
  const found = String(text).match(/\d{4}/g) || [];
  const from = found.length ? Number(found[0]) : null;
  return { from, to: /\b(now|present)\b/i.test(text) ? null : found.length ? Number(found.at(-1)) : null };
}
// Months since year 0 at the start of a period, for putting periods in order.
// The month is the first one named before the first year; January if none.
function startMonth(text) {
  const { from } = years(text);
  if (!from) return 0;
  const before = String(text).split(/\d{4}/)[0].toLowerCase();
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}`).test(before));
  return from * 12 + Math.max(0, month);
}

export const newestProjects = (profile) =>
  [...profile.projects].sort((a, b) => startMonth(b.when) - startMonth(a.when));

export const careerSpans = (profile) =>
  profile.experience.map((j) => ({ label: j.org, note: j.client, ...years(j.period) }));

// A skill may carry a remark ("Kafka (basics)"), and some tool lists use
// another name for the same thing.
export const baseSkill = (skill) => skill.replace(/\s*\(.*\)$/, "");
const key = (t) => baseSkill(t).toLowerCase();
const ALIAS = { elasticsearch: ["elk"], spring: ["spring boot", "spring cloud"], angular: ["angularjs"] };

export function usedIn(profile, skill) {
  const want = [key(skill), ...(ALIAS[key(skill)] || [])];
  const has = (tools) => (tools || []).some((t) => want.includes(key(t)));
  return [
    ...profile.stacks.filter((s) => has(s.tools)).map((s) => ({ title: s.where, when: s.when, what: s.what })),
    ...profile.projects.filter((p) => has(p.tools)).map((p) => ({ title: `${p.name} (side project)`, when: p.when, what: p.tag })),
  ];
}
