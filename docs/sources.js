// County public-record sources for recent home sales, normalized and scored for deck outreach.
// Shared by the scheduled build (Node 20+, scripts/build.mjs) and the in-browser "Refresh now" button.

const IS_NODE = typeof window === "undefined";
const DAY = 86400000;
const MIN_PRICE = 25000; // below this a deed is almost always a family/trust/refi transfer, not a purchase

/* ---------------- HTTP / ArcGIS helpers ---------------- */
async function getJSON(url, { timeout = IS_NODE ? 60000 : 25000, tries = IS_NODE ? 3 : 1 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), timeout);
    try {
      const r = await fetch(url, { signal: c.signal, headers: IS_NODE ? { "User-Agent": "Mozilla/5.0 (compatible; CDB-LeadDesk/1.0)" } : {} });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
      return j;
    } catch (e) {
      last = e.name === "AbortError" ? new Error("timed out") : e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    } finally { clearTimeout(t); }
  }
  throw last;
}

async function queryAll(layer, params, pageSize = 1000) {
  const out = [];
  for (let offset = 0; offset < 20000; offset += pageSize) {
    const qs = new URLSearchParams({ f: "json", outFields: "*", returnGeometry: "false", resultOffset: String(offset), resultRecordCount: String(pageSize), ...params });
    const j = await getJSON(`${layer}/query?${qs}`);
    const feats = j.features || [];
    out.push(...feats);
    if (!j.exceededTransferLimit && feats.length < pageSize) break;
  }
  return out;
}

const isoDay = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);
const ymd = (d) => d.toISOString().slice(0, 10);

function centroid(geom) {
  const ring = geom?.rings?.[0];
  if (!ring?.length) return [null, null];
  let x = 0, y = 0;
  for (const [px, py] of ring) { x += px; y += py; }
  return [+(y / ring.length).toFixed(6), +(x / ring.length).toFixed(6)];
}

