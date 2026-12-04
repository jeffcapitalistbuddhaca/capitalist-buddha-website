// js/cbss-auth.js - sign-in helpers for Conscious Business: Startup Strategy pages.
// Same Firebase email-link sign-in as the Course 1 free module and the assessment.
// On capitalistbuddha.ca the link email is the site's branded email (/api/auth-email, Brevo).
// On preview hosts (*.pages.dev, localhost) /api/auth-email would send people to the live site,
// so Firebase's own email is used there (the preview host must be a Firebase authorized domain).
import { sendBrandedAuthEmail } from "./auth-mail.js?v=20261118a";
import { auth } from "./firebase-init.js";
import {
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

export { auth };
const STORE = "cbCbssEmail";

export function isLiveHost() {
  return location.hostname === "capitalistbuddha.ca" || location.hostname === "www.capitalistbuddha.ca";
}

export async function sendLink(email, path) {
  const url = location.origin + path;
  const branded = isLiveHost() ? await sendBrandedAuthEmail("signin", email, url) : false;
  if (!branded) await sendSignInLinkToEmail(auth, email, { url, handleCodeInApp: true });
  try { localStorage.setItem(STORE, email); } catch (_) {}
}

export function isLinkSignIn() { return isSignInWithEmailLink(auth, location.href); }
export function savedEmail() { try { return localStorage.getItem(STORE); } catch (_) { return null; } }

export async function finishLink(email, cleanPath) {
  await signInWithEmailLink(auth, String(email).trim(), location.href);
  try { localStorage.removeItem(STORE); } catch (_) {}
  history.replaceState(null, "", cleanPath);
}

// On failure throws an Error with .status and .reason (the server's reason: not_verified, expired, ...).
export async function cbssApi(user, path) {
  const token = await user.getIdToken();
  const r = await fetch("/api/cbss/" + path, { headers: { authorization: "Bearer " + token } });
  if (!r.ok) {
    const e = new Error("cbss " + path + " " + r.status);
    e.status = r.status;
    try { e.reason = (await r.json()).reason || ""; } catch (_) { e.reason = ""; }
    throw e;
  }
  return r.json();
}
