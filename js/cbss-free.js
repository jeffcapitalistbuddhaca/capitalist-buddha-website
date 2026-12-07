// js/cbss-free.js - index.html: the Startup Strategy free module form (.cbss-free-form, Module 15, 30 days)
// and, on the "Log in" tab, a link to Conscious Business: Startup Strategy for signed-in buyers.
// Course 1 (js/free.js, js/auth.js) is unchanged except auth.js asking window.cbCbssCheck before showing the login form.
import { auth, sendLink } from "./cbss-auth.js?v=20261204a";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

const COURSE = "/startup-strategy-course.html";

// 1. Free module sign-up (same steps as the Course 1 free module form)
document.querySelectorAll(".cbss-free-form").forEach((form) => {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = form.querySelector(".cb-free-msg");
    const btn = form.querySelector("button[type=submit]");
    const email = form.querySelector("input[type=email]").value.trim();
    const consent = form.querySelector("input[type=checkbox]").checked;
    const website = form.querySelector(".cb-free-trap").value;
    btn.disabled = true;
    msg.textContent = "Sending...";
    try {
      const r = await fetch("/api/cbss/free-signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, consent, website, source: (() => { try { return localStorage.getItem("cbSource") || "direct"; } catch (_) { return "direct"; } })() }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || "Something went wrong.");
      if (!website) await sendLink(email, COURSE);
      form.reset();
      msg.textContent = "Check your inbox for your link to the free module (and your spam folder, just in case).";
    } catch (err) {
      console.error(err);
      msg.textContent = err.message && err.message.length < 120 ? err.message : "Sorry, that didn't work. Please try again.";
    }
    btn.disabled = false;
  });
});

// 2. "Log in" tab: show the Startup Strategy link to enrolled buyers (one account covers both courses).
// window.cbCbssCheck(user) is also used by js/auth.js, so the CBSS status is fetched once per sign-in.
let checked = { uid: null, p: null };
window.cbCbssCheck = (user) => {
  if (!user || !user.emailVerified) return Promise.resolve(false);
  if (checked.uid !== user.uid || !checked.p) {
    checked = { uid: user.uid, p: (async () => {
      try {
        const r = await fetch("/api/cbss/status", { headers: { authorization: "Bearer " + (await user.getIdToken()) } });
        if (!r.ok) return false;
        return !!(await r.json()).enrolled;
      } catch (_) { return false; }
    })() };
  }
  return checked.p;
};
const owned = document.getElementById("cbss-owned");
onAuthStateChanged(auth, async (user) => {
  window.cbCbssEnrolled = false;
  if (owned) owned.hidden = true;
  if (!user) { checked = { uid: null, p: null }; return; }
  const enrolled = await window.cbCbssCheck(user);
  window.cbCbssEnrolled = enrolled;
  if (owned) owned.hidden = !enrolled;
  // Course 1's "signed in with free access" line does not apply to a Startup Strategy buyer
  const lm = document.getElementById("login-message");
  if (enrolled && lm && lm.textContent.startsWith("You're signed in with free access")) lm.textContent = "";
});

const out = document.getElementById("cbss-only-logout");
if (out) out.addEventListener("click", () => signOut(auth));
