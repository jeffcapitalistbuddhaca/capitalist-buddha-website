// Unit tests for CBSS enrolment (task T0036). Run from the repo root:
//   node --import ./tests/cbss/register.mjs --test tests/cbss/cbss.test.mjs
// No network: Stripe, Brevo and R2 are replaced by fakes.
import test from "node:test";
import assert from "node:assert/strict";
import { stripeKeyFor, claimProblem, enrolmentFor, enrolmentActive, freeDaysLeft, mediaKeyOk, addMonths } from "../../lib/cbss.js";
import { onRequest } from "../../functions/api/cbss/[[path]].js";

const PLINK = "plink_TEST_CBSS";
const ENV = () => ({
  STRIPE_TEST_RESTRICTED_KEY: "rk_test_FAKE", STRIPE_RESTRICTED_KEY: "rk_live_FAKE", CBSS_PLINK_ID: PLINK,
  CBSS_VIDEOS: fakeBucket(),
});
function fakeBucket() {
  const m = new Map();
  return {
    store: m,
    async head(k) { return m.has(k) ? {} : null; },
    async get(k) { return m.has(k) ? { json: async () => JSON.parse(m.get(k)) } : null; },
    async put(k, v) { m.set(k, String(v)); },
  };
}
function session(over = {}) {
  return Object.assign({ id: "cs_test_abc", status: "complete", payment_status: "paid", payment_link: PLINK,
    created: 1764800000, customer_details: { email: "Jeff+CBSStest@capitalistbuddha.ca", name: "Test Buyer" } }, over);
}
async function runClaim(env, s, sessionId = s.id) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), auth: opts.headers && opts.headers.Authorization });
    if (String(url).startsWith("https://api.stripe.com/")) return new Response(JSON.stringify(s), { status: 200 });
    return new Response("{}", { status: 200 }); // Brevo (not configured in these tests anyway)
  };
  const waits = [];
  const res = await onRequest({
    request: new Request("https://relaunch.example.pages.dev/api/cbss/claim", { method: "POST", body: JSON.stringify({ session: sessionId }) }),
    env, waitUntil: (p) => waits.push(p),
  });
  await Promise.all(waits);
  return { status: res.status, body: await res.json(), calls };
}

test("cs_test_ session uses the test key; cs_live_ uses the live key", () => {
  const env = ENV();
  assert.equal(stripeKeyFor("cs_test_123", env), "rk_test_FAKE");
  assert.equal(stripeKeyFor("cs_live_123", env), "rk_live_FAKE");
});

test("claim: cs_test session is fetched with the TEST key and enrols", async () => {
  const env = ENV();
  const r = await runClaim(env, session());
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.calls[0].auth, "Bearer rk_test_FAKE");
  const rec = JSON.parse(env.CBSS_VIDEOS.store.get("enrol/jeff+cbsstest@capitalistbuddha.ca.json"));
  assert.equal(rec.session, "cs_test_abc");
  assert.equal(rec.expires_at, addMonths(rec.paid_at, 6));
  assert.ok(env.CBSS_VIDEOS.store.has("welcome/cs_test_abc"));
});

test("claim: live session is fetched with the LIVE key", async () => {
  const env = ENV();
  const r = await runClaim(env, session({ id: "cs_live_xyz" }));
  assert.equal(r.calls[0].auth, "Bearer rk_live_FAKE");
  assert.equal(r.status, 200);
});

test("claim: wrong payment link is rejected and nothing is written", async () => {
  const env = ENV();
  const r = await runClaim(env, session({ payment_link: "plink_OTHER_PRODUCT" }));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "wrong_product");
  assert.equal(env.CBSS_VIDEOS.store.size, 0);
});

test("claim: Course 1 checkout (no payment link) is rejected", async () => {
  const env = ENV();
  const r = await runClaim(env, session({ payment_link: null }));
  assert.equal(r.status, 403);
  assert.equal(env.CBSS_VIDEOS.store.size, 0);
});

test("claim: unpaid session is rejected", async () => {
  const env = ENV();
  const r = await runClaim(env, session({ payment_status: "unpaid" }));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "not_paid");
  assert.equal(env.CBSS_VIDEOS.store.size, 0);
});

test("claim: open (not complete) session is rejected", async () => {
  const env = ENV();
  const r = await runClaim(env, session({ status: "open" }));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "not_complete");
});

test("claim: existing enrolment is never overwritten; welcome sent once per session", async () => {
  const env = ENV();
  await runClaim(env, session());
  const first = env.CBSS_VIDEOS.store.get("enrol/jeff+cbsstest@capitalistbuddha.ca.json");
  await runClaim(env, session({ id: "cs_test_second", created: 1790000000 }));
  assert.equal(env.CBSS_VIDEOS.store.get("enrol/jeff+cbsstest@capitalistbuddha.ca.json"), first);
  const again = await runClaim(env, session());
  assert.equal(again.status, 200);
  assert.equal([...env.CBSS_VIDEOS.store.keys()].filter((k) => k.startsWith("welcome/")).length, 2);
});

test("claim: malformed session id is rejected before calling Stripe", async () => {
  const env = ENV();
  const r = await runClaim(env, session(), "not-a-session");
  assert.equal(r.status, 400);
  assert.equal(r.calls.length, 0);
});

