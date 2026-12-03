// js/efra.js - full Entrepreneurial Failure Risk Assessment: after payment, sign in, then Jeff's pages around
// the questions (intro -> details -> questions -> research consent). Modelled on js/assess.js.
// Answers are saved to the server (/api/efra/save) and scored there when submitted.
import { FOUNDER_QUESTION, FOUNDER_OPTIONS, SCALE_ENDS, fullDimensionsFor, itemText } from "./efra-data.js?v=20261203e";
import { INTRO, LETTER, FULL_INSTRUCTIONS, SCALE_LINE } from "./efra-text.js";
import { $, show, message, esc, api, startGate, logout } from "./efra-auth.js?v=20261203e";

const RETURN = "/efra-start.html";
let user = null, id = null, rec = null, saveTimer = null;

// Steps: 0 intro, 1 details, 2.. one page per applicable dimension (the founder question first, on Part 1),
// last = research consent. Until the founder question is answered all 12 parts are counted.
const dims = () => fullDimensionsFor(rec.founders !== "one");
const lastStep = () => 2 + dims().length;

// ---------- 1. Coming back from Stripe: look up the email they paid with ----------
const params = new URLSearchParams(location.search);
const sessionId = params.get("session") || params.get("session_id");

(async function init() {
  let wantEmail = params.get("for") || "";
  if (params.get("for") && !sessionId) history.replaceState(null, "", RETURN);
  if (sessionId) {
    document.getElementById("si-title").textContent = "Thank you. One more step.";
    document.getElementById("si-text").textContent = "To keep your answers and report private, we’ll send a one-time sign-in link to the email you paid with. Open it on this device to start your assessment. You can use the same link method any time to come back.";
    try {
      const r = await fetch("/api/efra/session?id=" + encodeURIComponent(sessionId));
      if (r.ok) wantEmail = (await r.json()).email || "";
    } catch (_) {}
    history.replaceState(null, "", RETURN);
  }
  startGate({ returnPath: RETURN, wantEmail, onReady: load });
})();

// ---------- 2. Signed in: find their assessment ----------
async function load(u) {
  user = u;
  $("whoami").innerHTML = "Signed in as " + esc(u.email) + ". <a href=\"#\" id=\"lo\">Not you?</a>";
  $("whoami").hidden = false;
  $("lo").onclick = (e) => { e.preventDefault(); logout().then(() => location.reload()); };
  message("One moment…", "<p>Loading your assessment.</p>");
  let st;
  try { st = await api(user, "state"); }
  catch (e) { message("Something went wrong", "<p>We could not load your assessment. Please refresh the page. If this keeps happening, contact us.</p>"); return; }
  const open = (st.assessments || []).find((a) => !a.submitted);
  const done = (st.assessments || []).filter((a) => a.submitted);
  if (open) {
    id = open.id;
    rec = Object.assign({ about: {}, founders: null, answers: {}, consent: false, step: 0 }, open.data || {});
    rec.about = rec.about || {}; rec.answers = rec.answers || {};
    rec.step = Math.min(rec.step, lastStep());
    render();
    trapBack();
  } else if (done.length) {
    message("Your report is ready", "<p>You have completed your assessment.</p>" +
      done.map((a) => '<p><a class="go" href="efra-report.html?id=' + encodeURIComponent(a.id) + '">See my report</a> <span class="fine">completed ' + esc(a.submittedOn || "") + "</span></p>").join(""));
  } else {
    message("No assessment found for this email", "<p>We could not find a payment for the full assessment under <strong>" + esc(user.email) +
      "</strong>. If you paid with a different email, <a href=\"#\" id=\"lo2\">sign out</a> and use that one.</p>" +
      '<p><a class="go" href="efra-full.html">Get the full assessment</a></p>' +
      '<p class="fine">Just paid? It can take a minute to appear. <a href="efra-start.html">Refresh</a>.</p>');
    const l = $("lo2"); if (l) l.onclick = (e) => { e.preventDefault(); logout().then(() => location.reload()); };
  }
}

// The phone or browser Back button goes to the previous part instead of leaving the page.
function trapBack() {
  try { history.replaceState({ fa: 0 }, ""); history.pushState({ fa: 1 }, ""); } catch (_) { return; }
  window.addEventListener("popstate", (e) => {
    if (!e.state || e.state.fa !== 0) return;
    if (rec && rec.step > 0) {
      rec.step--; save(true); render();
      try { history.pushState({ fa: 1 }, ""); } catch (_) {}
    } else {
      history.back();
    }
  });
}

// ---------- 3. Saving as they go ----------
function save(now) {
  clearTimeout(saveTimer);
  const go = () => api(user, "save", { id, data: rec }).catch(() => {});
  if (now) return go();
  saveTimer = setTimeout(go, 1200);
}

// ---------- 4. Pages ----------
const SAVE_NOTE = "Your answers are saved as you go, so you can stop at any time and pick up where you left off, on any device. Every question needs an answer before you can continue.";

function bar() { return '<div class="prog"><div style="width:' + Math.round(rec.step / lastStep() * 100) + '%"></div></div>'; }
function scale(n) {
  let b = "";
  for (let v = 1; v <= 7; v++) b += '<button type="button" data-i="' + n + '" data-v="' + v + '" class="' + (rec.answers[n] === v ? "on" : "") + '" aria-label="' + v + '">' + v + "</button>";
  return '<div class="scale">' + b + '</div><div class="ends"><span>' + SCALE_ENDS[0] + "</span><span>" + SCALE_ENDS[1] + "</span></div>";
}
function nav(nextLabel) {
  return '<p class="msg" id="q-msg" hidden></p><div class="navb">' +
    (rec.step > 0 ? '<button type="button" class="ghost" id="q-prev">&larr; Previous</button>' : "<span></span>") +
    '<button type="button" class="go" id="q-next">' + nextLabel + "</button></div>";
}

