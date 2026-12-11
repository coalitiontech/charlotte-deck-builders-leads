// Probe county GIS endpoints from a US runner: fields, record limit, recent-sale counts, samples.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);

async function get(url) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 45000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Origin: "https://coalitiontech.github.io" }, signal: c.signal });
    const txt = await r.text();
    return { status: r.status, cors: r.headers.get("access-control-allow-origin"), txt };
  } catch (e) { return { status: "ERR " + e.message }; } finally { clearTimeout(t); }
}
async function dir(url) {
  const r = await get(url + "?f=json");
  console.log("\n### DIR", url, r.status);
  try { const d = JSON.parse(r.txt); console.log("folders:", (d.folders || []).join(", ")); console.log("services:", (d.services || []).map((s) => s.name + ":" + s.type).join(", ")); if (d.layers) console.log("layers:", d.layers.map((l) => l.id + "=" + l.name).join(", ")); if (d.tables) console.log("tables:", d.tables.map((l) => l.id + "=" + l.name).join(", ")); }
  catch { console.log((r.txt || "").slice(0, 200)); }
}
async function layer(url, where, extra = "") {
  console.log("\n### LAYER", url);
  const m = await get(url + "?f=json");
  try {
    const d = JSON.parse(m.txt);
    if (d.error) { console.log("error", JSON.stringify(d.error)); return; }
    console.log("name:", d.name, "max:", d.maxRecordCount, "lastEdit:", d.editingInfo?.lastEditDate ? new Date(d.editingInfo.lastEditDate).toISOString() : "", "CORS:", m.cors);
    console.log("fields:", (d.fields || []).map((f) => f.name + ":" + f.type.replace("esriFieldType", "")).join(", "));
  } catch { console.log("meta status", m.status, (m.txt || "").slice(0, 200)); return; }
  if (!where) return;
  const q = (p) => url + "/query?" + new URLSearchParams({ where, f: "json", ...p }).toString();
  const cnt = await get(q({ returnCountOnly: "true" }));
  console.log("where:", where, "→", (cnt.txt || cnt.status + "").slice(0, 200), "CORS:", cnt.cors);
  const s = await get(q({ outFields: "*", resultRecordCount: "2", returnGeometry: "true", outSR: "4326", ...extra }));
  console.log("sample:", (s.txt || s.status + "").slice(0, 2500));
}

const W = (f) => `${f} >= DATE '${since}'`;
await dir("https://meckgis.mecklenburgcountync.gov/server/rest/services");
await layer("https://meckgis.mecklenburgcountync.gov/server/rest/services/TaxParcel_Camaownershipvalues/FeatureServer/0", W("dte_dateofsale"));
await layer("https://meckgis.mecklenburgcountync.gov/server/rest/services/TaxParcel_camadata/FeatureServer/0", W("saledate"));
await dir("https://gis.gastongov.com/publicgis/rest/services/PublicGIS");
await layer("https://gis.gastongov.com/publicgis/rest/services/PublicGIS/Parcels/FeatureServer/0", W("SALEDATE"));
await dir("https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData");
await layer("https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Tax_Parcels/MapServer/1", "SaleYear=2026 AND SaleMonth>=11");
await dir("https://maps.iredellcountync.gov/server/rest/services");
await dir("https://maps.iredellcountync.gov/server/rest/services/Tax");
await layer("https://maps.iredellcountync.gov/server/rest/services/Data/TaxSQL_Parcels/FeatureServer/0", "Sale_Yr=2026");
await dir("https://gis.unioncountync.gov/server/rest/services");
await dir("https://services2.arcgis.com/Z7YhSKLuj0a3XHN6/arcgis/rest/services");
await dir("https://gis.lincolncounty.org/arcgis/rest/services");
await dir("https://gis.lincolncountync.gov/arcgis/rest/services");
