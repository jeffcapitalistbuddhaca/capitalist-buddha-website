// T0040: Startup Strategy (CBSS) parity with Course 1, EFRA fixes. Run from the repo root:
//   node --import ./tests/cbss/register.mjs --test tests/cbss/parity.test.mjs
// No network: Stripe, Brevo and R2 are fakes. Emails are captured, never sent.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest as cbss } from "../../functions/api/cbss/[[path]].js";
import { onRequest as efra } from "../../functions/api/efra/[[path]].js";
import { typesFor } from "../../functions/api/auth-email.js";
import { build } from "../../lib/followups.js";
import { claimProblem, bestEnrolment, addMonths } from "../../lib/cbss.js";

const PLINK = "plink_TEST_CBSS", EPLINK = "plink_TEST_EFRA";
const BUYER = "jeff+cbssparity@capitalistbuddha.ca", JEFF = "jeff@capitalistbuddha.ca";
const HOST = "https://relaunch.example.pages.dev";
function fakeBucket() {
  const m = new Map();
  return {
    store: m,
    async head(k) { return m.has(k) ? {} : null; },
    async get(k) { return m.has(k) ? { json: async () => JSON.parse(m.get(k)) } : null; },
    async put(k, v) { if (m.has(k) && k.startsWith("enrol/")) throw new Error("overwrote " + k); m.set(k, String(v)); },
    async list({ prefix }) { return { objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; },
  };
}
const ENV = () => ({
  STRIPE_TEST_RESTRICTED_KEY: "rk_test_FAKE", STRIPE_RESTRICTED_KEY: "rk_live_FAKE", CBSS_PLINK_ID: PLINK, EFRA_PLINK_ID: EPLINK,
  "Brevo API Key": "brevo_FAKE", CONTACT_SENDER_EMAIL: "sender@example.test", CBSS_VIDEOS: fakeBucket(), COURSE_VIDEOS: fakeBucket(),
});
const DAY = 86400;
const session = (over = {}) => Object.assign({ id: "cs_test_one", status: "complete", payment_status: "paid", payment_link: PLINK,
  amount_total: 19900, currency: "usd", created: Math.floor(Date.now() / 1000) - DAY, customer_details: { email: BUYER, name: "Test Buyer" } }, over);

function fakeNet(sessions) {
  const mails = [];
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url.startsWith("https://api.stripe.com/v1/checkout/sessions/")) {
      const id = decodeURIComponent(url.split("/").pop());
      const s = sessions.find((x) => x.id === id);
      return s ? new Response(JSON.stringify(s)) : new Response("{}", { status: 404 });
    }
    if (url.startsWith("https://api.stripe.com/")) return new Response(JSON.stringify({ data: sessions, has_more: false }));
    if (url === "https://api.brevo.com/v3/smtp/email") { const b = JSON.parse(opts.body); mails.push({ to: b.to[0].email, subject: b.subject, html: b.htmlContent }); }
    return new Response("{}", { status: 200 });
  };
  return mails;
}
async function call(fn, env, path, { method = "GET", body } = {}) {
  const waits = [];
  const res = await fn({ request: new Request(HOST + path, { method, body: body ? JSON.stringify(body) : undefined }), env, waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return { status: res.status, body: await res.json() };
}
const claim = (env, id) => call(cbss, env, "/api/cbss/claim", { method: "POST", body: { session: id } });

// ---- 5. 100% promotion codes ----
test("5. CBSS: a 100% promotion code session (no_payment_required, complete) is accepted; unpaid/open are not", () => {
  assert.equal(claimProblem(session({ payment_status: "no_payment_required" }), PLINK), "");
  assert.equal(claimProblem(session({ payment_status: "unpaid" }), PLINK), "not_paid");
  assert.equal(claimProblem(session({ status: "open", payment_status: "no_payment_required" }), PLINK), "not_complete");
});
test("5. CBSS: claim of a 100%-promo session enrols the buyer", async () => {
  const env = ENV(); const s = session({ payment_status: "no_payment_required", amount_total: 0 }); fakeNet([s]);
  const r = await claim(env, s.id);
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(r.body.email, BUYER);
  assert.ok(env.CBSS_VIDEOS.store.has("enrol/" + BUYER + ".json"));
});
test("5. EFRA: a 100%-promo session is accepted (start email sent)", async () => {
  const env = ENV(); const s = session({ id: "cs_test_e1", payment_link: EPLINK, payment_status: "no_payment_required", amount_total: 0 }); const mails = fakeNet([s]);
  const r = await call(efra, env, "/api/efra/session?id=cs_test_e1");
  assert.equal(r.status, 200); assert.equal(r.body.email, BUYER);
  assert.ok(mails.some((m) => m.to === BUYER));
});

// ---- 3. Purchase notice to Jeff ----
test("3. CBSS: Jeff gets 'New Startup Strategy purchase: <name>' once per purchase; buyer gets the welcome", async () => {
  const env = ENV(); const s = session(); const mails = fakeNet([s]);
  await claim(env, s.id); await claim(env, s.id);
  const toJeff = mails.filter((m) => m.to === JEFF);
  assert.equal(toJeff.length, 1);
  assert.equal(toJeff[0].subject, "New Startup Strategy purchase: Test Buyer");
  assert.ok(toJeff[0].html.includes(BUYER) && toJeff[0].html.includes("199.00 USD") && toJeff[0].html.includes("Stripe test mode."));
  assert.equal(mails.filter((m) => m.to === BUYER && m.subject === "Welcome to Conscious Business: Startup Strategy").length, 1);
});
test("3. CBSS: no name at checkout -> subject uses the email", async () => {
  const env = ENV(); const s = session({ customer_details: { email: BUYER } }); const mails = fakeNet([s]);
  await claim(env, s.id);
  assert.equal(mails.find((m) => m.to === JEFF).subject, "New Startup Strategy purchase: " + BUYER);
});
test("3. EFRA: Jeff gets 'New Entrepreneurial Failure Risk Assessment purchase: <name>' once per purchase", async () => {
  const env = ENV(); const s = session({ id: "cs_test_e2", payment_link: EPLINK, amount_total: 37500 }); const mails = fakeNet([s]);
  await call(efra, env, "/api/efra/session?id=cs_test_e2"); await call(efra, env, "/api/efra/session?id=cs_test_e2");
  const toJeff = mails.filter((m) => m.to === JEFF);
  assert.equal(toJeff.length, 1);
  assert.equal(toJeff[0].subject, "New Entrepreneurial Failure Risk Assessment purchase: Test Buyer");
  assert.ok(toJeff[0].html.includes("375.00 USD"));
});

// ---- 4. Repurchase (Course 1 rule: 6 months from each payment, access while any purchase is active) ----
test("4. repurchase after expiry: new 6 months from the new payment; first record never overwritten", async () => {
  const env = ENV();
  const old = session({ id: "cs_test_old", created: Math.floor(Date.now() / 1000) - 250 * DAY });
  const now = session({ id: "cs_test_new", created: Math.floor(Date.now() / 1000) - DAY });
  fakeNet([old, now]);
  await claim(env, old.id);
  const first = env.CBSS_VIDEOS.store.get("enrol/" + BUYER + ".json");
  const r = await claim(env, now.id);
  assert.equal(r.status, 200);
  assert.equal(env.CBSS_VIDEOS.store.get("enrol/" + BUYER + ".json"), first, "first record unchanged");
  assert.ok(env.CBSS_VIDEOS.store.has("enrol/" + BUYER + "/cs_test_new.json"));
  assert.equal(r.body.expires_at, addMonths(new Date(now.created * 1000).toISOString(), 6));
  await claim(env, old.id); // replaying the old session changes nothing
  assert.equal(r.body.expires_at, (await claim(env, old.id)).body.expires_at);
});
test("4. repurchase while active: access runs to the later of the two end dates (not added together)", () => {
  const a = { expires_at: "2027-03-01T00:00:00.000Z" }, b = { expires_at: "2027-05-01T00:00:00.000Z" };
  assert.equal(bestEnrolment([a, b]), b);
  assert.equal(bestEnrolment([]), null);
});

// ---- 2. Emails ----
test("2. CBSS 30-day follow-up (twin of Course 1 email D) is queued at purchase, 30 days after payment", async () => {
  const env = ENV(); const s = session(); fakeNet([s]);
  await claim(env, s.id);
  const notes = [...env.COURSE_VIDEOS.store.entries()].filter(([k]) => k.startsWith("followups/queue/SD-")).map(([, v]) => JSON.parse(v));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].email, BUYER);
  assert.equal(notes[0].due, s.created * 1000 + 30 * DAY * 1000);
});
test("2. CBSS free Module 15 sign-up queues day-15 (SB) and day-29 (SC) follow-ups once", async () => {
  const env = ENV(); fakeNet([]);
  const body = { email: BUYER, consent: true };
  await call(cbss, env, "/api/cbss/free-signup", { method: "POST", body });
  await call(cbss, env, "/api/cbss/free-signup", { method: "POST", body });
  const notes = [...env.COURSE_VIDEOS.store.entries()].filter(([k]) => k.startsWith("followups/queue/")).map(([, v]) => JSON.parse(v));
  assert.deepEqual(notes.map((n) => n.type).sort(), ["SB", "SC"]);
  const sb = notes.find((n) => n.type === "SB"), sc = notes.find((n) => n.type === "SC");
  assert.ok(Math.abs(sb.due - (Date.now() + 15 * DAY * 1000)) < 60000);
  assert.ok(Math.abs(sc.due - (Date.now() + 29 * DAY * 1000)) < 60000);
});
test("2. SB/SC are skipped for someone who bought CBSS; sent otherwise", async () => {
  const env = ENV(); fakeNet([]);
  const n = { email: BUYER, name: "" };
  assert.equal(await build("SB", n).skip(env, BUYER), false);
  env.CBSS_VIDEOS.store.set("enrol/" + BUYER + ".json", "{}");
  assert.equal(await build("SB", n).skip(env, BUYER), true);
  assert.equal(await build("SC", n).skip(env, BUYER), true);
});
test("2. CBSS follow-up texts: Module 15 wording, CBSS link; Course 1 B/C/D unchanged", () => {
  const n = { email: BUYER, name: "" };
  const sb = build("SB", n), sc = build("SC", n), sd = build("SD", n);
  assert.equal(sb.subject, "Halfway through your free module");
  assert.ok(sb.body().includes("Module 15, Business problem") && sb.body().includes("/startup-strategy.html"));
  assert.equal(sc.subject, "Your free module closes tomorrow");
  assert.ok(sc.body().includes("Module 15, Business problem") && !sc.body().includes("Module 7"));
  assert.equal(sd.subject, "A month in: where do you stand?");
  assert.ok(sd.body().includes("a month into Conscious Business: Startup Strategy"));
  // Course 1 regression
  assert.ok(build("B", n).body().includes("Module 7, Finding your passion"));
  assert.ok(build("C", n).body().includes("Module 7, Finding your passion"));
  assert.ok(build("D", n).body().includes("a month into the Conscious Business Course"));
});
test("2. confirm-email and password-reset: CBSS wording with course=cbss; Course 1 wording unchanged", () => {
  const c1 = typesFor(undefined), c2 = typesFor("cbss");
  assert.equal(c1.verify.subject, "Confirm your email for the Conscious Business Course");
  assert.equal(c1.reset.subject, "Reset your Conscious Business Course password");
  assert.equal(c1.signin.subject, "Your sign-in link for Capitalist Buddha");
  assert.equal(c2.verify.subject, "Confirm your email for Conscious Business: Startup Strategy");
  assert.equal(c2.reset.subject, "Reset your Conscious Business: Startup Strategy password");
  assert.equal(c2.signin, c1.signin);
  assert.ok(c2.verify.body("a@b.c", "L").includes("Conscious Business: Startup Strategy account"));
  assert.ok(c1.verify.body("a@b.c", "L").includes("Conscious Business Course account"));
  assert.equal(c1.reset.req, "PASSWORD_RESET"); assert.equal(c2.reset.req, "PASSWORD_RESET");
});

