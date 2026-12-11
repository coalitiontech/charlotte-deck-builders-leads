# Charlotte Deck Builders: Lead Desk

A password-protected dashboard of recent home sales across the Charlotte metro, scored as cold-outreach leads for deck projects. New homeowners are the target: a recorded deed is public record, so the dashboard shows who just bought, where, for how much, and where to mail them.

**Live site:** https://coalitiontech.github.io/charlotte-deck-builders-leads/ (password required)

## Data sources (last 30 days of recorded sales)

| County | Towns covered | Source | Notes |
|---|---|---|---|
| Mecklenburg NC | Charlotte, Cornelius, Davidson, Huntersville, Matthews, Mint Hill, Pineville | Mecklenburg County Assessor, `TaxParcel_camadata` ArcGIS service | Daily; includes beds, baths, heated sq ft, year built |
| York SC | Clover, Lake Wylie, Tega Cay, Fort Mill, Rock Hill | York County GIS parcels (ArcGIS Online) | Daily |
| Iredell NC | Mooresville, Statesville, Troutman | Iredell County `TaxSQL_Parcels` | Recording lags a few weeks |
| Cabarrus NC | Concord, Harrisburg, Kannapolis | Cabarrus County open-data tax parcels, joined to county address points | Sale **month** only, no day |
| Union NC | Indian Trail, Monroe, Marvin, Stallings, Waxhaw, Weddington, Wesley Chapel | Union County monthly parcel snapshot | Lags until the county publishes the next snapshot |
| Gaston NC | Belmont, Cramerton, Mount Holly | none | County GIS server does not accept outside connections |
| Lincoln NC | Lincolnton | none | No public data service |

Only improved residential parcels sold for $25,000 or more are kept, which removes most family, trust and refinance transfers.

**Phone and email** are not part of public property records. Each lead has the owner's name and tax mailing address; phone and email can be added per lead in the dashboard (stored in that browser only) or appended with a skip-trace vendor using the *Export mailing list* CSV. Scrub numbers against the National Do Not Call Registry before calling.

## Lead score (0–100)

Recency of the sale, buyer type (individual > trust > company), owner-occupancy (tax mailing address equals the property), price band, home type (detached > townhome > condo), lot size, home age (new builds rarely ship with a deck; 20+ year homes need replacements), and whether the town is a listed service area. **A** is 80 or more, **B** 65–79, **C** below 65. Each lead shows its full breakdown.

## How it updates

- **Automatically:** `.github/workflows/refresh.yml` runs every morning at 6:15 AM Eastern on a US GitHub runner (several county servers block non-US traffic), then commits the new encrypted data file.
- **Manually, full refresh:** Actions → *Refresh leads* → *Run workflow*.
- **Manually, from the dashboard:** *Refresh now* queries the county servers directly from the browser. Counties that refuse the connection keep their last saved data.

## Password protection

`docs/data.enc.json` is encrypted with AES-256-GCM using a key derived from the password (PBKDF2-SHA256, 250,000 rounds). The repository and site are public, but the lead data can't be read without the password. To change it, update the `DASHBOARD_PASSWORD` repository secret and run *Refresh leads*.

## Local build

```bash
DASHBOARD_PASSWORD=... node scripts/build.mjs
```

Requires Node 20+. Writes `docs/data.enc.json`, plus a plaintext `data/leads.json`, which is git-ignored.
