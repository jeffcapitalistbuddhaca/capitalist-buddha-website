// EFRA server API tests (task T0037). Run from the repo root:
//   node --import ./tests/cbss/register.mjs --test tests/efra/efra-api.test.mjs
// No network: Stripe, Brevo and R2 are fakes. Emails are captured, never sent.
import test from "node:test";
import assert from "node:assert/strict";
import { onRequest, signedIn, stripeKeyFor, isPaid, missingFor, clean } from "../../functions/api/efra/[[path]].js";
import { fullItemsFor, shortItemsFor } from "../../js/efra-data.js";

const PLINK = "plink_TEST_EFRA";
const BUYER = "jeff+efratest@capitalistbuddha.ca";
const HOST = "https://relaunch.example.pages.dev";
function fakeBucket() {
  const m = new Map();
  return {
    store: m,
    async head(k) { return m.has(k) ? {} : null; },
    async get(k) { return m.has(k) ? { json: async () => JSON.parse(m.get(k)) } : null; },
    async put(k, v) { m.set(k, String(v)); },
  };
}
const ENV = () => ({
  STRIPE_TEST_RESTRICTED_KEY: "rk_test_FAKE", STRIPE_RESTRICTED_KEY: "rk_live_FAKE", EFRA_PLINK_ID: PLINK,
  "Brevo API Key": "brevo_FAKE", CONTACT_SENDER_EMAIL: "sender@example.test", COURSE_VIDEOS: fakeBucket(),
});
const session = (over = {}) => Object.assign({ id: "cs_test_efra1", status: "complete", payment_status: "paid", payment_link: PLINK,
  created: 1764800000, customer_details: { email: BUYER, name: "Test Buyer" } }, over);

function fakeNet(s) {
  const calls = [], mails = [];
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    calls.push({ url, auth: opts.headers && opts.headers.Authorization });
    if (url.startsWith("https://api.stripe.com/v1/checkout/sessions?")) return new Response(JSON.stringify({ data: s ? [s] : [], has_more: false }));
    if (url.startsWith("https://api.stripe.com/")) return s ? new Response(JSON.stringify(s)) : new Response("{}", { status: 404 });
    if (url === "https://api.brevo.com/v3/smtp/email") { const b = JSON.parse(opts.body); mails.push({ to: b.to[0].email, subject: b.subject, html: b.htmlContent }); }
    return new Response("{}", { status: 200 });
  };
  return { calls, mails };
}
async function call(env, path, { method = "GET", body, user } = {}) {
  const waits = [];
  const ctx = { request: new Request(HOST + path, { method, body: body ? JSON.stringify(body) : undefined }), env, waitUntil: (p) => waits.push(p) };
  const route = path.split("?")[0].replace(/^\/api\/efra\/?/, "");
  const res = user ? await signedIn(ctx, user, route) : await onRequest(ctx);
  await Promise.all(waits);
  return { status: res.status, body: await res.json() };
}
const fill = (items, v) => Object.fromEntries(items.map((n) => [String(n), v]));

test("Stripe key: cs_test_ -> STRIPE_TEST_RESTRICTED_KEY, otherwise STRIPE_RESTRICTED_KEY", () => {
  const env = ENV();
  assert.equal(stripeKeyFor("cs_test_abc", env), "rk_test_FAKE");
  assert.equal(stripeKeyFor("cs_live_abc", env), "rk_live_FAKE");
});

test("payment must come through EFRA_PLINK_ID, complete and paid", () => {
  const env = ENV();
  assert.equal(isPaid(session(), env), true);
  assert.equal(isPaid(session({ payment_link: "plink_CDRA" }), env), false);
  assert.equal(isPaid(session({ status: "open" }), env), false);
  assert.equal(isPaid(session({ payment_status: "unpaid" }), env), false);
  assert.equal(isPaid(session(), Object.assign(ENV(), { EFRA_PLINK_ID: "" })), false);
});

test("session lookup: test key used, start email sent once to the buyer (and one purchase notice to Jeff)", async () => {
  const env = ENV(); const net = fakeNet(session());
  const r1 = await call(env, "/api/efra/session?id=cs_test_efra1");
  assert.equal(r1.status, 200); assert.equal(r1.body.email, BUYER);
  assert.equal(net.calls.find((c) => c.url.startsWith("https://api.stripe.com/")).auth, "Bearer rk_test_FAKE");
  await call(env, "/api/efra/session?id=cs_test_efra1");
  assert.deepEqual(net.mails.map((m) => m.to), [BUYER, "jeff@capitalistbuddha.ca"]); // T0040: + purchase notice to Jeff
  assert.match(net.mails[0].subject, /Entrepreneurial Failure Risk Assessment: start or continue any time/);
  assert.ok(net.mails[0].html.includes(HOST + "/efra-start.html?for="), "link points at the host that served the request");
  assert.ok(env.COURSE_VIDEOS.store.has("efra/welcome/cs_test_efra1"));
});

