// lib/cbss.js - Conscious Business: Startup Strategy (CBSS): pure rules used by functions/api/cbss/[[path]].js.
// Kept free of Cloudflare objects so they can be unit-tested with plain Node (lib/cbss.test.mjs).

export const ACCESS_MONTHS = 6;   // same 6 months as Course 1 ("Six months from the day you enrol")
export const FREE_DAYS = 30;      // same 30 days as the Course 1 free module
export const FREE_MODULE_ID = 15; // CBSS free module

// cs_test_... sessions are read with the test key; everything else with the live key.
export function stripeKeyFor(sessionId, env) {
  return String(sessionId).startsWith("cs_test_") ? env.STRIPE_TEST_RESTRICTED_KEY : env.STRIPE_RESTRICTED_KEY;
}

export function validSessionId(id) {
  return /^cs_(test_|live_)?[A-Za-z0-9_]+$/.test(String(id || "")) && String(id).length < 300;
}

export function sessionEmail(s) {
  return String((s && s.customer_details && s.customer_details.email) || (s && s.customer_email) || "").trim().toLowerCase();
}

// Returns "" if the session is a paid CBSS purchase, otherwise the reason it is not.
export function claimProblem(s, plinkId) {
  if (!s || typeof s !== "object") return "not_found";
  if (!plinkId) return "not_configured";
  if (s.payment_link !== plinkId) return "wrong_product";
  if (s.status !== "complete") return "not_complete";
  if (s.payment_status !== "paid") return "not_paid";
  if (!sessionEmail(s)) return "no_email";
  return "";
}

// Six calendar months after the payment time (ISO strings in and out).
export function addMonths(iso, months) {
  const d = new Date(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}

export function enrolmentFor(s) {
  const paid_at = new Date((Number(s.created) || Math.floor(Date.now() / 1000)) * 1000).toISOString();
  return { email: sessionEmail(s), session: s.id, paid_at, expires_at: addMonths(paid_at, ACCESS_MONTHS) };
}

export function enrolmentActive(rec, now = Date.now()) {
  return !!(rec && rec.expires_at && Date.parse(rec.expires_at) > now);
}

export function freeDaysLeft(rec, now = Date.now()) {
  if (!rec || !rec.started) return 0;
  const used = (now - Date.parse(rec.started)) / 86400000;
  return Math.max(0, Math.ceil(FREE_DAYS - used));
}

export function enrolKey(email) { return "enrol/" + String(email).trim().toLowerCase() + ".json"; }
export function freeKey(email) { return "free/" + String(email).trim().toLowerCase() + ".json"; }

// Only course media may be served; records (enrol/, free/, welcome/) never are.
export function mediaKeyOk(key) {
  return /^videos\/module([1-9]|1[0-5])-(explanation|meditation)\.mp4$/.test(key) ||
    /^panels\/module([1-9]|1[0-5])\/panel-[1-9]\d?\.png$/.test(key);
}

export function mediaModule(key) {
  const m = /module(\d+)/.exec(key);
  return m ? Number(m[1]) : 0;
}
