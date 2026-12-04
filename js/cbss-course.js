// js/cbss-course.js - Conscious Business: Startup Strategy course page (startup-strategy-course.html).
// Enrolled buyers see all 15 modules (same module list as the Course 1 "Log in" tab).
// Free sign-ups see Module 15 for 30 days (same layout as the Course 1 free module).
// Videos and panels come only from /api/cbss/media/<key>?token=<Firebase ID token>.
// Buyers log in with email + password (same as the Course 1 "Log in" tab; "Forgot password?" -> reset-password.html).
// Free-module sign-ups can still ask for a one-time sign-in link.
import { auth, sendLink, isLinkSignIn, savedEmail, finishLink, cbssApi } from "./cbss-auth.js?v=20261204a";
import { onAuthStateChanged, signOut, signInWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

const $ = (id) => document.getElementById(id);
const PAGE = "/startup-strategy-course.html";
const PANELS = ["login-form-container", "cbss-confirm", "cbss-msg"];

function showOnly(id) {
  PANELS.forEach((p) => { $(p).hidden = p !== id; });
  $("course-overview").style.display = id === "course-overview" ? "block" : "none";
  $("login").classList.toggle("active", id !== "free");
  $("free").classList.toggle("active", id === "free");
}
function note(html) { $("cbss-msg").innerHTML = html; showOnly("cbss-msg"); }

// ---------- Media ----------
function mediaUrl(key, token) {
  return "/api/cbss/media/" + key.split("/").map(encodeURIComponent).join("/") + "?token=" + encodeURIComponent(token);
}
function videoBlock(title, key) {
  return `
        <div class="video-container">
            <h4>${title}</h4>
            <video controls preload="none" width="100%" data-video="${key}"></video>
            <p class="video-error" style="display:none;"></p>
        </div>
    `;
}
function novelHtml(m) {
  const n = m.panels.length;
  if (!n) return "";
  const imgs = m.panels.map((k, i) => `<img data-panel="${k}" alt="Module ${m.id} graphic novel, panel ${i + 1} of ${n}" class="module-panel" loading="lazy">`).join("");
  return `<div class="module-novel"><h4>Graphic novel</h4>${imgs}</div>`;
}
function videosHtml(m) {
  let v = "";
  if (m.explanation_video) v += videoBlock("Explanation", m.explanation_video);
  if (m.meditation_video) v += videoBlock("Meditation", m.meditation_video);
  return v ? `<div class="module-videos">${v}</div>` : "";
}
// ID tokens last one hour: on a video error, get a fresh token once and continue from the same spot.
function attachMedia(container, token) {
  container.querySelectorAll("video[data-video]").forEach((video) => {
    const errorText = video.parentElement.querySelector(".video-error");
    video.src = mediaUrl(video.dataset.video, token);
    let retried = false;
    video.addEventListener("error", async () => {
      if (retried) {
        if (errorText) { errorText.textContent = "This video could not be loaded. Please refresh this page."; errorText.style.display = "block"; }
        return;
      }
      retried = true;
      const resumeAt = video.currentTime;
      const fresh = auth.currentUser ? await auth.currentUser.getIdToken(true) : null;
      if (!fresh) return;
      video.addEventListener("loadedmetadata", () => { video.currentTime = resumeAt; retried = false; if (errorText) errorText.style.display = "none"; }, { once: true });
      video.src = mediaUrl(video.dataset.video, fresh);
      video.play().catch(() => {});
    });
  });
  container.querySelectorAll("img[data-panel]").forEach((img) => {
    img.src = mediaUrl(img.dataset.panel, token);
    img.addEventListener("click", () => openPanel(img));
  });
}
function openPanel(img) {
  const box = document.createElement("div");
  box.className = "panel-lightbox";
  box.innerHTML = `<img src="${img.src}" alt="${img.alt}">`;
  const close = () => { box.remove(); document.removeEventListener("keydown", esc); };
  const esc = (e) => { if (e.key === "Escape") close(); };
  box.addEventListener("click", close);
  document.addEventListener("keydown", esc);
  document.body.appendChild(box);
}

// ---------- Views ----------
function renderCourse(modules, token) {
  const list = $("modules-list");
  list.innerHTML = "";
  for (const m of modules) {
    const el = document.createElement("div");
    el.className = "module-item";
    const header = document.createElement("div");
    header.className = "module-header";
    header.innerHTML = `<span>Module ${m.id}. ${m.name}</span><span>▼</span>`;
    const content = document.createElement("div");
    content.className = "module-content";
    content.innerHTML = `
            <div class="module-text">${m.html}</div>
            ${videosHtml(m)}
            ${novelHtml(m)}
        `;
    attachMedia(content, token);
    header.addEventListener("click", () => {
      content.classList.toggle("active");
      header.querySelector("span:last-child").textContent = content.classList.contains("active") ? "▲" : "▼";
    });
    el.appendChild(header);
    el.appendChild(content);
    list.appendChild(el);
  }
  showOnly("course-overview");
}

function renderFree(m, daysLeft, token) {
  const area = $("cb-free-content");
  area.innerHTML = `
    <p class="cb-free-note">Your free access: ${daysLeft} day${daysLeft === 1 ? "" : "s"} left.</p>
    <h3 class="cb-free-title">Module ${m.id}. ${m.name}</h3>
    <div class="module-text">${m.html}</div>
    ${videosHtml(m)}
    ${novelHtml(m)}`;
  attachMedia(area, token);
  showOnly("free");
}

async function load(user) {
  note("<p>One moment&hellip;</p>");
  const who = `<p class="cb-free-note">Signed in as ${escapeHtml(user.email)}. <a href="#" class="cbss-logout">Not you?</a></p>`;
  // Same as Course 1 (js/auth.js): get the latest account details and a fresh token. A token from before the
  // email was confirmed still says email_verified=false for up to an hour, and the server refuses it.
  try { await user.reload(); await user.getIdToken(true); } catch (err) { console.error("Could not refresh login:", err); }
  let d;
  try { d = await cbssApi(user, "modules"); }
  catch (e) { console.error(e); note(who + loadError(e)); return; }
  const token = await user.getIdToken();
  const st = d.status || {};
  if (st.enrolled) { renderCourse(d.modules, token); return; }
  if (st.free && d.modules.length) { renderFree(d.modules[0], st.daysLeft, token); return; }
  if (st.started) {
    note(who + `<p class="cb-free-note">Your 30 days of free access have ended. We&rsquo;d love to have you in the full course.</p><p><a href="startup-strategy.html">See the course</a></p>`);
  } else {
    note(who + `<p>No active purchase found for this email address.</p><p><a href="startup-strategy.html">See the course</a></p>`);
  }
}

// The real reason the course could not be opened (Course 1 wording where it has one).
function loadError(e) {
  if (e.reason === "not_verified") return "<p>Please confirm your email first: click the link in the email we sent you, then refresh this page.</p>";
  if (e.status === 401) return `<p>Your sign-in has expired. Please <a href="#" class="cbss-logout">log in again</a>.</p>`;
  if (e.status) return `<p>Sorry, the course could not be loaded (error ${Number(e.status)}). Please refresh the page.</p>`;
  return "<p>Sorry, we could not reach the course server. Please check your connection and refresh the page.</p>";
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------- Sign-in ----------
// Email + password (Course 1 js/auth.js wording)
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("login-website").value) return; // spam trap
  const msg = $("login-message");
  const email = $("login-email").value.trim();
  if (!$("login-password").value) { msg.textContent = "Please enter your password, or use \"Forgot password?\"."; return; }
  msg.textContent = "";
  try {
    await signInWithEmailAndPassword(auth, email, $("login-password").value);
    const u = auth.currentUser;
    if (u && !u.emailVerified) msg.textContent = "Please confirm your email first: click the link in the email we sent you, then log in again.";
    // onAuthStateChanged below opens the course.
  } catch (err) {
    console.error("Login error:", err.code, err.message);
    msg.textContent = "Email or password is incorrect. Use \"Forgot password?\" if you need a new password.";
  }
});

