// js/efra-data.js - Entrepreneurial Failure Risk Assessment (EFRA): items, dimensions and scoring.
// Used by the free version (js/efra-free.js), the full version (js/efra.js, js/efra-report.js)
// and the server (functions/api/efra/[[path]].js). Wording comes only from js/efra-text.js (Jeff's documents).
//
// Scale (same for every item; the REVERSE of the CDRA scale):
//   1 Strongly agree ... 7 Strongly disagree.
// Risk score: protective item = x; risk-increasing item = 8 - x (EFRA_Short_Form_Final / Final questionnaire).
import { ITEMS, REPORT_DIMS, OVERALL_TEXT } from "./efra-text.js"; // no ?v= here: the server bundle imports this file too

export const SCALE_ENDS = ["Strongly agree", "Strongly disagree"];
export const FOUNDER_QUESTION = "Is your business run by one founder or more than one?";
export const FOUNDER_OPTIONS = [["one", "One founder"], ["multi", "More than one founder"]];
export const BAND_LABEL = { low: "Low", moderate: "Moderate", high: "High" };

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// Dimensions in questionnaire order (Entrepreneurial_Failure_Risk_Assessment_Final, item coding key).
// rev = items scored as 8 - x. The document's reversals for 22, 24, 26, 81, 83, 85 are already in this table.
export const DIMENSIONS = [
  { key: "humcap",   items: range(6, 21),    rev: [] },
  { key: "finance",  items: range(22, 26),   rev: [23, 25] },
  { key: "market",   items: range(27, 37),   rev: [] },
  { key: "legit",    items: range(38, 43),   rev: [] },
  { key: "engage",   items: range(44, 58),   rev: [] },
  { key: "flex",     items: range(59, 64),   rev: [] },
  { key: "bias",     items: range(65, 79),   rev: range(65, 79) },
  { key: "resil",    items: range(80, 85),   rev: [81, 83, 85] },
  { key: "das",      items: range(86, 102),  rev: range(86, 102) },
  { key: "team",     items: range(104, 108), rev: [], multi: true },
  { key: "conflict", items: range(109, 113), rev: range(109, 113), multi: true },
  { key: "burnout",  items: range(114, 119), rev: range(114, 119) },
];
const REV = new Set(DIMENSIONS.flatMap((d) => d.rev));
export const ALL_ITEMS = DIMENSIONS.flatMap((d) => d.items);
export const itemText = (n) => ITEMS[String(n)];

// Free short version (EFRA_Short_Form_Final): sole founders omit items 104 and 113.
export const SHORT_ITEMS = [17, 22, 28, 40, 55, 60, 72, 82, 91, 104, 113, 115];
const SHORT_MULTI_ONLY = new Set([104, 113]);

// Report order and text: the template's order (EFRA_Report_Text_you_v2.txt).
export const REPORT_ORDER = REPORT_DIMS.map((d) => d.key);
export const DIM_BY_KEY = Object.fromEntries(REPORT_DIMS.map((d) => [d.key, d]));

export function riskScore(item, x) { return REV.has(item) ? 8 - x : x; }

// Round to one decimal, round-half-up (3.55 -> 3.6). The tiny epsilon absorbs binary floating-point error
// (e.g. a true 3.55 stored as 3.5499999).
export function round1(x) { return Math.floor(x * 10 + 0.5 + 1e-9) / 10; }

// Low 1.0-3.5, Moderate 3.6-5.0, High 5.1-7.0, applied to the rounded mean.
export function bandOf(x) { const r = round1(x); return r <= 3.5 ? "low" : r <= 5.0 ? "moderate" : "high"; }

const valid = (v) => Number.isInteger(v) && v >= 1 && v <= 7;

export function shortItemsFor(multi) { return SHORT_ITEMS.filter((n) => multi || !SHORT_MULTI_ONLY.has(n)); }
export function fullDimensionsFor(multi) { return DIMENSIONS.filter((d) => multi || !d.multi); }
export function fullItemsFor(multi) { return fullDimensionsFor(multi).flatMap((d) => d.items); }

// answers: { "<item number>": 1..7 }. Returns the item numbers still unanswered (empty = complete).
export function missingItems(items, answers) {
  return items.filter((n) => !valid(Number(answers && answers[n])));
}

// Free version: overall index = sum of risk scores / 12 (more than one founder) or / 10 (sole founder).
export function scoreShort(answers, multi) {
  const items = shortItemsFor(multi);
  const miss = missingItems(items, answers);
  if (miss.length) throw Object.assign(new Error("incomplete"), { missing: miss });
  const sum = items.reduce((t, n) => t + riskScore(n, Number(answers[n])), 0);
  const mean = sum / items.length;
  return { mean, score: round1(mean), band: bandOf(mean), n: items.length };
}

// Full version: each dimension = mean of its risk scores (band from the rounded mean);
// overall = mean of the UNROUNDED applicable dimension means, each dimension weighted equally (Jeff, 3 Dec).
export function scoreFull(answers, multi) {
  const dims = fullDimensionsFor(multi);
  const miss = missingItems(dims.flatMap((d) => d.items), answers);
  if (miss.length) throw Object.assign(new Error("incomplete"), { missing: miss });
  const domains = {};
  for (const d of dims) {
    const mean = d.items.reduce((t, n) => t + riskScore(n, Number(answers[n])), 0) / d.items.length;
    domains[d.key] = { mean, score: round1(mean), band: bandOf(mean) };
  }
  const means = Object.values(domains).map((x) => x.mean);
  const mean = means.reduce((a, b) => a + b, 0) / means.length;
  return { multi: !!multi, domains, overall: { mean, score: round1(mean), band: bandOf(mean) }, items: dims.reduce((t, d) => t + d.items.length, 0) };
}

// Free result: the first sentence of the matching overall paragraph (Jeff, 3 Dec, answer 4).
export function firstSentence(band) {
  const t = OVERALL_TEXT[band] || "";
  const i = t.indexOf(". ");
  return i < 0 ? t : t.slice(0, i + 1);
}