test("access rules: 6 months, 30 free days, media keys", () => {
  assert.equal(claimProblem(session(), PLINK), "");
  assert.equal(claimProblem(session(), ""), "not_configured");
  const e = enrolmentFor(session());
  assert.ok(enrolmentActive(e, Date.parse(e.paid_at) + 1000));
  assert.ok(!enrolmentActive(e, Date.parse(e.expires_at) + 1000));
  assert.equal(addMonths("2026-08-31T10:00:00.000Z", 6), "2027-02-28T10:00:00.000Z");
  const now = Date.parse("2026-12-03T00:00:00Z");
  assert.equal(freeDaysLeft({ started: "2026-12-03T00:00:00Z" }, now), 30);
  assert.equal(freeDaysLeft({ started: "2026-11-01T00:00:00Z" }, now), 0);
  assert.ok(mediaKeyOk("videos/module15-meditation.mp4"));
  assert.ok(mediaKeyOk("panels/module3/panel-4.png"));
  assert.ok(!mediaKeyOk("enrol/someone@example.com.json"));
  assert.ok(!mediaKeyOk("free/someone@example.com.json"));
  assert.ok(!mediaKeyOk("videos/module16-explanation.mp4"));
  assert.ok(!mediaKeyOk("videos/../enrol/x.json"));
});

test("free signup: honeypot, consent, record once", async () => {
  const env = ENV();
  globalThis.fetch = async () => new Response("{}", { status: 200 });
  const call = async (b) => {
    const r = await onRequest({ request: new Request("https://x.pages.dev/api/cbss/free-signup", { method: "POST", body: JSON.stringify(b) }), env, waitUntil() {} });
    return { status: r.status, body: await r.json() };
  };
  assert.deepEqual((await call({ email: "a@b.co", consent: true, website: "spam" })).body, { ok: true });
  assert.equal(env.CBSS_VIDEOS.store.size, 0);
  assert.equal((await call({ email: "a@b.co", consent: false })).status, 400);
  assert.equal((await call({ email: "bad", consent: true })).status, 400);
  const first = await call({ email: "Jeff+cbsstest@capitalistbuddha.ca", consent: true });
  assert.equal(first.body.already, false);
  const rec = env.CBSS_VIDEOS.store.get("free/jeff+cbsstest@capitalistbuddha.ca.json");
  const second = await call({ email: "jeff+cbsstest@capitalistbuddha.ca", consent: true });
  assert.equal(second.body.already, true);
  assert.equal(env.CBSS_VIDEOS.store.get("free/jeff+cbsstest@capitalistbuddha.ca.json"), rec);
});

// T0045: Jeff's Test A. Buyer jeff+cbss1@... (plus sign) created a password account, confirmed the email and opened
// the course page, which showed the generic error. Purchase with '+' and capitals must be found by the modules
// route, and a token minted before the email was confirmed must be answered with a clear reason.
async function runModules(env, payload) {
  const now = Math.floor(Date.now() / 1000);
  globalThis.__joseVerify = async () => {
    if (payload === "expired") { const e = new Error("\"exp\" claim timestamp check failed"); e.code = "ERR_JWT_EXPIRED"; throw e; }
    return Object.assign({ sub: "uid1", iat: now - 60, auth_time: now - 60, exp: now + 3000 }, payload);
  };
  globalThis.fetch = async () => new Response("{}", { status: 200 }); // Google certificates
  try {
    const r = await onRequest({
      request: new Request("https://x.pages.dev/api/cbss/modules", { headers: { authorization: "Bearer a.b.c" } }),
      env: Object.assign(env, { FIREBASE_AUTH_PROJECT_ID: "proj" }), waitUntil() {},
    });
    return { status: r.status, body: await r.json() };
  } finally { delete globalThis.__joseVerify; }
}

test("modules: purchase with '+' and capitals is found by the signed-in (lowercase or mixed-case) email", async () => {
  const env = ENV();
  env.CBSS_VIDEOS.list = async () => ({ objects: [], truncated: false });
  await runClaim(env, session({ created: Math.floor(Date.now() / 1000), customer_details: { email: "Jeff+CBSS1@CapitalistBuddha.ca", name: "T" } }));
  assert.ok(env.CBSS_VIDEOS.store.has("enrol/jeff+cbss1@capitalistbuddha.ca.json"));
  for (const email of ["jeff+cbss1@capitalistbuddha.ca", "Jeff+CBSS1@capitalistbuddha.ca"]) {
    const r = await runModules(env, { email, email_verified: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.status.enrolled, true);
    assert.ok(r.body.modules.length > 1);
  }
});

test("modules: token from before the email was confirmed -> 401 not_verified; expired token -> 401 expired", async () => {
  const env = ENV();
  const unverified = await runModules(env, { email: "jeff+cbss1@capitalistbuddha.ca", email_verified: false });
  assert.deepEqual([unverified.status, unverified.body.error, unverified.body.reason], [401, "login", "not_verified"]);
  const expired = await runModules(env, "expired");
  assert.deepEqual([expired.status, expired.body.reason], [401, "expired"]);
  const none = await onRequest({ request: new Request("https://x.pages.dev/api/cbss/modules"), env, waitUntil() {} });
  assert.deepEqual([none.status, (await none.json()).reason], [401, "no_token"]);
});
