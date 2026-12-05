// js/efra-report.js - shows a completed Entrepreneurial Failure Risk Assessment report to its owner (or to Dr. Overall).
// Modelled on js/assess-report.js. Text: EFRA_Report_Text_you_v2.txt (js/efra-text.js), in the template's order.
import { REPORT_ORDER, DIM_BY_KEY, BAND_LABEL } from "./efra-data.js?v=20261203e";
import { REPORT_TITLE, OVERALL_TEXT, NOTICE } from "./efra-text.js";
import { $, show, message, esc, api, startGate } from "./efra-auth.js?v=20261203e";

// Results debrief booking: the same Calendly booking the CDRA report uses for its included results review.
const CALENDLY = "https://calendly.com/jeff-capitalistbuddha/entrepreneurial-failure-risk-results-review";
const qs = new URLSearchParams(location.search);
const id = qs.get("id") || "";
const here = "/efra-report.html" + (id ? "?id=" + encodeURIComponent(id) : "");
const wantEmail = qs.get("for") || ""; // links in our emails name the account; Dr. Overall's admin link has none
if (wantEmail) history.replaceState(null, "", here);

startGate({ returnPath: here, wantEmail, onReady: load });

async function load(user) {
  message("One moment…", "<p>Loading your report.</p>");
  let r;
  try {
    r = await api(user, "report?id=" + encodeURIComponent(id));
  } catch (e) {
    if (e.status === 404 || e.status === 403) {
      message("Report not found", "<p>We could not find a completed report for <strong>" + esc(user.email) +
        "</strong>. If you have not finished your assessment yet, <a href=\"efra-start.html\">continue it here</a>.</p>");
    } else {
      message("Something went wrong", "<p>We could not load your report. Please refresh the page.</p>");
    }
    return;
  }
  render(r);
}

const COLOR = { low: "#3d696a", moderate: "#967ca0", high: "#8a5a6e" };
const lv = (b) => '<span class="lv ' + b[0].toUpperCase() + '">' + BAND_LABEL[b] + "</span>";
const box = (title, inner, cls) => '<div class="as-card' + (cls ? " " + cls : "") + '"><div class="as-top"><h2>' + title + '</h2></div><div class="as-body">' + inner + "</div></div>";

function render(r) {
  const rep = r.report, ov = rep.overall;
  const date = new Date(r.submitted).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
  const keys = REPORT_ORDER.filter((k) => rep.domains[k]);
  let h = "<h1>" + esc(REPORT_TITLE) + "</h1>" +
    '<p class="fine">Entrepreneurial Failure Risk Assessment &middot; Prepared for ' + esc(r.name) + " &middot; " + esc(r.company) + " &middot; completed " + esc(date) + "</p>" +
    '<div class="band" style="background:' + COLOR[ov.band] + '"><small>Global Risk</small><b>' + BAND_LABEL[ov.band] + " (" + ov.score.toFixed(1) + ")</b></div>" +
    "<p>" + esc(OVERALL_TEXT[ov.band]) + "</p>";

  h += box("Your profile", '<table class="pr"><tr><th>Area</th><th>Risk Level</th></tr>' +
    keys.map((k) => "<tr><td>" + esc(DIM_BY_KEY[k].name) + "</td><td>" + lv(rep.domains[k].band) + "</td></tr>").join("") + "</table>");

  h += box("Additional details", '<p class="fine">Each dimension below reflects one factor associated with venture failure risk.</p>' +
    keys.map((k, i) => {
      const d = DIM_BY_KEY[k], b = rep.domains[k].band;
      return '<div class="dom"><b>' + (i + 1) + ". " + esc(d.name) + "</b><br>" + '<span class="fine">' + esc(d.measures) + "</span><br>" +
        "<strong>Risk Level: " + BAND_LABEL[b] + "</strong><br>" + esc(d[b]) + "</div>";
    }).join(""));

  const cal = CALENDLY + "?name=" + encodeURIComponent(r.name || "") + "&email=" + encodeURIComponent(r.email || "") + "&hide_gdpr_banner=1";
  h += box("Book your results debrief", "<p>Your assessment includes a results debrief with Dr. Overall. Choose a time below.</p>" +
    '<div class="calendly-inline-widget" data-url="' + esc(cal) + '"></div>', "noprint");

  h += '<p class="noprint" style="text-align:center"><button type="button" class="ghost" id="pdf">Download PDF</button></p>' +
    '<p class="fine noprint" style="text-align:center">Choose &ldquo;Save as PDF&rdquo; in the print window.</p>';

  h += '<div class="card fine"><strong>Important Information</strong>' + NOTICE.map((p) => "<p>" + esc(p) + "</p>").join("") + "</div>";

  $("s-report").innerHTML = h;
  show("s-report");
  $("pdf").onclick = () => window.print();
  const sc = document.createElement("script");
  sc.src = "https://assets.calendly.com/assets/external/widget.js";
  sc.async = true;
  document.body.appendChild(sc);
}
