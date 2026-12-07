// functions/api/cbss/[[path]].js - Conscious Business: Startup Strategy (CBSS): enrolment, course media, free module.
//
//   POST /api/cbss/claim        {session}               after payment: check the Checkout Session, record the enrolment,
//                                                        send the welcome email once; returns {ok, email}
//   GET  /api/cbss/status       (Bearer token)          {enrolled, expires_at, free, daysLeft, started}
//   GET  /api/cbss/modules      (Bearer token)          the modules this person may open (all, or Module 15 when free)
//   GET  /api/cbss/media/<key>?token=<Firebase ID token> a video or panel from R2 (supports Range)
//   POST /api/cbss/free-signup  {email, consent, website, source}   start 30 free days of Module 15
//
// Records (private, in the CBSS_VIDEOS bucket, never served, never overwritten or deleted):
//   enrol/<email>.json   {email, session, paid_at, expires_at}   first purchase
//   enrol/<email>/<session id>.json                               each later purchase (repurchase, same rule as Course 1:
//                                                                 6 months from each payment; access while any is active)
//   free/<email>.json    {email, started}
//   welcome/<session id> marker: welcome email sent
//
// Stripe is only READ (Checkout Sessions). cs_test_ sessions use STRIPE_TEST_RESTRICTED_KEY.
// Course 1 code (video/, free-signup.js, course-welcome.js, Stripe checkout) is not used or changed by this file.

import { jwtVerify, importX509 } from "jose";
import { CBSS_MODULES } from "../../../lib/cbss-modules.js";
import { wrap, p, h, ul, box, btn, SIGN, hello, esc, sendEmail, addToLists, ADMIN_EMAIL } from "../../../lib/email.js";
import { queue, inDays, courseFollowupDate } from "../../../lib/followups.js";
import {
  stripeKeyFor, validSessionId, claimProblem, enrolmentFor, enrolmentActive, freeDaysLeft,
  enrolKey, enrolSessionKey, enrolPrefix, bestEnrolment, freeKey, mediaKeyOk, mediaModule, FREE_MODULE_ID,
} from "../../../lib/cbss.js";

const GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/cbss\/?/, "");
  try {
    if (route === "claim" && request.method === "POST") return await claim(context, await body(request));
    if (route === "free-signup" && request.method === "POST") return await freeSignup(env, await body(request));
    if (route.startsWith("media/") && (request.method === "GET" || request.method === "HEAD")) return await media(request, env, url, route);

    const user = await currentUser(request.headers.get("authorization"), env);
    if (user.reason) return json({ error: "login", reason: user.reason }, 401);
    if (route === "status" && request.method === "GET") return json(await statusOf(user.email, env));
    if (route === "modules" && request.method === "GET") return await modules(user.email, env);
    return json({ error: "not_found" }, 404);
  } catch (e) {
    console.log("cbss error:", e && e.message);
    return json({ error: "server" }, 500);
  }
}

// ---------- Purchase: claim the enrolment ----------

