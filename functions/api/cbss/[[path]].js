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
//   enrol/<email>.json   {email, session, paid_at, expires_at}
//   free/<email>.json    {email, started}
//   welcome/<session id> marker: welcome email sent
//
// Stripe is only READ (Checkout Sessions). cs_test_ sessions use STRIPE_TEST_RESTRICTED_KEY.
// Course 1 code (video/, free-signup.js, course-welcome.js, Stripe checkout) is not used or changed by this file.

import { jwtVerify, importX509 } from "jose";
import { CBSS_MODULES } from "../../../lib/cbss-modules.js";
import { wrap, p, ul, box, btn, SIGN, hello, sendEmail, addToLists } from "../../../lib/email.js";
import {
  stripeKeyFor, validSessionId, claimProblem, enrolmentFor, enrolmentActive, freeDaysLeft,
  enrolKey, freeKey, mediaKeyOk, mediaModule, FREE_MODULE_ID,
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
    if (!user) return json({ error: "login" }, 401);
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
  const existing = await env.CBSS_VIDEOS.get(ek);
  let enrolment = rec;
  if (existing) enrolment = await existing.json(); // never overwrite an existing enrolment
  else await env.CBSS_VIDEOS.put(ek, JSON.stringify(rec), { httpMetadata: { contentType: "application/json" } });

  // Welcome email: once per checkout session
  const marker = "welcome/" + id;
  if (!(await env.CBSS_VIDEOS.head(marker))) {
    await env.CBSS_VIDEOS.put(marker, JSON.stringify({ email: rec.email, sent: new Date().toISOString() }));
    const name = (s.customer_details && s.customer_details.name) || "";
    const origin = new URL(request.url).origin;
    context.waitUntil(Promise.all([
      sendEmail(env, { to: rec.email, name, subject: "Welcome to Conscious Business: Startup Strategy", html: welcomeHtml(name, origin) }),
      addToLists(env, rec.email, [], { SOURCE: "cbss" }),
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

// ---------- Status and modules ----------

async function readJson(env, key) {
  const o = await env.CBSS_VIDEOS.get(key);
  if (!o) return null;
  try { return await o.json(); } catch (_) { return null; }
}

async function statusOf(email, env) {
  const enrol = await readJson(env, enrolKey(email));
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
  if (!user) return new Response("Please sign in to watch this video.", { status: 401 });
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

async function currentUser(authHeader, env) {
  const h = String(authHeader || "");
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return null;
  try {
    const p = await verifyFirebaseIdToken(token, env.FIREBASE_AUTH_PROJECT_ID);
    if (!p.email || p.email_verified !== true) return null;
    return { email: String(p.email).trim().toLowerCase(), uid: p.sub };
  } catch (_) { return null; }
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
