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

// Mecklenburg
const MO = "https://meckgis.mecklenburgcountync.gov/server/rest/services/TaxParcel_Camaownershipvalues/FeatureServer/0";
const MC = "https://meckgis.mecklenburgcountync.gov/server/rest/services/TaxParcel_camadata/FeatureServer/0";
await sample(MO, W("dte_dateofsale"), "*", 3, { orderByFields: "dte_dateofsale DESC" });
await sample(MC, W("saledate"), "*", 3, { orderByFields: "saledate DESC" });
await stats(MC, W("saledate"), "landuse_description");
await stats(MC, W("saledate"), "validsale");
await stats(MC, W("saledate"), "typeofdeed");
await stats(MC, W("saledate") + " AND saleprice > 0", "city");
await dir("https://meckgis.mecklenburgcountync.gov/server/rest/services/CamaDataTables/FeatureServer");
// Union live
for (const f of ["Property_Tax_Live", "LandRecordsPro", "Hosted"]) await dir("https://gis.unioncountync.gov/server/rest/services/" + f);
// Iredell
const IR = "https://maps.iredellcountync.gov/server/rest/services/Data/TaxSQL_Parcels/FeatureServer/0";
await sample(IR, "Sale_Yr=2026", "PIN,Name,DeedDate,Sale_Date,Sale_Yr,Sales_Price,QualifiedCode,Land_Use_Code,Building_Use,AYB,Actual_Heated_Area,HouseNumber,STREET,STYPE,CityLocationDescription,ADD1,CITY,ZIP,Jan1Own1", 5, { orderByFields: "DeedDate DESC" });
await stats(IR, "Sale_Yr=2026", "Sale_Date");
// Cabarrus
await dir("https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Tax_Parcel/MapServer");
await dir("https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Tax_Parcels/MapServer");
await sample("https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Tax_Parcels/MapServer/1", "SaleYear=2026 AND SaleMonth>=11", "*", 2);
await fields("https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Addresses/MapServer/0");
await dir("https://location.cabarruscounty.us/arcgisservices/rest/services");
// Gaston alternates
for (const u of ["https://gis.gastongov.com/publicgis/rest/services", "https://gis.gastongov.com/arcgis/rest/services", "https://gis.gastongov.com/server/rest/services", "https://gis.gastongov.com/"]) await dir(u);
const hs = await get("https://hub.arcgis.com/api/v3/search?q=" + encodeURIComponent("gaston county parcels") + "&page[size]=15");
try { console.log("\n### HUB gaston", JSON.parse(hs.txt).data.map((d) => d.attributes.name + " | " + d.attributes.url + " | " + d.attributes.modified).join("\n")); } catch { console.log("hub fail", hs.status); }
const hl = await get("https://hub.arcgis.com/api/v3/search?q=" + encodeURIComponent("lincoln county nc parcels") + "&page[size]=15");
try { console.log("\n### HUB lincoln", JSON.parse(hl.txt).data.map((d) => d.attributes.name + " | " + d.attributes.url + " | " + d.attributes.modified).join("\n")); } catch { console.log("hub fail", hl.status); }
// York
const YK = "https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Parcels/FeatureServer/0";
await sample(YK, W("DateSold") + " AND SalePrice > 0", "*", 2, { orderByFields: "DateSold DESC" });
await stats(YK, W("DateSold") + " AND SalePrice > 0", "LandUseDesc");
await stats(YK, W("DateSold") + " AND SalePrice > 0", "MuniTaxDist");