function render() {
  const s = rec.step, D = dims(), last = lastStep();
  let h = "";
  if (s === 0) {
    // Jeff's intro page, word for word
    h = "<h1>Entrepreneurial Failure Risk Assessment</h1>" + INTRO.map((p) => "<p>" + esc(p) + "</p>").join("") +
      '<p class="fine">' + SAVE_NOTE + "</p>" + nav("Start");
  } else if (s === 1) {
    const a = rec.about;
    h = "<h1>About you</h1>" + bar() + '<p class="fine">' + SAVE_NOTE + "</p>" + '<div class="card">' +
      '<div class="field q" data-f="name"><label for="f-name">Name</label><input type="text" id="f-name" autocomplete="name" value="' + esc(a.name || "") + '"></div>' +
      '<div class="field"><label for="f-email">Email</label><input type="email" id="f-email" value="' + esc(user.email) + '" readonly></div>' +
      '<div class="field q" data-f="company"><label for="f-company">Company</label><input type="text" id="f-company" autocomplete="organization" value="' + esc(a.company || "") + '"></div>' +
      "</div>" + nav("Next");
  } else if (s < last) {
    const k = s - 2, dim = D[k];
    let num = D.slice(0, k).reduce((t, d) => t + d.items.length, 0);
    h = "<h1>Part " + (k + 1) + " of " + D.length + "</h1>" + bar() +
      "<p>" + esc(FULL_INSTRUCTIONS) + ' <span class="efra-scale-line">' + esc(SCALE_LINE) + "</span></p>" +
      '<p class="fine">' + SAVE_NOTE + "</p>" + '<div class="card">' +
      (k === 0 ? '<div class="q" data-q="founders"><p>' + esc(FOUNDER_QUESTION) + '</p><div class="yn founders">' +
        FOUNDER_OPTIONS.map((o) => '<button type="button" data-fo="' + o[0] + '" class="' + (rec.founders === o[0] ? "on" : "") + '">' + o[1] + "</button>").join("") + "</div></div>" : "") +
      dim.items.map((n) => '<div class="q" data-q="' + n + '"><p>' + (++num) + ". " + esc(itemText(n)) + "</p>" + scale(n) + "</div>").join("") +
      "</div>" + nav(s === last - 1 ? "Submit my answers" : "Next section");
  } else {
    // Jeff's research participation letter, word for word; the checkbox is never pre-ticked.
    h = bar() + '<div class="card"><p class="letter">' + esc(LETTER) + "</p>" +
      '<label class="check"><input type="checkbox" id="f-consent" aria-label="Research consent"' + (rec.consent === true ? " checked" : "") + '> <span class="jeff-todo">[JEFF TO SUPPLY: the words next to the research checkbox]</span></label></div>' +
      '<p class="fine">When you continue, your report is created straight away. You will not be able to change your answers after that.</p>' + nav("See my report");
  }
  $("q-area").innerHTML = h;
  show("s-quest");
  wire();
}

function wire() {
  const area = $("q-area");
  area.querySelectorAll(".scale button").forEach((b) => b.onclick = () => {
    rec.answers[b.dataset.i] = Number(b.dataset.v);
    b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    b.closest(".q").classList.remove("miss");
    save();
  });
  area.querySelectorAll(".yn.founders button").forEach((b) => b.onclick = () => {
    rec.founders = b.dataset.fo;
    b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    b.closest(".q").classList.remove("miss");
    save();
  });
  [["f-name", "name"], ["f-company", "company"]].forEach(([el, k]) => {
    const i = $(el); if (!i) return;
    i.oninput = () => { rec.about[k] = i.value.trim(); i.closest(".q").classList.remove("miss"); save(); };
  });
  const c = $("f-consent");
  if (c) c.onchange = () => { rec.consent = c.checked; save(); };
  const prev = $("q-prev");
  if (prev) prev.onclick = () => { rec.step--; save(true); render(); };
  $("q-next").onclick = next;
}

// Every question is required.
function missing() {
  const s = rec.step, miss = [];
  if (s === 1) {
    if (!rec.about.name) miss.push("name");
    if (!rec.about.company) miss.push("company");
    miss.forEach((f) => document.querySelector('[data-f="' + f + '"]').classList.add("miss"));
  } else if (s >= 2 && s < lastStep()) {
    if (s === 2 && !rec.founders) miss.push("founders");
    dims()[s - 2].items.forEach((n) => { if (!rec.answers[n]) miss.push(n); });
    miss.forEach((q) => { const el = document.querySelector('[data-q="' + q + '"]'); if (el) el.classList.add("miss"); });
  }
  return miss;
}

async function next() {
  const miss = missing();
  if (miss.length) {
    const m = $("q-msg");
    m.textContent = "Please answer every question to continue. The ones still needed are highlighted.";
    m.hidden = false;
    const first = document.querySelector(".miss"); if (first) first.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (rec.step < lastStep()) { rec.step++; save(true); render(); return; }
  // Submit (with the research consent choice)
  const btn = $("q-next"); btn.disabled = true; btn.textContent = "Creating your report…";
  try {
    await save(true);
    await api(user, "submit", { id, consent: rec.consent === true });
    location.href = "efra-report.html?id=" + encodeURIComponent(id);
  } catch (e) {
    btn.disabled = false; btn.textContent = "See my report";
    const m = $("q-msg");
    m.textContent = e.data && e.data.missing ? "Some answers are missing. Please go back and check every part." : "Sorry, your answers could not be submitted. Please try again in a moment.";
    m.hidden = false;
  }
}
