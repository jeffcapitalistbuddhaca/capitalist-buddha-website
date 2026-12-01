// POST /api/subscribe  { email, consent, website, source }
// Adds the visitor to the Brevo Newsletter list (list 7, which addToLists always includes)
// for the Capitalist Buddha Biweekly Briefing.

import { addToLists } from "../../lib/email.js";

export async function onRequestPost({ request, env }) {
  let data;
  try {
    data = await request.json();
  } catch {
    return json({ ok: false, error: "Bad request." }, 400);
  }

  // Spam trap: real people never fill the hidden "website" field.
  if (data.website) return json({ ok: true });

  const email = String(data.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }
  if (data.consent !== true) {
    return json({ ok: false, error: "Please tick the box to subscribe." }, 400);
  }

  const source = String(data.source || "subscribe").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40) || "subscribe";

  try {
    await addToLists(env, email, [], { SOURCE: source });
  } catch (e) {
    console.log("Brevo error:", e && e.message);
    return json({ ok: false, error: "Something went wrong. Please try again." }, 502);
  }
  return json({ ok: true });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
