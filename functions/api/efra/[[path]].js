// functions/api/efra/[[path]].js - Entrepreneurial Failure Risk Assessment (EFRA). Modelled on functions/api/assess.
//
//   POST /api/efra/free     {name, email, consent:true, band, source, website}   free version: result email + Brevo
//   GET  /api/efra/session?id=cs_...   email of a completed EFRA checkout (for the sign-in form); sends the
//                                      "start or continue" email once per purchase
//   GET  /api/efra/state               the signed-in buyer's assessments (one per payment)
//   POST /api/efra/save    {id, data}  save answers as they go
//   POST /api/efra/submit  {id}        check every answer, score, store the report, send emails
//   GET  /api/efra/report?id=...       a completed report (owner, or the admin)
//
// Signed-in calls send "Authorization: Bearer <Firebase ID token>".
// Records: private R2 (binding COURSE_VIDEOS, same as the CDRA) under "efra/<checkout session id>.json".
// The video function refuses to serve anything under "efra/".
// Stripe is only READ. cs_test_ sessions use STRIPE_TEST_RESTRICTED_KEY, others STRIPE_RESTRICTED_KEY.
// A session counts only if payment_link === EFRA_PLINK_ID (Cloudflare variable; test plink on Preview, live on Production).
// The free version sends only name, email, band and source: individual answers are never sent or stored.

import { jwtVerify, importX509 } from "jose";
import {
  DIMENSIONS, ALL_ITEMS, REPORT_ORDER, DIM_BY_KEY, BAND_LABEL, fullItemsFor, missingItems, scoreFull, firstSentence,
} from "../../../js/efra-data.js";
import { wrap, p, h, btn, bandBox, SIGN, hello, esc, sendEmail as sendMail, addToLists } from "../../../lib/email.js";

const ADMIN_EMAIL = "jeff@capitalistbuddha.ca"; // can open every report; gets an email for each one
const NAME = "Entrepreneurial Failure Risk Assessment";
const GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const PREFIX = "efra/";

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/efra\/?/, "").replace(/\/$/, "");
  try {
    if (route === "free" && request.method === "POST") return await free(context, await body(request));
    if (route === "session" && request.method === "GET") return await sessionEmail(url, env, context);
    const user = await currentUser(request, env);
    if (!user) return json({ error: "login" }, 401);
    return await signedIn(context, user, route);
  } catch (e) {
    console.log("efra error:", e && e.message);
    return json({ error: "server" }, 500);
  }
}

// Routes that need a signed-in user (exported for the unit tests, which pass a fake user).
export async function signedIn(context, user, route) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (route === "state" && request.method === "GET") return await state(user, env);
  if (route === "save" && request.method === "POST") return await save(user, await body(request), env);
  if (route === "submit" && request.method === "POST") return await submit(user, await body(request), env, context);
  if (route === "report" && request.method === "GET") return await report(user, url.searchParams.get("id") || "", env);
  return json({ error: "not_found" }, 404);
}

// ---------- Free version ----------

async function free(context, d) {
  const { request, env } = context;
  if (d && typeof d.website === "string" && d.website.trim() !== "") return json({ ok: true }); // spam trap
  if (d.consent !== true) return json({ ok: false, error: "consent" }, 400);
  const email = String(d.email || "").trim().toLowerCase().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: "email" }, 400);
  const name = String(d.name || "").replace(/[\r\n<>]+/g, " ").trim().slice(0, 80);
  const band = BAND_LABEL[d.band] ? d.band : null;
  if (!band) return json({ ok: false, error: "band" }, 400);
  const source = String(d.source || "direct").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || "direct";
  const origin = new URL(request.url).origin;
  const attributes = { SOURCE: "efra-" + source };
  if (name) attributes.FIRSTNAME = name;
  const html = wrap({
    pre: "Your first indication of your risk level.",
    body: hello(name) +
      p(`Thank you for taking the free ${NAME}. Here is your result.`) +
      bandBox("Your overall result", esc(BAND_LABEL[band])) +
      p(esc(firstSentence(band))) +
      p("<i>This is a first indication based on 12 questions. Your result on the full assessment may be different.</i>", "; font-size:16px; color:#6d5a6a") +
      btn("Take the full assessment", origin + "/efra-full.html?src=efra-email") + SIGN,
    foot: "Results from this questionnaire are not diagnostic, do not predict venture outcomes with certainty, and do not determine the likelihood of business success or failure in any specific situation.",
  });
  context.waitUntil(Promise.all([
    sendMail(env, { to: email, name, subject: `Your free ${NAME} result`, html }),
    addToLists(env, email, [], attributes),
  ]).catch((e) => console.log("efra free:", e && e.message)));
  return json({ ok: true });
}

