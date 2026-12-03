// js/efra-free.js - free short Entrepreneurial Failure Risk Assessment (12 items; 10 for a sole founder).
// Modelled on js/risk-scale.js. Scoring runs in the browser (js/efra-data.js). Only the name, email, band and
// source are sent to /api/efra/free (Brevo and the result email). Individual answers are never sent or stored.
import { FOUNDER_QUESTION, FOUNDER_OPTIONS, SCALE_ENDS, BAND_LABEL, shortItemsFor, itemText, scoreShort, firstSentence } from "./efra-data.js?v=20261203e";
import { SHORT_INSTRUCTIONS, SCALE_LINE } from "./efra-text.js";
(function () {
  var founders = null, answers = {}, idx = 0, items = shortItemsFor(true);
  var $ = function (id) { return document.getElementById(id); };
  function show(id) { ["s-intro", "s-questions", "s-email", "s-result"].forEach(function (s) { $(s).hidden = s !== id; }); window.scrollTo(0, 0); }
  function done() { return items.filter(function (n) { return answers[n]; }).length; }
  function progress() { $("prog").style.width = (done() / items.length * 100) + "%"; }
  $("instr").textContent = SHORT_INSTRUCTIONS + " " + SCALE_LINE;

  function scaleHtml(n) {
    var b = "";
    for (var v = 1; v <= 7; v++) b += '<button type="button" data-q="' + n + '" data-v="' + v + '" class="' + (answers[n] === v ? "on" : "") + '" aria-label="' + v + '">' + v + "</button>";
    return '<div class="scale">' + b + '</div><div class="ends"><span>' + SCALE_ENDS[0] + "</span><span>" + SCALE_ENDS[1] + "</span></div>";
  }
  function back(show0) { return '<div class="nav"><button type="button" class="linkbtn" id="qback"' + (show0 ? "" : " hidden") + '>&larr; Back</button><span></span></div>'; }
  function renderFounders() {
    $("q-area").innerHTML = '<div class="card"><div class="qtext">' + FOUNDER_QUESTION + '</div><div class="yn founders">' +
      FOUNDER_OPTIONS.map(function (o) { return '<button type="button" data-f="' + o[0] + '" class="' + (founders === o[0] ? "on" : "") + '">' + o[1] + "</button>"; }).join("") +
      "</div>" + back(false) + "</div>";
  }
  function renderOne() {
    var n = items[idx];
    $("q-area").innerHTML = '<div class="card"><div class="qnum">Question ' + (idx + 1) + " of " + items.length + "</div>" +
      '<div class="qtext">' + itemText(n) + "</div>" + scaleHtml(n) + back(true) + "</div>";
    $("qback").onclick = function () { history.back(); };
  }
  $("q-area").addEventListener("click", function (e) {
    var f = e.target.closest("button[data-f]");
    if (f) {
      founders = f.getAttribute("data-f"); items = shortItemsFor(founders === "multi"); renderFounders(); progress();
      setTimeout(function () { go({ s: "q", i: 0 }); }, 250);
      return;
    }
    var b = e.target.closest("button[data-v]"); if (!b) return;
    answers[+b.getAttribute("data-q")] = +b.getAttribute("data-v"); progress(); renderOne();
    setTimeout(function () { if (idx < items.length - 1) { go({ s: "q", i: idx + 1 }); } else { go({ s: "email" }); } }, 250);
  });
  $("start").onclick = function () { go({ s: "f" }); };

  // The phone or browser Back button moves back one step inside the assessment instead of leaving the page.
  var lastResult = null;
  function apply(st) {
    st = st || { s: "intro" };
    if (st.s === "f") { show("s-questions"); renderFounders(); progress(); }
    else if (st.s === "q" && founders) { idx = Math.max(0, Math.min(items.length - 1, st.i || 0)); show("s-questions"); renderOne(); progress(); }
    else if (st.s === "email" && founders) { show("s-email"); }
    else if (st.s === "result" && lastResult) { renderResult(lastResult); }
    else { show("s-intro"); }
  }
  function go(st) { try { history.pushState(st, ""); } catch (_) {} apply(st); }
  try { history.replaceState({ s: "intro" }, ""); } catch (_) {}
  window.addEventListener("popstate", function (e) { apply(e.state); });

  function source() {
    try {
      var p = new URLSearchParams(location.search);
      var s = (p.get("src") || p.get("utm_source") || localStorage.getItem("cbSource") || "direct").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
      return s || "direct";
    } catch (_) { return "direct"; }
  }
  function renderResult(r) {
    $("band").className = "band " + r.band; $("band-name").textContent = BAND_LABEL[r.band];
    $("band-text").textContent = firstSentence(r.band);
    show("s-result");
  }
  $("rk-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var msg = $("rk-msg"), email = $("rk-email").value.trim(), name = $("rk-name").value.trim();
    if ($("rk-website").value) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = "Please enter a valid email address."; msg.hidden = false; return; }
    if (!$("rk-consent").checked) { msg.textContent = "Please tick the box so we can email you your result."; msg.hidden = false; return; }
    var r;
    try { r = scoreShort(answers, founders === "multi"); }
    catch (err) { msg.textContent = "Please answer every question to continue."; msg.hidden = false; return; }
    $("rk-send").disabled = true; msg.hidden = true;
    try { localStorage.setItem("cbEfraEmail", email); } catch (_) {}
    fetch("/api/efra/free", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: name, email: email, consent: true, band: r.band, source: source(), website: "" })
    }).catch(function () {}).then(function () { lastResult = r; try { history.replaceState({ s: "result" }, ""); } catch (_) {} renderResult(r); });
  });
})();
