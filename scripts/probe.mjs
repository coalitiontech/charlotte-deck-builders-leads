// Probe county GIS endpoints from a US runner: fields, record limit, recent-sale counts, samples.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);

async function get(url) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 45000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: c.signal });
    return { status: r.status, txt: await r.text() };
  } catch (e) { return { status: "ERR " + e.message + " " + (e.cause?.code || "") }; } finally { clearTimeout(t); }
}
async function dir(url) {
  const r = await get(url + "?f=json");
  console.log("\n### DIR", url, r.status);
  try { const d = JSON.parse(r.txt); console.log("services:", (d.services || []).map((s) => s.name + ":" + s.type).join(", "), "folders:", (d.folders || []).join(",")); if (d.layers) console.log("layers:", d.layers.map((l) => l.id + "=" + l.name).join(", ")); if (d.tables) console.log("tables:", d.tables.map((l) => l.id + "=" + l.name).join(", ")); }
  catch { console.log((r.txt || "").slice(0, 300)); }
}
async function fields(url) {
  const m = await get(url + "?f=json");
  try { const d = JSON.parse(m.txt); console.log("\n### FIELDS", url, d.name, "max", d.maxRecordCount); console.log((d.fields || []).map((f) => f.name + ":" + f.type.replace("esriFieldType", "")).join(", ")); } catch { console.log("\n### FIELDS", url, m.status); }
}
async function sample(url, where, out = "*", n = 3, extra = {}) {
  const q = (p) => url + "/query?" + new URLSearchParams({ where, f: "json", ...p }).toString();
  const cnt = await get(q({ returnCountOnly: "true" }));
  console.log("\n### SAMPLE", url, "|", where, "→", (cnt.txt || cnt.status + "").slice(0, 150));
  const s = await get(q({ outFields: out, resultRecordCount: String(n), returnGeometry: "false", ...extra }));
  try { const d = JSON.parse(s.txt); if (d.error) console.log(JSON.stringify(d.error)); (d.features || []).forEach((f) => console.log(JSON.stringify(f.attributes))); } catch { console.log((s.txt || s.status + "").slice(0, 400)); }
}
async function stats(url, where, field) {
  const q = url + "/query?" + new URLSearchParams({ where, f: "json", outFields: field, groupByFieldsForStatistics: field, outStatistics: JSON.stringify([{ statisticType: "count", onStatisticField: field, outStatisticFieldName: "n" }]) });
  const s = await get(q);
  try { const d = JSON.parse(s.txt); console.log("\n### STATS", field, (d.features || []).map((f) => f.attributes[field] + "=" + f.attributes.n).join(" | ").slice(0, 2500)); } catch { console.log("stats fail", s.status); }
}
const W = (f) => `${f} >= DATE '${since}'`;
await dir("https://gis.unioncountync.gov/server/rest/services/Property_Tax_Live/Parcels/MapServer");
for (const i of [0,1,2,3]) await fields("https://gis.unioncountync.gov/server/rest/services/Property_Tax_Live/Parcels/MapServer/" + i);
await dir("https://gis.unioncountync.gov/server/rest/services/ParcelCentroids/MapServer");
await fields("https://gis.unioncountync.gov/server/rest/services/ParcelCentroids/MapServer/0");
await fields("https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Tax_Parcel/MapServer/0");
await dir("https://location.cabarruscounty.us/arcgisservices/rest/services/parcel_data");
await dir("https://location.cabarruscounty.us/arcgisservices/rest/services/DataExplorerSearch/FeatureServer");
await fields("https://location.cabarruscounty.us/arcgisservices/rest/services/DataExplorerSearch/FeatureServer/0");
await fields("https://meckgis.mecklenburgcountync.gov/server/rest/services/CamaDataTables/FeatureServer/5");
await sample("https://meckgis.mecklenburgcountync.gov/server/rest/services/CamaDataTables/FeatureServer/5", "1=1", "*", 2);