// ---------- Full version ----------

// Called when the buyer comes back from Stripe. Sends them, once per purchase, the link to start or continue.
async function sessionEmail(url, env, context) {
  const id = String(url.searchParams.get("id") || "");
  if (!validId(id)) return json({}, 400);
  const s = await stripe(env, id, "/v1/checkout/sessions/" + id);
  if (!s || !isPaid(s, env)) return json({}, 404);
  const email = sessionEmailOf(s);
  const name = (s.customer_details && s.customer_details.name) || "";
  const marker = PREFIX + "welcome/" + id;
  if (email && !(await env.COURSE_VIDEOS.head(marker))) {
    await env.COURSE_VIDEOS.put(marker, "sent");
    const link = new URL(url).origin + "/efra-start.html?for=" + encodeURIComponent(email);
    context.waitUntil(Promise.all([
      sendMail(env, { to: email, name, subject: `Your ${NAME}: start or continue any time`, html: wrap({
        pre: "Your link to start, or pick up where you left off.",
        body: hello(name) +
          p(`Thank you for purchasing the full ${NAME}.`) +
          p("You can start, or continue where you left off, at any time and on any device:") +
          btn("Start or continue my assessment", link) +
          p(`Sign in with this email address (${esc(email)}). We will send you a one-time sign-in link. Your answers are saved as you go, and every question needs an answer. This questionnaire should take approximately 10–13 minutes to complete.`) +
          p("When you submit, your personal report is ready straight away, and you can book your results debrief with me from the report.") + SIGN,
      }) }),
      // Purchase notice to Jeff (Stripe does not email him per sale), same layout as the site's other purchase notice.
      sendMail(env, { to: ADMIN_EMAIL, name: "Jeff", subject: `New ${NAME} purchase: ${name || email}`, html: wrap({
        pre: "A new assessment has been purchased.",
        body: h(`New ${NAME} purchase`) +
          p(`<b>${esc(name)}</b> (${esc(email)}) bought the full ${NAME}, ${((s.amount_total || 0) / 100).toFixed(2)} ${String(s.currency || "usd").toUpperCase()}${s.payment_status === "no_payment_required" ? " (100% promotion code)" : ""}.`) +
          p("They have been sent their link to start. You will get another email with their report when they submit.", "; font-size:16px") +
          (id.startsWith("cs_test_") ? p("Stripe test mode.", "; font-size:16px") : ""),
      }) }),
      addToLists(env, email, [], { SOURCE: "efra" }),
    ]).catch((e) => console.log("efra welcome:", e && e.message)));
  }
  return json({ email });
}

async function state(user, env) {
  const sessions = await paidSessions(user.email, env);
  const list = [];
  for (const s of sessions) {
    const rec = await getRecord(env, s.id);
    list.push({
      id: s.id,
      created: s.created,
      submitted: !!(rec && rec.submitted),
      submittedOn: rec && rec.submitted ? new Date(rec.submitted).toISOString().slice(0, 10) : null,
      data: rec && !rec.submitted ? rec.data : null,
    });
  }
  list.sort((a, b) => a.created - b.created); // oldest unfinished first
  return json({ assessments: list });
}

async function save(user, b, env) {
  const rec = await ownedRecord(user, String(b.id || ""), env, true);
  if (!rec) return json({ error: "not_found" }, 404);
  if (rec.submitted) return json({ error: "submitted" }, 409);
  rec.data = clean(b.data || {});
  rec.updated = Date.now();
  await putRecord(env, rec);
  return json({ ok: true });
}

// Every applicable answer is required; nothing is filled in for a missing one.
export function missingFor(d) {
  const a = (d && d.about) || {};
  const missing = [];
  if (!a.name) missing.push("name");
  if (!a.company) missing.push("company");
  if (d.founders !== "one" && d.founders !== "multi") { missing.push("founders"); return missing; }
  return missing.concat(missingItems(fullItemsFor(d.founders === "multi"), d.answers || {}).map(String));
}

