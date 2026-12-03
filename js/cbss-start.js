// js/cbss-start.js - after paying for Conscious Business: Startup Strategy (Stripe Payment Link success URL:
// /startup-strategy-start.html?session={CHECKOUT_SESSION_ID}). Confirms the payment (/api/cbss/claim),
// then signs the buyer in with a one-time email link (same email as checkout) and opens the course.
import { auth, sendLink } from "./cbss-auth.js?v=20261203";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

const $ = (id) => document.getElementById(id);
const COURSE = "/startup-strategy-course.html";

function show(id) { ["s-msg", "s-signin"].forEach((s) => { $(s).hidden = s !== id; }); }
function message(title, html) { $("m-title").textContent = title; $("m-body").innerHTML = html; show("s-msg"); }

(async function init() {
  const sessionId = new URLSearchParams(location.search).get("session") || "";
  if (!sessionId) { location.replace(COURSE); return; }

  let email = "";
  try {
    const r = await fetch("/api/cbss/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: sessionId }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.error || "claim");
    email = d.email;
  } catch (e) {
    message("Something went wrong", "<p>We couldn't confirm this payment. Please refresh the page or contact us.</p>");
    return;
  }

  // Already signed in with the email they paid with: open the course.
  const unsub = onAuthStateChanged(auth, (user) => {
    unsub();
    if (user && user.emailVerified && (user.email || "").toLowerCase() === email) { location.replace(COURSE); return; }
    $("si-email").value = email;
    show("s-signin");
  });

  $("si-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("si-website").value) return; // spam trap
    const msg = $("si-msg");
    const value = $("si-email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { msg.textContent = "Please enter a valid email address."; msg.hidden = false; return; }
    const btn = $("si-send"); btn.disabled = true; msg.textContent = "Sending..."; msg.hidden = false;
    try {
      await sendLink(value, COURSE);
      msg.textContent = "Check your inbox (and spam folder) for an email with a sign-in link. Open it on this device.";
    } catch (err) {
      console.error(err);
      msg.textContent = "Sorry, that didn't work. Please check the email address and try again.";
    }
    btn.disabled = false;
  });
})();