// One-time sign-in link (free module)
$("login-link").addEventListener("click", async (e) => {
  e.preventDefault();
  if ($("login-website").value) return; // spam trap
  const msg = $("login-message");
  const email = $("login-email").value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = "Please enter a valid email address."; return; }
  const btn = e.target; btn.style.pointerEvents = "none"; msg.textContent = "Sending...";
  try {
    await sendLink(email, PAGE);
    msg.textContent = "Check your inbox (and spam folder) for an email with a sign-in link. Open it on this device.";
  } catch (err) {
    console.error(err);
    msg.textContent = "Sorry, that didn't work. Please check the email address and try again.";
  }
  btn.style.pointerEvents = "";
});

document.addEventListener("click", (e) => {
  const a = e.target.closest("#logout-button, .cbss-logout");
  if (!a) return;
  e.preventDefault();
  signOut(auth).then(() => location.replace(PAGE));
});

let linking = false;
if (isLinkSignIn()) {
  linking = true;
  const done = () => { linking = false; if (auth.currentUser) load(auth.currentUser); };
  const failed = () => { linking = false; showOnly("login-form-container"); $("login-message").textContent = "This link has expired or was already used. Enter your email again for a new one."; };
  const saved = savedEmail();
  if (saved) finishLink(saved, PAGE).then(done, failed);
  else {
    showOnly("cbss-confirm");
    $("cbss-confirm-form").addEventListener("submit", (e) => {
      e.preventDefault();
      $("cbss-confirm-msg").textContent = "Opening...";
      finishLink(e.target.querySelector("input[type=email]").value, PAGE).then(done, failed);
    });
  }
}

onAuthStateChanged(auth, (user) => {
  if (linking) return; // finishing an email link: continue once it has signed in
  if (user && user.emailVerified) { load(user); return; }
  showOnly("login-form-container");
});