async function submit(user, b, env, context) {
  const rec = await ownedRecord(user, String(b.id || ""), env, false);
  if (!rec) return json({ error: "not_found" }, 404);
  if (rec.submitted) return json({ ok: true, id: rec.id });
  const d = rec.data || {};
  const missing = missingFor(d);
  if (missing.length) return json({ error: "incomplete", missing }, 400);
  if (typeof b.consent === "boolean") d.consent = b.consent; // research consent checkbox (never pre-ticked)
  const a = d.about;
  rec.report = scoreFull(d.answers, d.founders === "multi");
  rec.submitted = Date.now();
  await putRecord(env, rec);

  const origin = new URL(context.request.url).origin;
  const link = origin + "/efra-report.html?id=" + encodeURIComponent(rec.id);
  const userLink = link + "&for=" + encodeURIComponent(rec.email);
  const ov = rec.report.overall;
  const dims = REPORT_ORDER.filter((k) => rec.report.domains[k])
    .map((k) => `${esc(DIM_BY_KEY[k].name)}: <b>${BAND_LABEL[rec.report.domains[k].band]}</b>`).join("<br>");
  context.waitUntil(Promise.all([
    sendMail(env, { to: rec.email, name: a.name, subject: `Your ${NAME} report is ready`, html: wrap({
      pre: "Your personal report, and booking your results debrief.",
      body: hello(a.name) +
        p(`Thank you for completing the full ${NAME}. Your personal report is ready.`) +
        btn("See my report", userLink) +
        p("At the end of your report you can book your results debrief with me.") +
        p(`To open the report, sign in with this email address (${esc(rec.email)}). We will send you a one-time sign-in link.`) + SIGN,
      foot: "This questionnaire does not provide financial, managerial, psychological, or legal advice and is not a substitute for consultation with qualified professional advisors.",
    }) }),
    sendMail(env, { to: ADMIN_EMAIL, name: "Jeff", subject: `New ${NAME}: ${a.name} (${BAND_LABEL[ov.band]})`, html: wrap({
      pre: "A new report is ready to review.",
      body: h(`New full ${NAME}`) +
        p(`<b>${esc(a.name)}</b> (${esc(rec.email)}), company <b>${esc(a.company)}</b>, completed the full assessment.`) +
        p(`Overall: <b>${BAND_LABEL[ov.band]}</b> (${ov.score.toFixed(1)})<br>Founders: <b>${d.founders === "multi" ? "More than one" : "One"}</b><br>Research consent: <b>${d.consent === true ? "Yes" : "No"}</b>`) +
        p(dims) +
        btn("Open the report", link) + p(`Sign in with ${ADMIN_EMAIL} to open it.`, "; font-size:16px"),
    }) }),
    addToLists(env, rec.email, [], { FIRSTNAME: String(a.name || "").split(" ")[0], SOURCE: "efra" }),
  ]).catch((e) => console.log("efra email error:", e && e.message)));

  return json({ ok: true, id: rec.id });
}

async function report(user, id, env) {
  const isAdmin = user.email === ADMIN_EMAIL;
  const rec = await getRecord(env, id);
  if (!rec || !rec.submitted) return json({ error: "not_found" }, 404);
  if (!isAdmin && rec.email !== user.email) return json({ error: "forbidden" }, 403);
  const a = rec.data.about || {};
  return json({ id: rec.id, email: rec.email, name: a.name || "", company: a.company || "", submitted: rec.submitted, report: rec.report });
}

// ---------- Records ----------

export function validId(id) { return /^cs_(test_|live_)?[A-Za-z0-9_]+$/.test(String(id || "")) && String(id).length < 300; }

async function getRecord(env, id) {
  if (!validId(id)) return null;
  const obj = await env.COURSE_VIDEOS.get(PREFIX + id + ".json");
  return obj ? await obj.json() : null;
}

async function putRecord(env, rec) {
  await env.COURSE_VIDEOS.put(PREFIX + rec.id + ".json", JSON.stringify(rec), { httpMetadata: { contentType: "application/json" } });
}

// The record for this checkout session if it belongs to the signed-in user. The first time, Stripe is checked
// (this email paid for this session through the EFRA Payment Link), then the record is created.
async function ownedRecord(user, id, env, create) {
  if (!validId(id)) return null;
  let rec = await getRecord(env, id);
  if (rec) return rec.email === user.email ? rec : null;
  if (!create) return null;
  const s = await stripe(env, id, "/v1/checkout/sessions/" + id);
  if (!s || !isPaid(s, env) || sessionEmailOf(s) !== user.email) return null;
  rec = { id, email: user.email, created: Date.now(), data: {}, submitted: null, report: null };
  await putRecord(env, rec);
  return rec;
}