async function claim(context, b) {
  const { request, env } = context;
  const id = String(b.session || "");
  if (!validSessionId(id)) return json({ ok: false, error: "bad_session" }, 400);
  const key = stripeKeyFor(id, env);
  if (!key) return json({ ok: false, error: "not_configured" }, 500);
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(id), {
    headers: { Authorization: "Bearer " + key },
  });
  if (!res.ok) return json({ ok: false, error: "not_found" }, 404);
  const s = await res.json();
  const problem = claimProblem(s, env.CBSS_PLINK_ID);
  if (problem) return json({ ok: false, error: problem }, 403);

  const rec = enrolmentFor(s);
  const ek = enrolKey(rec.email);
  const meta = { httpMetadata: { contentType: "application/json" } };
  const first = await readJson(env, ek);
  if (!first) await env.CBSS_VIDEOS.put(ek, JSON.stringify(rec), meta);
  else if (first.session !== id) {
    // Repurchase: its own record (6 months from this payment); existing records are never overwritten.
    const sk = enrolSessionKey(rec.email, id);
    if (!(await env.CBSS_VIDEOS.head(sk))) await env.CBSS_VIDEOS.put(sk, JSON.stringify(rec), meta);
  }
  const enrolment = bestEnrolment(await enrolments(env, rec.email)) || rec;

  // Welcome email: once per checkout session
  const marker = "welcome/" + id;
  if (!(await env.CBSS_VIDEOS.head(marker))) {
    await env.CBSS_VIDEOS.put(marker, JSON.stringify({ email: rec.email, sent: new Date().toISOString() }));
    const name = (s.customer_details && s.customer_details.name) || "";
    const origin = new URL(request.url).origin;
    context.waitUntil(Promise.all([
      sendEmail(env, { to: rec.email, name, subject: "Welcome to Conscious Business: Startup Strategy", html: welcomeHtml(name, origin) }),
      sendEmail(env, { to: ADMIN_EMAIL, name: "Jeff", subject: `New Startup Strategy purchase: ${name || rec.email}`, html: adminHtml(s, name, rec.email) }),
      addToLists(env, rec.email, [], { SOURCE: "cbss" }),
      // 30 days after purchase (Course 1's email D, CBSS wording); skipped if they already bought the assessment.
      env.COURSE_VIDEOS ? queue(env, "SD", rec.email, name, courseFollowupDate((s.created || 0) * 1000)) : null,
    ]).catch((e) => console.log("cbss welcome:", e && e.message)));
  }
  return json({ ok: true, email: rec.email, expires_at: enrolment.expires_at });
}

// Same structure and wording as the Course 1 welcome email (functions/api/course-welcome.js),
// with the course name and link changed.
function welcomeHtml(name, origin) {
  return wrap({
    pre: "What happens next.",
    body: hello(name) +
      p("Welcome to Conscious Business: Startup Strategy. Thank you for enrolling.") +
      box("What happens next", ul([
        "Your course is open now. Your 6 months of access count from today.",
        "Log in on the course page with the email you paid with.",
        "The live sessions are with me every two weeks. They are not recorded, so you can speak freely.",
        "We will email you the schedule for the live sessions.",
      ])) +
      btn("Go to the course", origin + "/startup-strategy-course.html") + SIGN,
  });
}

// Purchase notice to Jeff (Stripe does not email him per sale). Same layout as book.js's "New one-on-one purchase".
function adminHtml(s, name, email) {
  const amount = ((s.amount_total || 0) / 100).toFixed(2) + " " + String(s.currency || "usd").toUpperCase();
  const how = s.payment_status === "no_payment_required" ? " (100% promotion code)" : "";
  const mode = String(s.id || "").startsWith("cs_test_") ? p("Stripe test mode.", "; font-size:16px") : "";
  return wrap({
    pre: "A new student has enrolled.",
    body: h("New Startup Strategy purchase") +
      p(`<b>${esc(name)}</b> (${esc(email)}) bought Conscious Business: Startup Strategy, ${amount}${how}.`) +
      p("They have been sent their welcome email and can now create their account and open the course.", "; font-size:16px") + mode,
  });
}

// ---------- Status and modules ----------

async function readJson(env, key) {
  const o = await env.CBSS_VIDEOS.get(key);
  if (!o) return null;
  try { return await o.json(); } catch (_) { return null; }
}

// Every purchase record for this email: the first (enrol/<email>.json) and any repurchases (enrol/<email>/...).
async function enrolments(env, email) {
  const out = [];
  const first = await readJson(env, enrolKey(email));
  if (first) out.push(first);
  if (typeof env.CBSS_VIDEOS.list === "function") {
    let cursor;
    do {
      const l = await env.CBSS_VIDEOS.list({ prefix: enrolPrefix(email), cursor });
      for (const o of l.objects || []) { const r = await readJson(env, o.key); if (r) out.push(r); }
      cursor = l.truncated ? l.cursor : undefined;
    } while (cursor);
  }
  return out;
}

async function statusOf(email, env) {
  const enrol = bestEnrolment(await enrolments(env, email));
  const enrolled = enrolmentActive(enrol);
  const free = enrolled ? null : await readJson(env, freeKey(email));
  const daysLeft = free ? freeDaysLeft(free) : 0;
  return {
    enrolled,
    expired: !!(enrol && !enrolled),
    expires_at: enrol ? enrol.expires_at : null,
    free: daysLeft > 0,
    daysLeft,
    started: !!free,
  };
}

