// js/cbss-start.js - after paying for Conscious Business: Startup Strategy (Stripe Payment Link success URL:
// /startup-strategy-start.html?session={CHECKOUT_SESSION_ID}). Confirms the payment (/api/cbss/claim), then
// creates the Firebase email + password account and sends the confirm-email email: the same steps and messages
// as Course 1's confirmation.html, with the course name and links changed. One account covers both courses.
import { sendBrandedAuthEmail } from "./auth-mail.js?v=20261204";
import { auth } from "./firebase-init.js";
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

const $ = (id) => document.getElementById(id);
const COURSE = "/startup-strategy-course.html";

function show(id) { ["s-msg", "s-signin"].forEach((s) => { $(s).hidden = s !== id; }); }
function message(title, html) { $("m-title").textContent = title; $("m-body").innerHTML = html; show("s-msg"); }
function showError(text) { const e = $("si-error"); e.textContent = text; e.hidden = false; }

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

  // Create the Firebase account and send the verification email (Course 1: confirmation.html).
  $("si-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("si-error").hidden = true;
    const password = $("si-password").value;
    const confirm = $("si-confirm").value;
    if (!email || !password || !confirm) { showError("Please fill in all fields."); return; }
    if (password.length < 8) { showError("Please use at least 8 characters for your password."); return; }
    if (password !== confirm) { showError("Passwords do not match."); return; }

    const btn = $("si-send");
    btn.disabled = true;
    try {
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      if (!(await sendBrandedAuthEmail("verify", email, location.origin + COURSE, "cbss"))) await sendEmailVerification(user);
      $("si-form").hidden = true;
      const ok = $("si-ok");
      ok.innerHTML =
        "Your account is ready. We sent a verification email to <strong></strong>. " +
        "If you don't see it within a few minutes, check your spam or junk folder. " +
        "Click the link in that email, then " +
        '<a href="' + COURSE + '">go to the course</a>.';
      ok.querySelector("strong").textContent = email;
      ok.hidden = false;
    } catch (err) {
      console.error("Account creation error:", err.code, err.message);
      if (err.code === "auth/email-already-in-use") {
        try { if (!(await sendBrandedAuthEmail("reset", email, location.origin + COURSE, "cbss"))) await sendPasswordResetEmail(auth, email); } catch (_) {}
        $("si-error").innerHTML = "You already have an account with this email. If you know your password, " +
          '<a href="' + COURSE + '">log in to the course</a>. ' +
          "If not, we've just emailed you a link to set your password - then log in to see the course.";
        $("si-error").hidden = false;
      } else if (err.code === "auth/weak-password") {
        showError("That password is too weak. Please choose a longer one.");
      } else {
        showError("Something went wrong creating your account. Please try again or contact us.");
      }
      btn.disabled = false;
    }
  });
})();
