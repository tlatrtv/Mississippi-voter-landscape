# Mississippi Youth Voting

A static research dashboard for Rock the Vote. It combines county-level Census estimates, aggregate voter-file participation, and official election returns. County and district assignments follow the roster snapshot. The age measures describe the citizen voting-age population (CVAP), and age-parity benchmarks are hypothetical.

## Run locally

From the directory containing `index.html`:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/). The dashboard loads its JSON and scripts over HTTP. All initial assets are served from the repository and the page works without a backend, package installation, or build step.

## Deploy to GitHub Pages

1. Extract the ZIP and put its contents at the root of the GitHub repository on the publishing branch, usually `main`.
2. In the repository, open **Settings → Pages**. Under **Build and deployment**, select **Deploy from a branch**.
3. Select the publishing branch and **/(root)**, then save. Open the published URL shown by GitHub after deployment. The site uses relative paths, including under a repository subpath.

[GitHub Pages publishing source documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Refresh the data

Keep the authoritative workbook outside the repository. Recalculate and save it in Excel so that formulas in its analytical worksheets have cached values. Python 3.10+ and `openpyxl` are required for the export only.

```sh
python3 -m pip install 'openpyxl>=3.1,<4'
python3 scripts/export_data.py /path/to/revised-workbook.xlsx
```

The default output is `data/dashboard.json`. Use `--output /tmp/dashboard.json` for a dry run with a separate file. The exporter normally reads the voter-file date from the dated registration source named in `Registration methods`. Supply `--voter-file-date YYYY-MM-DD` if that filename lacks a date or has a known error. Use `--updated YYYY-MM-DD` to record a specific validation date. Commit the regenerated JSON after reviewing the output and checking the site locally.

The exporter also loads the separately maintained `data/house-returns.csv`. Routine voter-file updates reuse this file. It contains one aggregate record per election year, county FIPS, and U.S. House district, with three named-candidate vote counts. Use `--house-returns PATH` to validate an alternate copy. The exporter checks coverage, reconciles each cycle against the documented district totals, and verifies the Harrison counts against the workbook. A new election series or corrected official totals require updating the year and reconciliation definitions.

2022 House county results come from the [OpenElections precinct transcription](https://github.com/openelections/openelections-data-ms/blob/master/2022/20221108__ms__general__precinct.csv), aggregated to county and district and checked against the [Mississippi Secretary of State’s certified district results](https://www.sos.ms.gov/elections/electionresults_aspx/elections_results_2022_certified.aspx). The transcription has one additional Republican vote in District 1. The county rollup retains that vote as transcribed. 2026 results reconcile to the [Mississippi Secretary of State’s official recapitulation](https://www.sos.ms.gov/Content/documents/Elections/results/Statewide%20Recapitulation%20Report2026.pdf).

The exporter reads the analytical tables by their workbook labels and checks FIPS, duplicate keys, aggregation, participation overlap, registration, Census figures, party-share arithmetic, and coverage. A validation error exits with a nonzero code and preserves the existing JSON. Missing formula caches typically appear as missing records or failed reconciliations. Maintain the analytical sheet layout, table headers, age categories, and election-series definitions for routine monthly refreshes. A redesigned workbook or a new election series may require an explicit exporter and schema update. The exporter uses the workbook’s existing regression and cohort results rather than refitting models.

| Repository path | Purpose |
| --- | --- |
| `index.html`, `assets/styles.css`, `assets/dashboard.js` | Presentation, map and chart rendering, and dashboard controls |
| `assets/data.js` | Data-source configuration, API and static loaders, and schema validation |
| `data/dashboard.json` | Validated public aggregate dataset |
| `data/house-returns.csv` | Aggregate named-candidate House vote totals used by the exporter |
| `data/counties.geojson` | Separate Mississippi county geometry |
| `scripts/export_data.py` | Reusable workbook-to-JSON export |
| `assets/plotly.min.js`, `assets/world_110m.json` | Locally served Plotly and its geographic context |

## JSON schema 1.0.0

The root is one JSON object. Browsers and any future API use the same contract.

| Key | Contents |
| --- | --- |
| `metadata` | Schema and dataset version, last updated and voter-file reporting dates, Census period, edition and source information, election years, and county FIPS membership by geography group |
| `statewide` | Statewide registration including records without a county assignment |
| `benchmarks` | Census, registration, participation, overlap, and parity for all counties, the comparable group, screened counties, and Harrison |
| `counties` | Object keyed by five-digit county FIPS string. Each record includes Census estimates and margins, registration, dated history and changes, overlap, parity, official Senate totals, and coverage |
| `historical_participation` | One aggregate record per election year. Combined midterm counts, history-export counts, and series coverage remain distinct |
| `legislative_districts` | Arrays for the U.S. House, Mississippi Senate, and Mississippi House |
| `house_midterm_comparison` | 2022 and 2026 House results and margin change for each county, each congressional district and statewide. Optional for older API responses |
| `harrison_election_results` | Official contests, anonymized ballot options with published party or ballot type, vote shares, partisan swings, and voter cohorts |
| `statistical_findings` | Workbook model estimates, correlations, group comparisons, residual outliers, and statistical notes |
| `coverage` | Comparison flags, FIPS lists for absent history and below-screen records, screen threshold, and official Senate reconciliation total |
| `sources_and_methodology` | Public source links and notes on interpretation |

Field suffixes carry their units. `_count` is a number of records, people, or votes as named by the field. `_proportion` is a decimal ratio, so `0.35` displays as 35%. Registration-to-CVAP ratios may exceed 1. `_pp` is a percentage-point difference, so `-4.5` displays as −4.5 pp. The model slopes ending in `_pp_per_pp` are outcome percentage points per point of youth concentration. `_moe90_` is a 90% margin of error. Numeric precision is retained in JSON and formatted on display. `null` means unavailable or not applicable. A numeric zero is a valid observed value.

House comparison records are grouped under `counties` (keyed by FIPS), `districts` (keyed by district ID), and `statewide`. Each includes two year records containing party counts, named-candidate total, Democratic and Republican shares of named votes, Republican lead in percentage points, and district IDs. Counties that span districts sum all of their county votes across House contests. The margin is Republican share minus Democratic share, in percentage points. `change_toward_democrats_pp` is the 2022 margin minus the 2026 margin. A positive value indicates a shift toward Democrats. These are election returns for all 82 counties, independent of voter-file history.

The initial export has 82 counties overall, 78 with 2026 voter-file history for the comparable midterm sample, and 73 after applying the 80% official Senate coverage screen. All counties remain visible and selectable. Unavailable 2026 history appears as `null`, while official returns remain available. Midterm ratios use a fixed ACS 2020–2024 CVAP denominator. Historical voter-file participation is observed among people who remain on the reporting-date roster.

## Connect an API later

1. Have the API serve the validated aggregate JSON object described above as `application/json`. Preserve field names, units, availability flags, identifiers, and schema version. Serve it over HTTPS and allow the published site origin through CORS if the domains differ.
2. In `assets/data.js`, set `CONFIG.source` to `"api"` and `CONFIG.apiUrl` to the public endpoint. Keep `staticUrl` pointed at the most recent validated JSON export.
3. Verify the API response and a failure case locally. The centralized loader validates responses and uses the static release after an invalid response, timeout, or other request failure. All chart and table functions receive the same data shape in either mode.

Client requests omit credentials. Keep secrets and any restricted data on the server.

## Boundary data and publication scope

`counties.geojson` uses the [2024 U.S. Census Bureau 1:500,000 cartographic county boundaries](https://www.census.gov/geographies/mapping-files/2024/geo/carto-boundary-file.html). The export filters the official national shapefile to state FIPS 28, retains only the county name and GEOID, and rounds WGS84 coordinates to five decimal places. Each of the 82 GEOIDs joins to one county record. Boundaries can be updated separately from the electoral data.

Only county, district, and statewide aggregate data and official contest totals are shipped. Ballot choices are labeled by ordinal and published party or ballot category. The source workbook and individual records stay outside the public repository.

Plotly.js 3.3.1 is bundled locally under the [MIT license](assets/LICENSE-plotly.txt). Its coarse context geometry is bundled from the Plotly CDN. Mississippi county geometry comes from the Census source above.
