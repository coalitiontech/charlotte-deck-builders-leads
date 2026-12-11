// Pull the last 30 days of sales from every county source, score them, and write the
// AES-GCM encrypted bundle the dashboard decrypts with the site password.
//   DASHBOARD_PASSWORD=... node scripts/build.mjs
import { readFile, writeFile, mkdir, appendFile } from "node:fs/promises";
import { webcrypto as crypto } from "node:crypto";
import { fetchAllLeads } from "../docs/sources.js";

const PASSWORD = process.env.DASHBOARD_PASSWORD;
if (!PASSWORD) { console.error("Set DASHBOARD_PASSWORD"); process.exit(1); }
const OUT = new URL("../docs/data.enc.json", import.meta.url);
const ITER = 250000;
const b64 = (u8) => Buffer.from(u8).toString("base64");
const unb64 = (s) => new Uint8Array(Buffer.from(s, "base64"));

async function keyFor(salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(PASSWORD), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

let previous = null;
try {
  const env = JSON.parse(await readFile(OUT, "utf8"));
  const key = await keyFor(unb64(env.salt));
  previous = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(env.iv) }, key, unb64(env.ct))));
} catch { /* first run or password changed */ }

const data = await fetchAllLeads({ days: +(process.env.DAYS || 30), previous, onProgress: (m) => console.log(m) });

const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(salt), new TextEncoder().encode(JSON.stringify(data))));
await writeFile(OUT, JSON.stringify({ v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));

if (!process.env.CI) {
  await mkdir(new URL("../data/", import.meta.url), { recursive: true });
  await writeFile(new URL("../data/leads.json", import.meta.url), JSON.stringify(data, null, 1));
}

const grades = data.leads.reduce((m, l) => ((m[l.grade] = (m[l.grade] || 0) + 1), m), {});
const lines = [
  `### Lead pull ${data.generatedAt}`,
  `Window ${data.windowStart} → ${data.windowEnd}: **${data.leads.length}** leads (A ${grades.A || 0} · B ${grades.B || 0} · C ${grades.C || 0})`,
  "", "| County | Leads | Status |", "|---|---:|---|",
  ...data.sources.map((s) => `| ${s.county} | ${s.count} | ${s.status}${s.note ? ` — ${s.note}` : ""} |`),
];
// Field coverage per county (no personal data: Actions logs on a public repo are public).
const F = ["city", "zip", "yearBuilt", "sqft", "acres", "lat", "seller", "ownerOccupied"];
lines.push("", "| County | " + F.join(" | ") + " |", "|---|" + F.map(() => "---:").join("|") + "|");
for (const c of [...new Set(data.leads.map((l) => l.county))]) {
  const L = data.leads.filter((l) => l.county === c);
  lines.push(`| ${c} | ` + F.map((f) => Math.round((L.filter((l) => l[f]).length / L.length) * 100) + "%").join(" | ") + " |");
}
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