// ---- 1. Accounts + password reset (page wiring) ----
const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
test("1. CBSS start page creates an email+password account and sends the CBSS confirm-email (Course 1 flow)", () => {
  const js = read("js/cbss-start.js"), html = read("startup-strategy-start.html");
  assert.ok(js.includes("createUserWithEmailAndPassword") && js.includes('sendBrandedAuthEmail("verify", email, location.origin + COURSE, "cbss")'));
  assert.ok(js.includes("auth/email-already-in-use") && js.includes('sendBrandedAuthEmail("reset"'));
  assert.ok(html.includes('id="si-password"') && html.includes('id="si-confirm"') && html.includes("Complete Setup &amp; Access Course"));
});
test("1. CBSS course page: password login + Forgot password -> reset-password.html?course=cbss", () => {
  const html = read("startup-strategy-course.html"), js = read("js/cbss-course.js");
  assert.ok(html.includes('id="login-password"') && html.includes('href="/reset-password.html?course=cbss"'));
  assert.ok(js.includes("signInWithEmailAndPassword"));
});
test("1. reset page: course=cbss uses CBSS wording; without it the Course 1 call is unchanged", () => {
  const html = read("reset-password.html");
  assert.ok(html.includes('sendBrandedAuthEmail("reset", email, location.origin + "/?tab=login")'));
  assert.ok(html.includes('sendBrandedAuthEmail("reset", email, location.origin + back, "cbss")'));
  // T0050: the page-level "Back to login" link was replaced by the top menu; with ?course=cbss its Log in link points back to the CBSS course page.
  assert.ok(html.includes('<a class="tab-btn" href="/#login">Log in</a>'));
  assert.ok(html.includes(`if (cbss) { const login = document.querySelector('nav.tabs a[href="/#login"]'); if (login) login.href = back; }`));
});
test("1. Log in tab: CBSS-only owners see their course instead of the login form", () => {
  const html = read("index.html"), auth = read("js/auth.js"), free = read("js/cbss-free.js");
  assert.ok(html.includes('id="cbss-only"') && html.includes('id="cbss-owned"'));
  assert.ok(auth.includes("window.cbCbssCheck") && free.includes("window.cbCbssCheck ="));
});

// ---- 6. EFRA ----
test("6. EFRA consent label is Jeff's wording; no placeholder left", () => {
  const js = read("js/efra.js");
  assert.ok(js.includes("Yes, you may use my responses for this research."));
  assert.ok(!js.includes("JEFF TO SUPPLY"));
});
test("6. no EFRA page, script or email links to book.html or a paid booking", () => {
  for (const f of ["efra.html", "efra-full.html", "efra-start.html", "efra-report.html", "js/efra.js", "js/efra-auth.js", "js/efra-free.js", "js/efra-report.js", "js/efra-text.js", "js/efra-data.js", "functions/api/efra/[[path]].js"]) {
    const t = read(f);
    assert.ok(!/book\.html|\/api\/book|one-on-one/i.test(t), f);
  }
  assert.ok(read("js/efra-report.js").includes("https://calendly.com/jeff-capitalistbuddha/entrepreneurial-failure-risk-results-review"));
});
