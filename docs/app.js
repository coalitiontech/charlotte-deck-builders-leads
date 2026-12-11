import { fetchAllLeads } from "./sources.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => (n ? "$" + Math.round(n).toLocaleString("en-US") : "—");
const moneyK = (n) => (n >= 1e6 ? "$" + (n / 1e6).toFixed(n >= 1e7 ? 0 : 2) + "M" : "$" + Math.round(n / 1000) + "k");
const fmtNum = (n, d = 0) => (n || n === 0 ? Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }) : "—");
const DAY = 86400000;
const parseDay = (iso) => new Date(iso + "T12:00:00");
const fmtDate = (iso) => (iso ? parseDay(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—");
const fmtDateLong = (iso) => (iso ? parseDay(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "—");
const daysAgo = (iso) => Math.round((Date.now() - parseDay(iso).getTime()) / DAY);

/* ---------------- Decryption gate ---------------- */
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const KEY_SLOT = "cdb-leads-key";
const STATE_SLOT = "cdb-leads-state";
const LIVE_SLOT = "cdb-leads-live";

async function loadEnvelope() {
  const r = await fetch("data.enc.json?ts=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("Could not load data file (" + r.status + ")");
  return r.json();
}
async function deriveKey(pw, env) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: b64(env.salt), iterations: env.iter, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
}
async function decrypt(key, env) {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(env.iv) }, key, b64(env.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
async function tryStoredKey(env) {
  const raw = sessionStorage.getItem(KEY_SLOT);
  if (!raw) return null;
  try {
    const key = await crypto.subtle.importKey("raw", b64(raw), "AES-GCM", true, ["decrypt"]);
    return await decrypt(key, env);
  } catch { sessionStorage.removeItem(KEY_SLOT); return null; }
}

let envelope;
async function boot() {
  try { envelope = await loadEnvelope(); }
  catch (e) { $("#gateErr").textContent = e.message; return; }
  const data = await tryStoredKey(envelope);
  if (data) return start(data);
  $("#gateForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = ev.target.querySelector("button");
    btn.disabled = true; $("#gateErr").textContent = "";
    try {
      const key = await deriveKey($("#pw").value, envelope);
      const d = await decrypt(key, envelope);
      const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
      sessionStorage.setItem(KEY_SLOT, btoa(String.fromCharCode(...raw)));
      start(d);
    } catch { $("#gateErr").textContent = "That password didn't work."; }
    btn.disabled = false;
  });
}

/* ---------------- State ---------------- */
let DATA; // {generatedAt, windowStart, windowEnd, sources, leads}
const S = { q: "", days: 30, county: "", town: "", grade: "", owner: "", minp: "", maxp: "", status: "", day: "", sort: "score", dir: -1, sel: null };
let marks = JSON.parse(localStorage.getItem(STATE_SLOT) || "{}"); // id -> {status, notes, phone, email}
const saveMarks = () => localStorage.setItem(STATE_SLOT, JSON.stringify(marks));
const markOf = (id) => marks[id] || {};

function start(data) {
  // A newer in-browser refresh may be cached locally; use whichever is fresher.
  try {
    const live = JSON.parse(localStorage.getItem(LIVE_SLOT) || "null");
    if (live && live.generatedAt > data.generatedAt) data = live;
  } catch {}
  DATA = data;
  $("#gate").hidden = true;
  $("#app").hidden = false;
  wire();
  hydrate();
}

function hydrate() {
  const counties = [...new Set(DATA.leads.map((l) => l.county))].sort();
  $("#county").innerHTML = '<option value="">All</option>' + counties.map((c) => `<option>${esc(c)}</option>`).join("");
  fillTowns();
  renderMeta();
  render();
}
function fillTowns() {
  const towns = [...new Set(DATA.leads.filter((l) => !S.county || l.county === S.county).map((l) => l.city).filter(Boolean))].sort();
  $("#town").innerHTML = '<option value="">All</option>' + towns.map((t) => `<option ${t === S.town ? "selected" : ""}>${esc(t)}</option>`).join("");
}
function renderMeta() {
  const g = new Date(DATA.generatedAt);
  $("#meta").innerHTML = `Updated <b>${g.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</b><br>Sales ${fmtDate(DATA.windowStart)} – ${fmtDate(DATA.windowEnd)}`;
  const failed = DATA.sources.filter((s) => /^Failed/.test(s.status));
  const n = $("#notice");
  if (failed.length) {
    n.hidden = false;
    n.textContent = `${failed.map((s) => s.county).join(", ")}: the county server didn't respond on this pull, so those counties show their last saved data.`;
  } else n.hidden = true;
  $("#foot").innerHTML = `
    <div>Sources. Every lead is a recorded deed transfer from a county's public property records. County recording lags closing by a few days, so the newest week fills in over time. Phone and email are not part of public property records: add them per lead from your own lookup or a skip-trace vendor, and scrub against the Do Not Call registry before calling.</div>
    <table><thead><tr><th>County</th><th>Dataset</th><th class="r">Leads</th><th>Status</th></tr></thead><tbody>
    ${DATA.sources.map((s) => `<tr><td>${esc(s.county)}</td><td><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></td><td class="r num">${s.count}</td><td>${s.status === "ok" ? "OK" : esc(s.status)}${s.note ? `<div>${esc(s.note)}</div>` : ""}</td></tr>`).join("")}
    </tbody></table>`;
}

/* ---------------- Filtering ---------------- */
function filtered({ ignoreDay = false } = {}) {
  const cutoff = Date.now() - S.days * DAY;
  const q = S.q.trim().toLowerCase();
  return DATA.leads.filter((l) => {
    if (parseDay(l.saleDate).getTime() < cutoff - DAY / 2) return false;
    if (!ignoreDay && S.day && l.saleDate !== S.day) return false;
    if (S.county && l.county !== S.county) return false;
    if (S.town && l.city !== S.town) return false;
    if (S.grade === "A" && l.grade !== "A") return false;
    if (S.grade === "AB" && l.grade === "C") return false;
    if (S.grade === "C" && l.grade !== "C") return false;
    if (S.owner && l.ownerType !== S.owner) return false;
    if (S.minp && (l.salePrice || 0) < +S.minp) return false;
    if (S.maxp && (l.salePrice || 0) > +S.maxp) return false;
    if (S.status && (markOf(l.id).status || "new") !== S.status) return false;
    if (q) {
      const hay = [l.ownerName, l.address, l.city, l.zip, l.parcelId, l.ownerMailing, markOf(l.id).notes].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
function sorted(list) {
  const k = S.sort, d = S.dir;
  const val = (l) => (k === "status" ? markOf(l.id).status || "new" : k === "phone" ? (markOf(l.id).phone || l.phone || "") : l[k]);
  return [...list].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null && y == null) return 0;
    if (x == null || x === "") return 1;
    if (y == null || y === "") return -1;
    return (x > y ? 1 : x < y ? -1 : 0) * d || (b.score - a.score);
  });
}

/* ---------------- Render ---------------- */
function render() {
  const rows = filtered();
  renderKpis(rows);
  renderDaily(filtered({ ignoreDay: true }));
  renderTowns(rows);
  renderPrices(rows);
  renderTable(sorted(rows));
}

function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

function renderKpis(rows) {
  const priced = rows.map((l) => l.salePrice).filter((p) => p > 0);
  const a = rows.filter((l) => l.grade === "A").length;
  const occ = rows.filter((l) => l.ownerOccupied).length;
  const newc = rows.filter((l) => l.yearBuilt && l.yearBuilt >= new Date().getFullYear() - 2).length;
  const week = rows.filter((l) => l.datePrecision !== "month" && daysAgo(l.saleDate) <= 7).length;
  const worked = rows.filter((l) => ["mailed", "contacted"].includes(markOf(l.id).status)).length;
  const k = (label, value, sub) => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
  $("#kpis").innerHTML = [
    k("Leads", fmtNum(rows.length), `${week} recorded in the last 7 days`),
    k("Grade A", fmtNum(a), rows.length ? Math.round((a / rows.length) * 100) + "% of leads" : "—"),
    k("Median sale price", priced.length ? moneyK(median(priced)) : "—", `${priced.length} with a recorded price`),
    k("Owner will live there", rows.length ? Math.round((occ / rows.length) * 100) + "%" : "—", "Mailing address matches property"),
    k("New construction", fmtNum(newc), "Built in the last 2 years"),
    k("Worked", fmtNum(worked), "Marked mailed or contacted"),
  ].join("");
}

const tip = $("#tip");
function showTip(ev, html) { tip.innerHTML = html; tip.hidden = false; tip.style.left = ev.clientX + 12 + "px"; tip.style.top = ev.clientY - 28 + "px"; }
const hideTip = () => (tip.hidden = true);

function renderDaily(rows) {
  const end = parseDay(DATA.windowEnd > new Date().toISOString().slice(0, 10) ? DATA.windowEnd : new Date().toISOString().slice(0, 10));
  const n = S.days;
  const days = [];
  for (let i = n - 1; i >= 0; i--) days.push(new Date(end.getTime() - i * DAY).toISOString().slice(0, 10));
  const counts = Object.fromEntries(days.map((d) => [d, 0]));
  rows.forEach((l) => { if (l.datePrecision !== "month" && l.saleDate in counts) counts[l.saleDate]++; });
  const monthOnly = rows.filter((l) => l.datePrecision === "month").length;
  const max = Math.max(4, ...Object.values(counts));
  const step = max <= 8 ? 2 : max <= 20 ? 5 : max <= 50 ? 10 : max <= 120 ? 25 : 50;
  const top = Math.ceil(max / step) * step;
  const W = 560, H = 150, L = 28, B = 18, T = 6;
  const bw = (W - L) / n;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  let g = '<g class="grid">';
  for (let v = 0; v <= top; v += step) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>`;
  g += '</g><g class="axis">';
  for (let v = 0; v <= top; v += step) g += `<text x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`;
  days.forEach((d, i) => {
    const dt = parseDay(d);
    if (dt.getDay() === 1 || n <= 7) g += `<text x="${L + i * bw + bw / 2}" y="${H - 4}" text-anchor="middle">${dt.getMonth() + 1}/${dt.getDate()}</text>`;
  });
  g += "</g>";
  let bars = "";
  days.forEach((d, i) => {
    const v = counts[d];
    const x = L + i * bw + 1, w = Math.max(1, bw - 2), h = y(0) - y(v);
    if (v > 0) {
      const r = Math.min(3, w / 2, h);
      bars += `<path class="bar-p" d="M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + w - r} Q${x + w},${y(v)} ${x + w},${y(v) + r} V${y(0)} Z" fill="${S.day === d ? "#8a5c00" : "var(--amber-mark)"}"/>`;
    }
    bars += `<rect data-d="${d}" data-v="${v}" x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent" style="cursor:pointer"/>`;
  });
  $("#dailyChart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Recorded sales per day">${g}${bars}<line x1="${L}" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="#b9bdc2"/></svg>`;
  $$("#dailyChart rect").forEach((r) => {
    r.addEventListener("mousemove", (ev) => showTip(ev, `${fmtDateLong(r.dataset.d)}<br><b>${r.dataset.v}</b> sale${r.dataset.v === "1" ? "" : "s"}`));
    r.addEventListener("mouseleave", hideTip);
    r.addEventListener("click", () => { S.day = S.day === r.dataset.d ? "" : r.dataset.d; render(); });
  });
  $("#dailyCap").innerHTML = S.day
    ? `Showing ${fmtDateLong(S.day)} only. <button class="linkbtn" id="clearDay">Show all days</button>`
    : `Last ${n} days, current filters. Click a bar to filter to that day.${monthOnly ? ` ${monthOnly} Cabarrus sales have a month only and are not plotted.` : ""}`;
  $("#clearDay")?.addEventListener("click", () => { S.day = ""; render(); });
}

function hbars(el, items, onClick, activeKey) {
  const max = Math.max(1, ...items.map((i) => i.v));
  el.innerHTML = items.length
    ? items.map((i) => `<li data-k="${esc(i.k)}" class="${activeKey === i.k ? "on" : ""}"><span class="nm" title="${esc(i.k)}">${esc(i.label || i.k)}</span><span class="track"><span class="fill" style="display:block;width:${(i.v / max) * 100}%"></span></span><span class="ct">${i.v}</span></li>`).join("")
    : '<li style="cursor:default;color:var(--ink-3)">No data</li>';
  if (onClick) $$("li[data-k]", el).forEach((li) => li.addEventListener("click", () => onClick(li.dataset.k)));
}
function renderTowns(rows) {
  const c = {};
  rows.forEach((l) => { const t = l.city || "Unknown"; c[t] = (c[t] || 0) + 1; });
  const items = Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => ({ k, v }));
  hbars($("#townChart"), items, (k) => { S.town = S.town === k ? "" : k; $("#town").value = S.town; render(); }, S.town);
}
const BANDS = [[0, 250e3, "Under $250k"], [250e3, 400e3, "$250k–400k"], [400e3, 600e3, "$400k–600k"], [600e3, 900e3, "$600k–900k"], [900e3, 1.5e6, "$900k–1.5M"], [1.5e6, Infinity, "$1.5M+"]];
function renderPrices(rows) {
  const items = BANDS.map(([lo, hi, label]) => ({ k: label, v: rows.filter((l) => l.salePrice >= lo && l.salePrice < hi && l.salePrice > 0).length }));
  const none = rows.filter((l) => !l.salePrice).length;
  if (none) items.push({ k: "Not disclosed", v: none });
  hbars($("#priceChart"), items, (k) => {
    const b = BANDS.find((x) => x[2] === k);
    if (!b) return;
    const same = +S.minp === b[0] && (b[1] === Infinity ? !S.maxp : +S.maxp === b[1]);
    S.minp = same ? "" : String(b[0]); S.maxp = same || b[1] === Infinity ? "" : String(b[1]);
    $("#minp").value = S.minp; $("#maxp").value = S.maxp; render();
  });
}

const STATUS_LABEL = { new: "New", mailed: "Mailed", contacted: "Contacted", dead: "Not interested" };
function contactCell(l) {
  const m = markOf(l.id);
  const phone = m.phone || l.phone, email = m.email || l.email;
  if (!phone && !email) return '<span class="l2" title="Not part of public property records. Add it in the lead panel.">—</span>';
  return `${phone ? `<div class="l1 num">${esc(phone)}</div>` : ""}${email ? `<div class="l2">${esc(email)}</div>` : ""}`;
}
const fmtMonth = (ym) => parseDay(ym + "-01").toLocaleDateString("en-US", { month: "short", year: "numeric" });
function saleCell(l) {
  if (l.datePrecision === "month") return `<div class="l1">${fmtMonth(l.saleMonth)}</div><div class="l2">Month only</div>`;
  return `<div class="l1">${fmtDate(l.saleDate)}</div><div class="l2">${daysAgo(l.saleDate)}d ago</div>`;
}
function renderTable(rows) {
  $("#count").textContent = `${rows.length.toLocaleString()} of ${DATA.leads.length.toLocaleString()}`;
  $("#empty").hidden = rows.length > 0;
  $$("#tbl th").forEach((th) => th.setAttribute("aria-sort", th.dataset.k === S.sort ? (S.dir > 0 ? "ascending" : "descending") : "none"));
  const out = [];
  for (const l of rows.slice(0, 1500)) {
    const st = markOf(l.id).status || "new";
    out.push(`<tr data-id="${esc(l.id)}" class="${S.sel === l.id ? "sel" : ""}">
      <td><span class="grade ${l.grade}">${l.grade}</span><span class="score num">${l.score}</span></td>
      <td>${saleCell(l)}</td>
      <td><div class="l1">${esc(l.address)}</div><div class="l2">${esc([l.city, l.zip].filter(Boolean).join(" "))} · ${esc(l.county)}</div></td>
      <td><div class="l1">${esc(l.ownerName || "—")}</div><div class="l2">${l.ownerOccupied ? "Lives at property" : esc(l.ownerMailing || "Mailing address not listed")}</div></td>
      <td>${contactCell(l)}</td>
      <td class="r num">${money(l.salePrice)}</td>
      <td class="r num">${l.yearBuilt || "—"}</td>
      <td class="r num">${fmtNum(l.sqft)}</td>
      <td class="r num">${l.acres ? fmtNum(l.acres, 2) : "—"}</td>
      <td><div class="l2">${esc(l.source)}</div></td>
      <td><span class="status-pill ${st}">${STATUS_LABEL[st]}</span></td>
    </tr>`);
  }
  $("#rows").innerHTML = out.join("");
}

/* ---------------- Drawer ---------------- */
function openDrawer(id) {
  const l = DATA.leads.find((x) => x.id === id);
  if (!l) return;
  S.sel = id;
  $$("#rows tr").forEach((tr) => tr.classList.toggle("sel", tr.dataset.id === id));
  const m = markOf(id);
  const mapQ = encodeURIComponent(`${l.address}, ${l.city || ""}, ${l.state} ${l.zip || ""}`);
  const label = [l.ownerName, l.ownerOccupied ? `${l.address}\n${l.city || ""}, ${l.state} ${l.zip || ""}` : l.ownerMailing].filter(Boolean).join("\n");
  const kv = (pairs) => `<dl class="kv">${pairs.filter(([, v]) => v !== undefined).map(([k, v]) => `<dt>${k}</dt><dd>${v ?? "—"}</dd>`).join("")}</dl>`;
  const d = $("#drawer");
  d.innerHTML = `
    <header>
      <div class="row"><h3>${esc(l.address)}</h3><button class="btn" id="closeDrawer" type="button">Close</button></div>
      <div class="sub">${esc([l.city, l.state, l.zip].filter(Boolean).join(", "))} · ${esc(l.county)} County</div>
    </header>
    <div class="body">
      <section>
        <h4>Lead quality</h4>
        <div style="margin-bottom:6px"><span class="grade ${l.grade}">${l.grade}</span><span class="score num">${l.score} / 100</span></div>
        <ul class="reasons">${l.reasons.map((r) => `<li class="${r.startsWith("−") ? "neg" : ""}">${esc(r)}</li>`).join("")}</ul>
      </section>
      <section>
        <h4>New owner</h4>
        ${kv([["Name", esc(l.ownerName || "—")], ["Buyer type", esc(l.ownerType)], ["Lives at property", l.ownerOccupied ? "Yes, mailing address matches" : "No or unknown"]])}
        <div style="margin-top:10px" class="mailing" id="mailLabel">${esc(label || "No mailing address on record")}</div>
        <div class="actions" style="margin-top:8px">
          <button class="btn" type="button" id="copyLabel">Copy mailing label</button>
          <a class="btn" href="https://www.google.com/maps/search/?api=1&query=${mapQ}" target="_blank" rel="noopener">Open in Maps</a>
          ${l.recordUrl ? `<a class="btn" href="${esc(l.recordUrl)}" target="_blank" rel="noopener">County record</a>` : ""}
        </div>
      </section>
      <section>
        <h4>Contact</h4>
        <p class="l2" style="margin:0 0 8px;font-size:12px;color:var(--ink-3)">Public property records don't include phone or email. Add what you find; it's saved in this browser only.</p>
        ${kv([
          ["Phone", `<input id="ph" value="${esc(m.phone || l.phone || "")}" style="width:100%;height:30px;border:1px solid var(--rule);border-radius:2px;padding:0 8px">`],
          ["Email", `<input id="em" value="${esc(m.email || l.email || "")}" style="width:100%;height:30px;border:1px solid var(--rule);border-radius:2px;padding:0 8px">`],
          ["Status", `<select id="st">${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${(m.status || "new") === k ? "selected" : ""}>${v}</option>`).join("")}</select>`],
        ])}
        <div style="margin-top:8px"><textarea id="nt" placeholder="Notes">${esc(m.notes || "")}</textarea></div>
      </section>
      <section>
        <h4>Sale</h4>
        ${kv([["Recorded", l.datePrecision === "month" ? fmtMonth(l.saleMonth) + " (county publishes month only)" : fmtDateLong(l.saleDate) + ` (${daysAgo(l.saleDate)} days ago)`], ["Price", money(l.salePrice)], ["Deed", esc(l.deed || "—")], ["Previous sale", l.prevSaleDate ? `${fmtDate(l.prevSaleDate)} ${parseDay(l.prevSaleDate).getFullYear()}${l.prevSalePrice ? " · " + money(l.prevSalePrice) : ""}` : "—"], ["Seller", esc(l.seller || "—")], ["Sale qualifier", esc(l.saleQualifier ? l.saleQualifier.toLowerCase().replace(/^./, (c) => c.toUpperCase()) : "—")]])}
      </section>
      <section>
        <h4>Property</h4>
        ${kv([["Parcel ID", `<span class="num">${esc(l.parcelId)}</span>`], ["Land use", esc(l.landUse || "—")], ["Year built", l.yearBuilt || "—"], ["Heated sq ft", fmtNum(l.sqft)], ["Lot", l.acres ? fmtNum(l.acres, 2) + " acres" : "—"], ["Bedrooms / baths", l.beds || l.baths ? `${l.beds ?? "—"} / ${l.baths ?? "—"}` : "—"], ["Assessed value", money(l.assessed)], ["Details", l.features?.length ? esc(l.features.join(" · ")) : "—"], ["Coordinates", l.lat ? `<span class="num">${l.lat.toFixed(5)}, ${l.lon.toFixed(5)}</span>` : "—"]])}
      </section>
      <section>
        <h4>Source</h4>
        ${kv([["Dataset", esc(l.source)], ["Pulled", new Date(DATA.generatedAt).toLocaleString()]])}
      </section>
    </div>`;
  d.hidden = false;
  $("#closeDrawer").onclick = closeDrawer;
  $("#copyLabel").onclick = async () => { await navigator.clipboard.writeText($("#mailLabel").textContent); $("#copyLabel").textContent = "Copied"; };
  const persist = () => {
    marks[id] = { ...markOf(id), phone: $("#ph").value.trim(), email: $("#em").value.trim(), status: $("#st").value, notes: $("#nt").value };
    saveMarks(); renderKpis(filtered()); renderTable(sorted(filtered()));
  };
  ["#ph", "#em", "#nt"].forEach((s) => $(s).addEventListener("change", persist));
  $("#st").addEventListener("change", persist);
}
function closeDrawer() { $("#drawer").hidden = true; S.sel = null; $$("#rows tr.sel").forEach((tr) => tr.classList.remove("sel")); }

/* ---------------- CSV ---------------- */
function csv(rows, cols) {
  const q = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [cols.map((c) => q(c[0])).join(","), ...rows.map((r) => cols.map((c) => q(c[1](r))).join(","))].join("\n");
}
function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const splitMail = (l) => {
  if (l.ownerOccupied || !l.ownerMailing) return { street: l.address, city: l.city, state: l.state, zip: l.zip };
  return l.mailParts || { street: l.ownerMailing, city: "", state: "", zip: "" };
};

/* ---------------- Live refresh ---------------- */
async function refreshLive() {
  const btn = $("#refreshBtn");
  btn.disabled = true;
  const n = $("#notice");
  n.hidden = false;
  try {
    const fresh = await fetchAllLeads({ days: 30, previous: DATA, onProgress: (msg) => (n.textContent = msg) });
    if (!fresh.leads.length && DATA.leads.length) throw new Error("No county returned data");
    DATA = fresh;
    try { localStorage.setItem(LIVE_SLOT, JSON.stringify(fresh)); } catch {}
    hydrate();
    if (!DATA.sources.some((s) => s.status !== "ok")) { n.hidden = false; n.textContent = `Refreshed from county records: ${DATA.leads.length.toLocaleString()} sales in the last 30 days.`; }
    else n.textContent += " Some county servers only accept connections from US networks; the daily automatic refresh runs from the US and covers them.";
  } catch (e) {
    n.textContent = "Refresh failed: " + e.message + ". Showing the last saved pull.";
  }
  btn.disabled = false;
}

/* ---------------- Wiring ---------------- */
let wired = false;
function wire() {
  if (wired) return; wired = true;
  const bind = (sel, key, ev = "input") => $(sel).addEventListener(ev, (e) => { S[key] = e.target.value; if (key === "county") { S.town = ""; fillTowns(); } render(); });
  bind("#q", "q"); bind("#county", "county", "change"); bind("#town", "town", "change"); bind("#grade", "grade", "change");
  bind("#owner", "owner", "change"); bind("#minp", "minp"); bind("#maxp", "maxp"); bind("#status", "status", "change");
  $$("#days button").forEach((b) => b.addEventListener("click", () => {
    S.days = +b.dataset.d; S.day = "";
    $$("#days button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    render();
  }));
  $("#resetBtn").onclick = () => {
    Object.assign(S, { q: "", days: 30, county: "", town: "", grade: "", owner: "", minp: "", maxp: "", status: "", day: "" });
    ["#q", "#county", "#grade", "#owner", "#minp", "#maxp", "#status"].forEach((s) => ($(s).value = ""));
    $$("#days button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.d === "30"));
    fillTowns(); render();
  };
  $$("#tbl th").forEach((th) => th.querySelector("button").addEventListener("click", () => {
    const k = th.dataset.k;
    if (S.sort === k) S.dir *= -1; else { S.sort = k; S.dir = ["score", "saleDate", "salePrice", "yearBuilt", "sqft", "acres"].includes(k) ? -1 : 1; }
    renderTable(sorted(filtered()));
  }));
  $("#rows").addEventListener("click", (e) => { const tr = e.target.closest("tr"); if (tr) openDrawer(tr.dataset.id); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
  $("#csvBtn").onclick = () => {
    const rows = sorted(filtered());
    download(`cdb-leads-${new Date().toISOString().slice(0, 10)}.csv`, csv(rows, [
      ["Grade", (l) => l.grade], ["Score", (l) => l.score], ["Sale date", (l) => l.saleDate], ["Sale price", (l) => l.salePrice || ""],
      ["Owner", (l) => l.ownerName], ["Buyer type", (l) => l.ownerType], ["Owner occupied", (l) => (l.ownerOccupied ? "Y" : "N")],
      ["Property address", (l) => l.address], ["City", (l) => l.city], ["State", (l) => l.state], ["Zip", (l) => l.zip], ["County", (l) => l.county],
      ["Mailing address", (l) => (l.ownerOccupied ? `${l.address}, ${l.city}, ${l.state} ${l.zip}` : l.ownerMailing)],
      ["Phone", (l) => markOf(l.id).phone || l.phone || ""], ["Email", (l) => markOf(l.id).email || l.email || ""],
      ["Year built", (l) => l.yearBuilt || ""], ["Heated sqft", (l) => l.sqft || ""], ["Acres", (l) => l.acres || ""], ["Assessed", (l) => l.assessed || ""],
      ["Land use", (l) => l.landUse], ["Parcel ID", (l) => l.parcelId], ["Deed", (l) => l.deed], ["Lat", (l) => l.lat || ""], ["Lon", (l) => l.lon || ""],
      ["Status", (l) => STATUS_LABEL[markOf(l.id).status || "new"]], ["Notes", (l) => markOf(l.id).notes || ""], ["Why this grade", (l) => l.reasons.join("; ")], ["Source", (l) => l.source],
    ]));
  };
  $("#mailBtn").onclick = () => {
    const rows = sorted(filtered()).filter((l) => l.ownerType !== "Company");
    download(`cdb-mailing-${new Date().toISOString().slice(0, 10)}.csv`, csv(rows, [
      ["Full name", (l) => l.ownerName], ["Mailing street", (l) => splitMail(l).street], ["Mailing city", (l) => splitMail(l).city],
      ["Mailing state", (l) => splitMail(l).state], ["Mailing zip", (l) => splitMail(l).zip],
      ["Property street", (l) => l.address], ["Property city", (l) => l.city], ["Property state", (l) => l.state], ["Property zip", (l) => l.zip],
      ["Sale date", (l) => l.saleDate], ["Grade", (l) => l.grade],
    ]));
  };
  $("#refreshBtn").onclick = refreshLive;
  $("#lockBtn").onclick = () => { sessionStorage.removeItem(KEY_SLOT); location.reload(); };
}

boot();
