// EFRA scoring unit tests (EFRA_Build_Spec_v1 section 11, items 1-3; task T0037). Run from the repo root:
//   node --test tests/efra/efra-scoring.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  DIMENSIONS, riskScore, round1, bandOf, scoreShort, scoreFull, shortItemsFor, fullItemsFor,
  fullDimensionsFor, missingItems, firstSentence, REPORT_ORDER, itemText, ALL_ITEMS,
} from "../../js/efra-data.js";

const fill = (items, v) => Object.fromEntries(items.map((n) => [n, v]));

test("1. document example: dimension 2, raw 2,6,3,5,2 -> risk 2,2,3,3,2 -> mean 2.4, Low", () => {
  const raw = { 22: 2, 23: 6, 24: 3, 25: 5, 26: 2 };
  const risk = [22, 23, 24, 25, 26].map((n) => riskScore(n, raw[n]));
  assert.deepEqual(risk, [2, 2, 3, 3, 2]);
  const answers = Object.assign(fill(fullItemsFor(true), 4), raw);
  const r = scoreFull(answers, true);
  assert.equal(r.domains.finance.score, 2.4);
  assert.equal(r.domains.finance.band, "low");
});

test("2. rounding at the boundaries (round-half-up): 3.55 -> 3.6 Moderate; 5.05 -> 5.1 High", () => {
  assert.equal(round1(3.55), 3.6); assert.equal(bandOf(3.55), "moderate");
  assert.equal(round1(5.05), 5.1); assert.equal(bandOf(5.05), "high");
  assert.equal(round1(3.5), 3.5);  assert.equal(bandOf(3.5), "low");
  assert.equal(round1(3.549), 3.5); assert.equal(bandOf(3.549), "low");
  assert.equal(round1(5.0), 5.0);  assert.equal(bandOf(5.0), "moderate");
  assert.equal(round1(5.049), 5.0); assert.equal(bandOf(5.049), "moderate");
  // computed means that land exactly on the boundary (floating point): 71/20 = 3.55, 101/20 = 5.05
  assert.equal(bandOf(71 / 20), "moderate"); assert.equal(bandOf(101 / 20), "high");
  assert.equal(bandOf(1), "low"); assert.equal(bandOf(7), "high");
});

test("2b. a real short-form score at a boundary rounds half-up", () => {
  // multi founder, 12 items: risk sum 40 -> 3.33 -> 3.3 Low; sum 43 -> 3.58 -> 3.6 Moderate
  const items = shortItemsFor(true);
  const a = fill(items, 4);                       // all 4 -> risk 4 each = 48
  a[17] = 1; a[22] = 1; a[28] = 2;                // protective 1+1+2 instead of 4+4+4 -> sum 48 - 8 = 40
  let s = scoreShort(a, true);
  assert.equal(s.n, 12);
  assert.equal(s.mean, 40 / 12); assert.equal(s.score, 3.3); assert.equal(s.band, "low");
  a[28] = 5; s = scoreShort(a, true);              // sum 43 -> 3.58 -> 3.6
  assert.equal(s.score, 3.6); assert.equal(s.band, "moderate");
});

test("3. sole founder vs more than one founder: item counts and divisors", () => {
  assert.equal(shortItemsFor(true).length, 12);
  assert.equal(shortItemsFor(false).length, 10);
  assert.ok(!shortItemsFor(false).includes(104) && !shortItemsFor(false).includes(113));
  assert.equal(fullItemsFor(true).length, 113);
  assert.equal(fullItemsFor(false).length, 103);
  assert.equal(fullDimensionsFor(true).length, 12);
  assert.equal(fullDimensionsFor(false).length, 10);
  assert.ok(!fullDimensionsFor(false).some((d) => d.key === "team" || d.key === "conflict"));

  // Short: divisor 12 vs 10. Risk-increasing items (72, 91, 113, 115) answered 1 -> risk 7; protective answered 1 -> risk 1.
  const multi = fill(shortItemsFor(true), 1);      // risk: 8 protective x1 + 4 risk-increasing x7 = 36 -> 36/12 = 3.0
  assert.equal(scoreShort(multi, true).mean, 36 / 12);
  const sole = fill(shortItemsFor(false), 1);      // 7 protective x1 + 3 x7 = 28 -> 28/10 = 2.8
  const rs = scoreShort(sole, false);
  assert.equal(rs.n, 10); assert.equal(rs.mean, 28 / 10); assert.equal(rs.score, 2.8);

  // Full: overall = mean of the unrounded applicable dimension means (12 vs 10 dimensions).
  const fm = scoreFull(fill(fullItemsFor(true), 1), true);
  // dimension means with every answer 1: protective-only dims = 1; all-reversed dims = 7; finance = (1+7+1+7+1)/5 = 3.4; resil = (1+7+1+7+1+7)/6 = 4
  const want = { humcap: 1, finance: 3.4, market: 1, legit: 1, engage: 1, flex: 1, bias: 7, resil: 4, das: 7, team: 1, conflict: 7, burnout: 7 };
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(fm.domains[k].mean - v) < 1e-12, k);
  assert.equal(Object.keys(fm.domains).length, 12);
  assert.ok(Math.abs(fm.overall.mean - 41.4 / 12) < 1e-12);
  assert.equal(fm.overall.score, 3.5); assert.equal(fm.overall.band, "low");
  assert.equal(fm.items, 113);
  const fs = scoreFull(fill(fullItemsFor(false), 1), false);
  assert.equal(Object.keys(fs.domains).length, 10);
  assert.ok(Math.abs(fs.overall.mean - 33.4 / 10) < 1e-12);
  assert.equal(fs.overall.score, 3.3); assert.equal(fs.items, 103);
  // Sole founder: answers to items 104-113 are ignored, never required
  assert.deepEqual(missingItems(fullItemsFor(false), fill(fullItemsFor(false), 3)), []);
});

test("4. a missing answer blocks scoring (no neutral answer is filled in)", () => {
  const a = fill(fullItemsFor(true), 4); delete a[57];
  assert.throws(() => scoreFull(a, true), (e) => e.message === "incomplete" && e.missing.includes(57));
  const s = fill(shortItemsFor(true), 4); delete s[113];
  assert.throws(() => scoreShort(s, true), (e) => e.missing.length === 1 && e.missing[0] === 113);
  const bad = fill(shortItemsFor(false), 4); bad[17] = 0;
  assert.throws(() => scoreShort(bad, false));
});

test("data: 113 items with text, numbering 6-119 without 103, template report order, free first sentences", () => {
  assert.equal(ALL_ITEMS.length, 113);
  assert.ok(!ALL_ITEMS.includes(103) && Math.min(...ALL_ITEMS) === 6 && Math.max(...ALL_ITEMS) === 119);
  assert.ok(ALL_ITEMS.every((n) => typeof itemText(n) === "string" && itemText(n).length > 10));
  assert.deepEqual(REPORT_ORDER, ["humcap", "finance", "market", "legit", "team", "engage", "conflict", "flex", "bias", "resil", "das", "burnout"]);
  assert.deepEqual([...REPORT_ORDER].sort(), DIMENSIONS.map((d) => d.key).sort());
  assert.equal(firstSentence("moderate"), "You show a moderate overall risk profile, with a mix of strengths and specific areas of vulnerability across the factors most associated with venture failure.");
  assert.ok(firstSentence("low").endsWith("psychological stability.") && firstSentence("high").endsWith("elevated at the same time."));
});