const ITEM_SET = new Set(ALL_ITEMS.map(String));
// Keeps only the fields the questionnaire uses, with safe values.
export function clean(d) {
  const a = d.about || {};
  const answers = {};
  for (const [k, v] of Object.entries(d.answers || {})) {
    const n = Number(v);
    if (ITEM_SET.has(k) && Number.isInteger(n) && n >= 1 && n <= 7) answers[k] = n;
  }
  return {
    about: { name: String(a.name || "").trim().slice(0, 120), company: String(a.company || "").trim().slice(0, 160) },
    founders: d.founders === "one" || d.founders === "multi" ? d.founders : null,
    answers,
    consent: d.consent === true,
    step: Math.max(0, Math.min(DIMENSIONS.length + 4, Number.isInteger(d.step) ? d.step : 0)),
  };
}

// ---------- Stripe (read only) ----------

export function stripeKeyFor(id, env) {
  return String(id).startsWith("cs_test_") ? env.STRIPE_TEST_RESTRICTED_KEY : env.STRIPE_RESTRICTED_KEY;
}
function sessionEmailOf(s) { return String((s.customer_details && s.customer_details.email) || "").trim().toLowerCase(); }

// Paid through the EFRA Payment Link (a 100% promotion code shows as "no_payment_required", as for the CDRA).
export function isPaid(s, env) {
  return !!env.EFRA_PLINK_ID && s.payment_link === env.EFRA_PLINK_ID && s.status === "complete" &&
    (s.payment_status === "paid" || s.payment_status === "no_payment_required");
}

async function stripeWith(key, path) {
  if (!key) return null;
  const res = await fetch("https://api.stripe.com" + path, { headers: { Authorization: "Bearer " + key } });
  if (!res.ok) { console.log("Stripe", path.split("?")[0], res.status); return null; }
  return res.json();
}
function stripe(env, id, path) { return stripeWith(stripeKeyFor(id, env), path); }

// The plink belongs to one Stripe mode, so it is looked up with each configured key; the other mode finds nothing.
async function paidSessions(email, env) {
  const out = [];
  if (!env.EFRA_PLINK_ID) return out;
  const keys = [...new Set([env.STRIPE_RESTRICTED_KEY, env.STRIPE_TEST_RESTRICTED_KEY].filter(Boolean))];
  for (const key of keys) {
    let after = null;
    for (let page = 0; page < 5; page++) {
      const q = new URLSearchParams({ payment_link: env.EFRA_PLINK_ID, status: "complete", limit: "100" });
      if (after) q.set("starting_after", after);
      const list = await stripeWith(key, "/v1/checkout/sessions?" + q.toString());
      if (!list) break;
      const data = Array.isArray(list.data) ? list.data : [];
      for (const s of data) if (isPaid(s, env) && sessionEmailOf(s) === email) out.push(s);
      if (!list.has_more || !data.length) break;
      after = data[data.length - 1].id;
    }
  }
  return out;
}

// ---------- Helpers ----------

async function body(request) { try { return await request.json(); } catch (_) { return {}; } }

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

async function currentUser(request, env) {
  const hd = request.headers.get("authorization") || "";
  const token = hd.startsWith("Bearer ") ? hd.slice(7) : "";
  if (!token) return null;
  try {
    const pl = await verifyFirebaseIdToken(token, env.FIREBASE_AUTH_PROJECT_ID);
    if (!pl.email || pl.email_verified !== true) return null;
    return { email: String(pl.email).trim().toLowerCase(), uid: pl.sub };
  } catch (_) { return null; }
}

// Same Firebase ID token check as functions/api/assess.
async function verifyFirebaseIdToken(token, projectId) {
  if (!projectId) throw new Error("FIREBASE_AUTH_PROJECT_ID is not set");
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error("Could not download Google certificates");
  const certs = await res.json();
  const { payload } = await jwtVerify(
    token,
    async (header) => {
      const pem = certs[header.kid];
      if (!pem) throw new Error("Unknown key id");
      return importX509(pem, "RS256");
    },
    { algorithms: ["RS256"], issuer: `https://securetoken.google.com/${projectId}`, audience: projectId }
  );
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= now) throw new Error("Token expired");
  if (typeof payload.iat !== "number" || payload.iat > now) throw new Error("Bad iat");
  if (typeof payload.auth_time !== "number" || payload.auth_time > now) throw new Error("Bad auth_time");
  if (typeof payload.sub !== "string" || payload.sub.length === 0) throw new Error("Bad sub");
  return payload;
}