/* ---------------- Text helpers ---------------- */
const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const SMALL = new Set(["LLC", "LP", "LLP", "INC", "II", "III", "IV", "NC", "SC", "PO", "NE", "NW", "SE", "SW", "N", "S", "E", "W"]);
export function titleCase(s) {
  s = clean(s);
  if (!s) return "";
  return s.toLowerCase().replace(/\b([a-z][a-z']*)\b/g, (w) => (SMALL.has(w.toUpperCase()) && w.length <= 3 && w !== "e" ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
}
function streetKey(s) {
  s = clean(s).toUpperCase().replace(/[.,#]/g, " ");
  const m = s.match(/^(\d+)\s+(?:[NSEW]\s+)?([A-Z0-9]+)/);
  return m ? m[1] + " " + m[2] : s.slice(0, 12);
}
const COMPANY = /\b(LLC|L L C|INC|CORP|CORPORATION|COMPANY|CO\b|HOMES|HOME BUILDERS|BUILDERS|CONSTRUCTION|PROPERTIES|PROPERTY|HOLDINGS|INVESTMENT|INVESTMENTS|INVESTORS|CAPITAL|VENTURES|LP\b|LLP|LTD|PARTNERS|PARTNERSHIP|BANK|ASSOCIATION|ASSOC|REALTY|HOUSING|CHURCH|MINISTRIES|COUNTY|CITY OF|TOWN OF|STATE OF|SECRETARY|FEDERAL|FANNIE|FREDDIE|MORTGAGE|FUND|REIT|RENTAL|RESIDENTIAL|OPENDOOR|OFFERPAD|AMERICAN HOMES|INVITATION|PROGRESS|TRICON|DEVELOPMENT|GROUP|ENTERPRISES|SOLUTIONS|SERVICES|MANAGEMENT|HABITAT|AUTHORITY|DR HORTON|D R HORTON|LENNAR|PULTE|NVR|TAYLOR MORRISON|MERITAGE|TOLL BROTHERS|M\/I HOMES|SHEA)\b/;
const TRUST = /\b(TRUST|TRUSTEE|TRUSTEES|TR\b|REVOCABLE|LIVING|ESTATE OF|FAMILY TR)\b/;
export function ownerType(name) {
  const n = clean(name).toUpperCase();
  if (!n) return "Individual";
  if (COMPANY.test(n)) return "Company";
  if (TRUST.test(n)) return "Trust";
  return "Individual";
}
// "SMITH JOHN A" + "SMITH JANE" -> "John A Smith & Jane Smith" when we know first/last; otherwise title-case as recorded.
function personName(last, first) {
  last = clean(last); first = clean(first);
  if (!last) return "";
  return titleCase(first ? `${first} ${last}` : last);
}
function joinOwners(...names) {
  const list = names.map(clean).filter(Boolean);
  return [...new Set(list)].join(" & ");
}

/* ---------------- Service area ---------------- */
// Towns Charlotte Deck Builders lists on its Areas We Serve page.
export const SERVICE_TOWNS = ["CHARLOTTE", "BELMONT", "CLOVER", "CONCORD", "CORNELIUS", "CRAMERTON", "DAVIDSON", "HARRISBURG", "HUNTERSVILLE", "INDIAN TRAIL", "KANNAPOLIS", "LAKE WYLIE", "LINCOLNTON", "MARVIN", "MONROE", "MATTHEWS", "MINT HILL", "MOORESVILLE", "MOUNT HOLLY", "NEWELL", "PINEVILLE", "STALLINGS", "TEGA CAY", "WAXHAW", "WEDDINGTON", "WESLEY CHAPEL", "WOODFORD GREEN", "FORT MILL"];

/* ---------------- Lead scoring ---------------- */
export function scoreLead(l, now = Date.now()) {
  let s = 0;
  const why = [];
  const age = Math.round((now - new Date(l.saleDate + "T12:00:00").getTime()) / DAY);
  if (l.datePrecision === "month") { s += 12; why.push("+12 Sold this month or last (county publishes month only)"); }
  else if (age <= 7) { s += 25; why.push("+25 Recorded in the last 7 days"); }
  else if (age <= 14) { s += 20; why.push("+20 Recorded 8–14 days ago"); }
  else if (age <= 21) { s += 14; why.push("+14 Recorded 15–21 days ago"); }
  else { s += 8; why.push("+8 Recorded 22–30 days ago"); }

  if (l.ownerType === "Individual") { s += 20; why.push("+20 Bought by an individual"); }
  else if (l.ownerType === "Trust") { s += 12; why.push("+12 Bought by a family trust"); }
  else why.push("−0 Bought by a company: likely investor, builder or rental");

  if (l.ownerOccupied) { s += 15; why.push("+15 Tax bills go to the property, so the buyer plans to live there"); }
  else if (l.mailState && !["NC", "SC"].includes(l.mailState)) { s -= 5; why.push("−5 Owner mails from out of state (absentee)"); }
  else why.push("−0 Mailing address differs from the property");

  const p = l.salePrice || 0;
  if (p >= 300000 && p <= 1200000) { s += 15; why.push("+15 Price in the $300k–$1.2M core deck-buyer range"); }
  else if ((p >= 200000 && p < 300000) || (p > 1200000 && p <= 2000000)) { s += 9; why.push("+9 Price just outside the core range"); }
  else if (p > 2000000) { s += 6; why.push("+6 Luxury sale over $2M"); }
  else { s += 2; why.push("+2 Price under $200k"); }

  const use = (l.landUse || "").toUpperCase();
  if (/CONDO/.test(use)) { s -= 8; why.push("−8 Condo: exterior is usually HOA-controlled"); }
  else if (/TOWN/.test(use)) { s += 4; why.push("+4 Townhome: small deck or patio possible"); }
  else { s += 10; why.push("+10 Detached single-family home"); }

  if (l.acres >= 0.5) { s += 8; why.push("+8 Half-acre lot or larger"); }
  else if (l.acres >= 0.2) { s += 5; why.push("+5 Lot of 0.2 acres or more"); }

  const yr = new Date(now).getFullYear();
  if (l.yearBuilt && l.yearBuilt >= yr - 2) { s += 7; why.push("+7 New construction: most new builds ship without a deck"); }
  else if (l.yearBuilt && l.yearBuilt <= yr - 20) { s += 6; why.push("+6 Home is 20+ years old: an existing deck may be due for replacement"); }
  else if (l.yearBuilt) { s += 2; why.push("+2 Home built " + l.yearBuilt); }

  if (SERVICE_TOWNS.includes((l.city || "").toUpperCase())) { s += 5; why.push("+5 In a listed service-area town"); }

  s = Math.max(0, Math.min(100, s));
  return { score: s, grade: s >= 80 ? "A" : s >= 65 ? "B" : "C", reasons: why };
}

/* ---------------- Normalization ---------------- */
function finalize(l) {
  l.state = l.state || "NC";
  l.address = titleCase(l.address);
  l.city = titleCase(l.city);
  l.ownerName = titleCase(l.ownerName);
  l.ownerType = ownerType(l.ownerRaw || l.ownerName);
  delete l.ownerRaw;
  const mailStreet = clean(l.mailStreet);
  l.ownerOccupied = !!mailStreet && streetKey(mailStreet) === streetKey(l.address);
  if (!l.zip && l.ownerOccupied) l.zip = l.mailZip;
  if (/^[\d\s-]*$/.test(l.city) || /uninc/i.test(l.city)) l.city = "";
  if (!l.city && l.ownerOccupied && l.mailCity) l.city = titleCase(l.mailCity);
  if (!l.city) l.city = `${l.county} Co. (unincorporated)`;
  l.zip = clean(l.zip).slice(0, 5);
  l.mailParts = { street: titleCase(mailStreet), city: titleCase(l.mailCity), state: clean(l.mailState).toUpperCase(), zip: clean(l.mailZip).slice(0, 10) };
  l.ownerMailing = mailStreet ? `${l.mailParts.street}, ${l.mailParts.city}, ${l.mailParts.state} ${l.mailParts.zip}`.replace(/\s+,/g, ",").trim() : "";
  l.mailState = l.mailParts.state;
  ["mailStreet", "mailCity", "mailZip"].forEach((k) => delete l[k]);
  l.seller = titleCase(l.seller);
  l.phone = l.phone || null;
  l.email = l.email || null;
  l.id = `${l.countyKey}:${l.parcelId}:${l.saleDate}`;
  Object.assign(l, scoreLead(l));
  return l;
}
const num = (v) => { const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : null; };

/* ---------------- Sources ---------------- */
const MECK = "https://meckgis.mecklenburgcountync.gov/server/rest/services/TaxParcel_camadata/FeatureServer/0";
const YORK = "https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Parcels/FeatureServer/0";
const UNION_ORG = "https://services2.arcgis.com/Z7YhSKLuj0a3XHN6/arcgis/rest/services";
const IREDELL = "https://maps.iredellcountync.gov/server/rest/services/Data/TaxSQL_Parcels/FeatureServer/0";
const CABARRUS = "https://location.cabarruscounty.us/arcgisservices/rest/services/OpenData/Tax_Parcels/MapServer/1";
const CABARRUS_ADDR = "https://location.cabarruscounty.us/arcgisservices/rest/services/DataExplorerSearch/FeatureServer/0";

const YORK_MUNI = { CL: "Clover", FM: "Fort Mill", HG: "Hickory Grove", MC: "McConnells", RH: "Rock Hill", SH: "Sharon", TC: "Tega Cay", YR: "York" };

export const SOURCES = [
  {
    key: "meck", county: "Mecklenburg", state: "NC",
    name: "Mecklenburg County Assessor — tax parcel CAMA data", url: MECK.replace(/\/0$/, ""),
    async pull({ since, until }) {
      const where = `saledate >= DATE '${since}' AND saledate < DATE '${until}' AND saleprice >= ${MIN_PRICE} AND (landuse_description LIKE 'SINGLE FAMILY%' OR landuse_description LIKE 'TOWN HOUSE%' OR landuse_description LIKE 'CONDO%' OR landuse_description = 'RURAL HOMESITE' OR landuse_description LIKE 'MULTI FAMILY DUPLEX%')`;
      const rows = await queryAll(MECK, { where, orderByFields: "saledate DESC" });
      const seen = new Set();
      return rows.map((f) => f.attributes).filter((a) => !seen.has(a.parcelid) && seen.add(a.parcelid)).map((a) => {
        const loc = clean(a.loccity);
        return {
          countyKey: "meck", county: "Mecklenburg", source: "Mecklenburg County Assessor",
          parcelId: a.parcelid, saleDate: isoDay(a.saledate), salePrice: a.saleprice,
          deed: [a.typeofdeed, a.deed_book && `Bk ${a.deed_book} Pg ${a.deed_page}`].filter(Boolean).join(" · "),
          saleQualifier: clean(a.naldesc), seller: a.grantor,
          address: clean(`${a.streetnumber || ""} ${a.streetname || ""}`) || clean(a.address).replace(/\s+[A-Z ]+ NC$/, ""),
          city: loc && loc !== "UNINC" ? loc : "", zip: "",
          ownerName: joinOwners(personName(a.ownrlstnme, a.ownrfrstnme), personName(a.ownr2lstnme, a.ownr2frstnme)),
          ownerRaw: `${a.ownrlstnme || ""} ${a.ownr2lstnme || ""} ${a.ownr2frstnme || ""}`,
          mailStreet: clean(`${a.mailaddr1 || ""} ${a.mailaddr2 || ""}`), mailCity: a.city, mailState: a.state, mailZip: a.zipcode,
          yearBuilt: a.yearbuilt || null, sqft: a.heatedarea || null, acres: a.gisacres ? +a.gisacres.toFixed(3) : null,
          beds: a.bedrooms ?? null, baths: a.fullbath != null ? a.fullbath + (a.halfbath || 0) * 0.5 : null,
          assessed: a.totalvalue || null, landUse: titleCase(a.landuse_description),
          features: [a.storyheight, a.extwall && `${titleCase(a.extwall)} exterior`, a.foundation && titleCase(a.foundation), a.fireplaces ? `${a.fireplaces} fireplace` : "", a.totgararea ? `${a.totgararea} sq ft garage` : "", a.neighbordesc && `Neighborhood: ${titleCase(a.neighbordesc)}`].filter(Boolean).map(titleCase),
          lat: num(a.xcoord), lon: num(a.ycoord), // county stores latitude in xcoord, longitude in ycoord
          recordUrl: `https://polaris3g.mecklenburgcountync.gov/pid/${encodeURIComponent(a.parcelid)}`,
        };
      });
    },
  },
  {
    key: "york", county: "York", state: "SC",
    name: "York County SC GIS — parcels", url: YORK.replace(/\/0$/, ""),
    async pull({ since, until }) {
      const where = `DateSold >= DATE '${since}' AND DateSold < DATE '${until}' AND SalePrice >= ${MIN_PRICE} AND LandUseDesc LIKE 'RES%' AND ImprovedStatus = 'Improved'`;
      const rows = await queryAll(YORK, { where, returnGeometry: "true", outSR: "4326", geometryPrecision: "6", orderByFields: "DateSold DESC" });
      return rows.map((f) => {
        const a = f.attributes, [lat, lon] = centroid(f.geometry);
        return {
          countyKey: "york", county: "York", state: "SC", source: "York County SC GIS",
          parcelId: a.ParcelID, saleDate: isoDay(a.DateSold), salePrice: a.SalePrice,
          deed: a.TransferBook ? `Bk ${a.TransferBook} Pg ${a.TransferPage}` : "", seller: a.PreviousOwner,
          address: a.PropertyAddress, city: YORK_MUNI[a.MuniTaxDist] || "", zip: "",
          ownerName: joinOwners(a.Owner1, a.Owner2, a.Owner3), ownerRaw: `${a.Owner1 || ""} ${a.Owner2 || ""}`,
          mailStreet: clean(`${a.MailAddr1 || ""} ${a.MailApt || ""} ${a.MailAddr2 || ""}`), mailCity: a.MailCity, mailState: a.MailState, mailZip: a.MailZip,
          yearBuilt: a.YearBuilt || null, sqft: a.FinishedSQFT || null, acres: a.deededacres || a.GISSizeAC || null,
          assessed: a.AprTotVal || null, landUse: titleCase(a.BldgTypeDesc || a.LandUseDesc),
          features: [a.subdivision && `Subdivision: ${titleCase(a.subdivision)}`, a.HOMESTEAD === "Y" ? "Homestead exemption" : ""].filter(Boolean),
          lat, lon, recordUrl: null,
        };
      });
    },
  },
  {
    key: "union", county: "Union", state: "NC",
    name: "Union County NC — monthly parcel snapshot", url: UNION_ORG,
    async pull({ since, until }, src) {
      const list = await getJSON(`${UNION_ORG}?f=json`);
      const snaps = (list.services || []).map((s) => s.name).filter((n) => /^Parcels_\d{6}$/.test(n))
        .map((n) => { const d = n.slice(-6); return { n, d: `20${d.slice(4)}-${d.slice(0, 2)}-${d.slice(2, 4)}` }; })
        .sort((a, b) => (a.d < b.d ? 1 : -1));
      if (!snaps.length) throw new Error("no parcel snapshot published");
      const layer = `${UNION_ORG}/${snaps[0].n}/FeatureServer/0`;
      src.url = layer.replace(/\/0$/, "");
      src.note = `Snapshot dated ${snaps[0].d}; sales recorded after that appear when the county publishes the next one.`;
      const where = `s1_SALEDAT >= DATE '${since}' AND s1_SALEDAT < DATE '${until}' AND s1_SALESAM >= ${MIN_PRICE}`;
      const rows = await queryAll(layer, { where, returnGeometry: "true", outSR: "4326", geometryPrecision: "6" });
      return rows.map((f) => {
        const a = f.attributes, [lat, lon] = centroid(f.geometry);
        const use = clean(a.property_u || a.DESC1_DESC || "");
        if (use && !/RES|SINGLE|TOWN|CONDO|MOBILE/i.test(use)) return null;
        return {
          countyKey: "union", county: "Union", source: "Union County NC parcels",
          parcelId: a.PID || a.ACCTNO, saleDate: isoDay(a.s1_SALEDAT), salePrice: a.s1_SALESAM,
          deed: [a.s1_DEEDTYP, a.s1_DEED_BO && `Bk ${a.s1_DEED_BO} Pg ${a.s1_DEED_PA}`].filter(Boolean).join(" · "),
          seller: joinOwners(a.s1_grantor, a.s1_grant_1),
          prevSaleDate: isoDay(a.s2_SALEDAT), prevSalePrice: a.s2_SALESAM || null,
          address: a.PHYSSTRADD, city: clean(a.DIST_TWN || a.TAX_DISTRI || "").replace(/^(TOWN|CITY|VILLAGE) OF /i, ""), zip: "",
          ownerName: joinOwners(a.CURR_NAME1, a.CURR_NAME2), ownerRaw: `${a.CURR_NAME1 || ""} ${a.CURR_NAME2 || ""}`,
          mailStreet: clean(`${a.CURR_ADDR1 || ""} ${a.CURR_ADDR2 || ""}`), mailCity: a.CURR_CITY, mailState: a.CURR_STATE, mailZip: a.CURR_ZIPCO,
          yearBuilt: a.YEARBLT || null, sqft: a.SQFT || null, acres: a.gross_acre || a.mapped_acr || null,
          assessed: a.TOTVAL || a.FMV_TOTAL || null, landUse: /CONDO|TOWN/i.test(`${a.DESC1_DESC} ${a.STRUCTTYPE}`) ? titleCase(a.DESC1_DESC || a.STRUCTTYPE) : "Single Family Residential",
          features: [a.BASEMENT && /Y|FULL|PART/i.test(a.BASEMENT) ? "Basement" : ""].filter(Boolean),
          lat, lon, recordUrl: null,
        };
      }).filter(Boolean);
    },
  },
  {
    key: "iredell", county: "Iredell", state: "NC",
    name: "Iredell County NC — tax parcels", url: IREDELL.replace(/\/0$/, ""),
    async pull({ sinceDate, untilDate }) {
      // Sale_Date is text (MM/DD/YYYY): narrow by month with LIKE, then filter exact dates here.
      const months = [];
      for (let d = new Date(sinceDate); d <= untilDate; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
        months.push(`Sale_Date LIKE '${String(d.getMonth() + 1).padStart(2, "0")}/%/${d.getFullYear()}'`);
      }
      const where = `(${[...new Set(months)].join(" OR ")}) AND Sales_Price >= ${MIN_PRICE} AND Land_Use_Code LIKE '01%'`;
      const rows = await queryAll(IREDELL, { where, returnGeometry: "true", outSR: "4326", geometryPrecision: "6" });
      return rows.map((f) => {
        const a = f.attributes, [lat, lon] = centroid(f.geometry);
        const m = clean(a.Sale_Date).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!m) return null;
        const saleDate = `${m[3]}-${m[1]}-${m[2]}`;
        if (saleDate < ymd(sinceDate) || saleDate > ymd(untilDate)) return null;
        return {
          countyKey: "iredell", county: "Iredell", source: "Iredell County NC tax parcels",
          parcelId: clean(a.PIN).replace(/\.000$/, ""), saleDate, salePrice: a.Sales_Price,
          deed: [a.DocType, a.DWBook && `Bk ${a.DWBook} Pg ${a.DWPage}`].filter(Boolean).join(" · "),
          seller: a.Jan1Own1 && clean(a.Jan1Own1) !== clean(a.Name) ? a.Jan1Own1 : "",
          address: clean(`${a.HouseNumber || ""} ${a.SDIR || ""} ${a.STREET || ""} ${a.STYPE || ""} ${a.ST_SUFFIX || ""}`),
          city: a.CityLocationDescription || "", zip: "",
          ownerName: clean(a.Name).replace(/\+/g, " & "), ownerRaw: a.Name,
          mailStreet: clean(`${a.ADD1 || ""} ${a.ADD2 || ""} ${a.ADD3 || ""}`), mailCity: a.CITY, mailState: a.STATE, mailZip: a.ZIP,
          yearBuilt: a.AYB || null, sqft: a.Actual_Heated_Area || null, acres: a.TaxAcres || null,
          beds: a.Bedroom ?? null, baths: a.Bath != null ? a.Bath + (a.Half_Bath || 0) * 0.5 : null,
          assessed: a.Total_Value || null, landUse: a.Dwelling_Style ? titleCase(a.Dwelling_Style) : "Residential",
          features: [a.SD_Name && `Subdivision: ${titleCase(a.SD_Name)}`, a.Ext_Wall_1 && `${titleCase(a.Ext_Wall_1)} exterior`, a.Fireplace && a.Fireplace !== "0" ? "Fireplace" : ""].filter(Boolean),
          lat, lon, recordUrl: null,
        };
      }).filter(Boolean);
    },
  },
  {
    key: "cabarrus", county: "Cabarrus", state: "NC",
    name: "Cabarrus County NC — open data tax parcels", url: CABARRUS.replace(/\/1$/, ""),
    async pull({ sinceDate, untilDate }, src) {
      src.note = "Cabarrus publishes the sale month, not the day.";
      const y = sinceDate.getFullYear(), m = sinceDate.getMonth() + 1;
      const where = `((SaleYear = ${y} AND SaleMonth >= ${m}) OR SaleYear > ${y}) AND SalePrice >= ${MIN_PRICE} AND VacantOrImproved = 'I'`;
      const rows = (await queryAll(CABARRUS, { where, returnGeometry: "false" })).map((f) => f.attributes);
      // Join site address, city, zip and coordinates from the county address points (by PIN14).
      const addr = {};
      const pins = [...new Set(rows.map((a) => a.PIN14).filter(Boolean))];
      for (let i = 0; i < pins.length; i += 80) {
        const chunk = pins.slice(i, i + 80).map((p) => `'${p}'`).join(",");
        try {
          const feats = await queryAll(CABARRUS_ADDR, { where: `PIN14 IN (${chunk})`, outFields: "PIN14,Full_con_cat,con_cat,City,Zip,LATITUDE,LONGITUDE,UseCode" }, 1000);
          feats.forEach((f) => { if (!addr[f.attributes.PIN14]) addr[f.attributes.PIN14] = f.attributes; });
        } catch { /* address join is best-effort */ }
      }
      const today = ymd(untilDate);
      return rows.map((a) => {
        const ad = addr[a.PIN14] || {};
        const last = new Date(Date.UTC(a.SaleYear, a.SaleMonth, 0));
        const saleDate = ymd(last) > today ? today : ymd(last);
        return {
          countyKey: "cabarrus", county: "Cabarrus", source: "Cabarrus County open data",
          parcelId: clean(a.PIN).replace(/\.0+$/, ""), saleDate, datePrecision: "month", saleMonth: `${a.SaleYear}-${String(a.SaleMonth).padStart(2, "0")}`,
          salePrice: a.SalePrice, deed: [a.InstrumentType, a.DeedBook && `Bk ${a.DeedBook} Pg ${a.DeedPage}`].filter(Boolean).join(" · "),
          address: clean(ad.con_cat || ad.Full_con_cat || "").replace(/,.*$/, "") || "", city: ad.City || "", zip: ad.Zip || "",
          ownerName: joinOwners(a.AcctName1, a.AcctName2), ownerRaw: `${a.AcctName1 || ""} ${a.AcctName2 || ""}`,
          mailStreet: clean(`${a.MailAddr1 || ""} ${a.MailAddr2 || ""} ${a.MailAddr3 || ""}`), mailCity: a.MailCity, mailState: a.MailState, mailZip: a.MailZipCode,
          yearBuilt: null, sqft: null, acres: a.CALCULATED_ACREAGE ? +a.CALCULATED_ACREAGE.toFixed(3) : null,
          assessed: num(a.MarketValue), landUse: "Residential (improved)",
          features: [a.SUBDIV_NAME && `Subdivision: ${titleCase(a.SUBDIV_NAME)}`].filter(Boolean),
          lat: num(ad.LATITUDE), lon: num(ad.LONGITUDE), recordUrl: null,
        };
      }).filter((l) => l.address);
    },
  },
];

// Counties in the service area with no public, machine-readable sales feed (checked Dec 2026).
export const UNAVAILABLE = [
  { key: "gaston", county: "Gaston", state: "NC", name: "Gaston County NC (Belmont, Cramerton, Mount Holly)", url: "https://gis.gastongov.com/", status: "Unavailable: county GIS server does not accept outside connections" },
  { key: "lincoln", county: "Lincoln", state: "NC", name: "Lincoln County NC (Lincolnton)", url: "https://www.lincolncounty.org/", status: "Unavailable: no public sales data service (shapefile or records request only)" },
];

/* ---------------- Orchestration ---------------- */
export async function fetchAllLeads({ days = 30, onProgress = () => {}, previous = null, now = new Date() } = {}) {
  const untilDate = new Date(now);
  const sinceDate = new Date(now.getTime() - days * DAY);
  const ctx = { sinceDate, untilDate, since: ymd(sinceDate), until: ymd(new Date(now.getTime() + DAY)) };
  const results = await Promise.all(SOURCES.map(async (s) => {
    const src = { key: s.key, county: s.county, state: s.state, name: s.name, url: s.url, count: 0, status: "ok" };
    onProgress(`Pulling ${s.county} County…`);
    try {
      const leads = (await s.pull(ctx, src)).filter((l) => l && l.parcelId && l.saleDate && l.address).map(finalize);
      src.count = leads.length;
      return { src, leads };
    } catch (e) {
      // Keep the last good pull for this county so a temporary outage doesn't empty the dashboard.
      const kept = (previous?.leads || []).filter((l) => l.countyKey === s.key && l.saleDate >= ctx.since).map((l) => ({ ...l, ...scoreLead(l) }));
      src.status = `Failed (${e.message})${kept.length ? `; showing ${kept.length} from the previous pull` : ""}`;
      src.count = kept.length;
      return { src, leads: kept };
    }
  }));
  const leads = results.flatMap((r) => r.leads).sort((a, b) => b.score - a.score || (a.saleDate < b.saleDate ? 1 : -1));
  const sources = [...results.map((r) => r.src), ...UNAVAILABLE.map((u) => ({ ...u, count: 0 }))];
  onProgress(`Done: ${leads.length} sales.`);
  return { generatedAt: new Date().toISOString(), windowStart: ctx.since, windowEnd: ymd(untilDate), days, sources, leads };
}