test("session lookup: another product's checkout is refused", async () => {
  const env = ENV(); const net = fakeNet(session({ payment_link: "plink_CDRA" }));
  const r = await call(env, "/api/efra/session?id=cs_test_efra1");
  assert.equal(r.status, 404); assert.equal(net.mails.length, 0);
});

test("signed-in routes without a token: 401", async () => {
  fakeNet(session());
  const r = await call(ENV(), "/api/efra/state");
  assert.equal(r.status, 401);
});

test("free version: result email to the given address; refused without consent; no answers stored", async () => {
  const env = ENV(); const net = fakeNet(null);
  const bad = await call(env, "/api/efra/free", { method: "POST", body: { email: BUYER, band: "low" } });
  assert.equal(bad.status, 400);
  const r = await call(env, "/api/efra/free", { method: "POST", body: { name: "Test", email: BUYER, consent: true, band: "moderate", website: "" } });
  assert.equal(r.status, 200);
  assert.deepEqual(net.mails.map((m) => m.to), [BUYER]);
  assert.ok(net.mails[0].html.includes("Moderate") && net.mails[0].html.includes("You show a moderate overall risk profile"));
  assert.equal(env.COURSE_VIDEOS.store.size, 0);
});

test("full version: a missing answer blocks submit; complete submit scores, stores and emails buyer + admin", async () => {
  const env = ENV(); const net = fakeNet(session());
  const user = { email: BUYER };
  const answers = fill(fullItemsFor(true), 4); delete answers["57"];
  const data = { about: { name: "Test Buyer", company: "Test Co" }, founders: "multi", answers, step: 3 };
  assert.equal((await call(env, "/api/efra/save", { method: "POST", body: { id: "cs_test_efra1", data }, user })).status, 200);
  const r1 = await call(env, "/api/efra/submit", { method: "POST", body: { id: "cs_test_efra1", consent: true }, user });
  assert.equal(r1.status, 400); assert.deepEqual(r1.body.missing, ["57"]);
  assert.equal(net.mails.length, 0);

  data.answers["57"] = 4;
  await call(env, "/api/efra/save", { method: "POST", body: { id: "cs_test_efra1", data }, user });
  const r2 = await call(env, "/api/efra/submit", { method: "POST", body: { id: "cs_test_efra1", consent: true }, user });
  assert.equal(r2.status, 200);
  const rec = JSON.parse(env.COURSE_VIDEOS.store.get("efra/cs_test_efra1.json"));
  assert.equal(rec.report.overall.band, "moderate"); assert.equal(rec.report.overall.score, 4);
  assert.equal(Object.keys(rec.report.domains).length, 12); assert.equal(rec.data.consent, true);
  assert.deepEqual(net.mails.map((m) => m.to).sort(), ["jeff@capitalistbuddha.ca", BUYER].sort());
  const admin = net.mails.find((m) => m.to === "jeff@capitalistbuddha.ca");
  assert.ok(admin.html.includes("Test Co") && admin.html.includes("Research consent: <b>Yes</b>") && admin.html.includes("Burnout: <b>Moderate</b>"));

  // report: owner yes, someone else no
  assert.equal((await call(env, "/api/efra/report?id=cs_test_efra1", { user })).status, 200);
  assert.equal((await call(env, "/api/efra/report?id=cs_test_efra1", { user: { email: "someone@else.test" } })).status, 403);
  // after submit the answers cannot change
  assert.equal((await call(env, "/api/efra/save", { method: "POST", body: { id: "cs_test_efra1", data }, user })).status, 409);
});

test("full version: a different signed-in email cannot open someone else's purchase", async () => {
  const env = ENV(); fakeNet(session());
  const r = await call(env, "/api/efra/save", { method: "POST", body: { id: "cs_test_efra1", data: {} }, user: { email: "other@example.test" } });
  assert.equal(r.status, 404);
});

test("sole founder: 103 items required, items 104-113 not needed", () => {
  const d = clean({ about: { name: "A", company: "B" }, founders: "one", answers: fill(fullItemsFor(false), 2) });
  assert.deepEqual(missingFor(d), []);
  assert.equal(fullItemsFor(false).length, 103);
  assert.deepEqual(missingFor(clean({ about: { name: "A" }, answers: {} })), ["company", "founders"]);
  assert.equal(shortItemsFor(false).length, 10);
});

test("the video function refuses EFRA records", async () => {
  const src = await (await import("node:fs/promises")).readFile(new URL("../../functions/api/video/[[path]].js", import.meta.url), "utf8");
  assert.match(src, /\^\(assessments\|efra\|followups\|authmail\|_free-access\)\\\//);
});