async function modules(email, env) {
  const st = await statusOf(email, env);
  const list = st.enrolled ? CBSS_MODULES : st.free ? CBSS_MODULES.filter((m) => m.id === FREE_MODULE_ID) : [];
  return json({ status: st, modules: list });
}

// ---------- Media (videos and panels) ----------

async function media(request, env, url, route) {
  let key = "";
  try { key = route.slice("media/".length).split("/").map(decodeURIComponent).join("/"); } catch (_) { key = ""; }
  if (!mediaKeyOk(key)) return new Response("Not found.", { status: 404 });

  const user = await currentUser("Bearer " + (url.searchParams.get("token") || ""), env);
  if (user.reason) return new Response("Please sign in to watch this video.", { status: 401 });
  const st = await statusOf(user.email, env);
  const allowed = st.enrolled || (st.free && mediaModule(key) === FREE_MODULE_ID);
  if (!allowed) return new Response("No active enrolment found for this email address.", { status: 403 });

  let object;
  try {
    object = await env.CBSS_VIDEOS.get(key, { range: request.headers });
  } catch (_) {
    return new Response("Invalid range request.", { status: 416 });
  }
  if (object === null) return new Response("Not found.", { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "private, no-store");
  if (!headers.has("content-type")) headers.set("content-type", key.endsWith(".png") ? "image/png" : "video/mp4");

  if (request.headers.has("range") && object.range) {
    const r = object.range;
    let start, end;
    if (typeof r.suffix === "number") {
      start = Math.max(object.size - r.suffix, 0);
      end = object.size - 1;
    } else {
      start = typeof r.offset === "number" ? r.offset : 0;
      end = typeof r.length === "number" ? start + r.length - 1 : object.size - 1;
    }
    end = Math.min(end, object.size - 1);
    headers.set("content-range", `bytes ${start}-${end}/${object.size}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(request.method === "HEAD" ? null : object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers });
}

// ---------- Free module (Module 15), same rules as the Course 1 free module ----------

async function freeSignup(env, data) {
  if (data.website) return json({ ok: true }); // spam trap
  const email = String(data.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }
  if (data.consent !== true) {
    return json({ ok: false, error: "Please tick the box to receive the free module." }, 400);
  }
  // The 30 days start only once per email (signing up again just sends a new link).
  const key = freeKey(email);
  const already = !!(await env.CBSS_VIDEOS.head(key));
  if (!already) {
    await env.CBSS_VIDEOS.put(key, JSON.stringify({ email, started: new Date().toISOString() }), {
      httpMetadata: { contentType: "application/json" },
    });
    // Follow-ups on day 15 and day 29, same as the Course 1 free module (skipped if they buy this course)
    if (env.COURSE_VIDEOS) {
      try {
        await queue(env, "SB", email, "", inDays(15));
        await queue(env, "SC", email, "", inDays(29));
      } catch (e) { console.log("cbss followup queue:", e && e.message); }
    }
  }
  // Same Brevo list as the Course 1 free module, tagged as the CBSS free module.
  if (env.FREE_LIST_ID) {
    try { await addToLists(env, email, [Number(env.FREE_LIST_ID)], { SOURCE: "cbss-free" }); }
    catch (e) { console.log("cbss free Brevo:", e && e.message); }
  }
  return json({ ok: true, already });
}

// ---------- Helpers ----------

async function body(request) { try { return await request.json(); } catch (_) { return {}; } }

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

// Returns {email, uid}, or {reason} so the page can say why (no_token, not_verified, expired, invalid).
// not_verified: a token minted before the email was confirmed (the page refreshes it before calling).
async function currentUser(authHeader, env) {
  const h = String(authHeader || "");
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return { reason: "no_token" };
  try {
    const p = await verifyFirebaseIdToken(token, env.FIREBASE_AUTH_PROJECT_ID);
    if (!p.email) return { reason: "invalid" };
    if (p.email_verified !== true) return { reason: "not_verified" };
    return { email: String(p.email).trim().toLowerCase(), uid: p.sub };
  } catch (e) {
    console.log("cbss token:", e && (e.code || e.message));
    return { reason: (e && (e.code === "ERR_JWT_EXPIRED" || e.message === "Token expired")) ? "expired" : "invalid" };
  }
}

// Same Firebase ID token check as the video, assess and report functions.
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
