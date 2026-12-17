# Mississippi Youth Voting

A static research dashboard for Rock the Vote. It combines county-level Census estimates, aggregate voter-file participation, and official election returns. County and district assignments follow the roster snapshot. The age measures describe the citizen voting-age population (CVAP), and age-parity benchmarks are hypothetical.

The dashboard opens with a statewide snapshot. Select a county on the map, in the county menu or in the comparison table. Harrison’s individual race results and voter cohorts are available within its county profile. The Mississippi Delta section compares participation from 2022 to 2026.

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

Keep the authoritative workbook outside the repository. Recalculate and save it in Excel so that formulas in its analytical worksheets have cached values. Python 3.10+, `openpyxl`, `numpy` and `scipy` are required for the export only.

```sh
python3 -m pip install 'openpyxl>=3.1,<4' 'numpy>=1.24' 'scipy>=1.11'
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
| `data/acs-county-controls.csv` | County ACS poverty and educational attainment counts for extended models |
| `data/house-returns.csv` | Aggregate named-candidate House vote totals used by the exporter |
| `data/counties.geojson` | Separate Mississippi county geometry |
| `scripts/export_data.py`, `scripts/participation_growth.py` | Validated workbook-to-JSON export and reproducible paired-county models |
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
| `participation_growth` | Paired rates, county diagnostics, model estimates, fixed group comparisons, controls and methods. Optional in older API responses |
| `statistical_findings` | Workbook model estimates, correlations, group comparisons, residual outliers, and statistical notes |
| `coverage` | Comparison flags, FIPS lists for absent history and below-screen records, screen threshold, and official Senate reconciliation total |
| `sources_and_methodology` | Public source links and notes on interpretation |

Field suffixes carry their units. `_count` is a number of records, people, or votes as named by the field. `_proportion` is a decimal ratio, so `0.35` displays as 35%. Registration-to-CVAP ratios may exceed 1. `_pp` is a percentage-point difference, so `-4.5` displays as −4.5 pp. The model slopes ending in `_pp_per_pp` are outcome percentage points per point of youth concentration. `_moe90_` is a 90% margin of error. Numeric precision is retained in JSON and formatted on display. `null` means unavailable or not applicable. A numeric zero is a valid observed value.

House comparison records are grouped under `counties` (keyed by FIPS), `districts` (keyed by district ID), and `statewide`. Each includes two year records containing party counts, named-candidate total, Democratic and Republican shares of named votes, Republican lead in percentage points, and district IDs. Counties that span districts sum all of their county votes across House contests. The margin is Republican share minus Democratic share, in percentage points. `change_toward_democrats_pp` is the 2022 margin minus the 2026 margin. A positive value indicates a shift toward Democrats. These are election returns for all 82 counties, independent of voter-file history.

The initial export has 82 counties overall, 78 with 2026 voter-file history for the comparable midterm sample, and 73 after applying the 80% official Senate coverage screen. All counties remain visible and selectable. Unavailable 2026 history appears as `null`, while official returns remain available. Midterm ratios use a fixed ACS 2020–2024 CVAP denominator. Historical voter-file participation is observed among people who remain on the reporting-date roster.

## The Mississippi Delta

The default series compares 2022 and 2026 votes for named U.S. House candidates in all 82 counties. Each county uses its fixed ACS 2020–2024 B29001 CVAP as a denominator. The 2026 ballot also featured a Senate race. House candidate slates, race closeness and local or judicial offices varied, and the House counts omit ballots with no valid named-candidate vote in that contest. The methods panel shows district margins as a descriptive comparison of closeness. The two voter-file sensitivity series compare observed voter IDs on the December 2026 roster in 78 matched or 73 screened counties. They remain distinct from the House series.

The export refits all growth models from the workbook's county population and roster data, the validated House CSV and separately maintained `data/acs-county-controls.csv`. Use `--acs-controls PATH` to supply an updated, schema-compatible control file. The checked-in controls are from the [2020–2024 ACS table-based summary files](https://www.census.gov/programs-surveys/acs/data/summary-file.2024.html). Select GEO_ID codes beginning `0500000US28`. B17001 cells 001 and 002 supply the poverty universe and count below poverty. B15003 cell 001 is the population age 25+ and cells 022 through 025 sum to bachelor's degree or higher. Preserve the window when comparing estimates across these inputs. The workbook's four new analysis tabs record the resulting model and diagnostic release, alongside formula-linked county calculations. Existing statistical analysis stays in its original worksheets and dashboard section.

`participation_growth.series` keys are `house`, `roster` and `screened`. Within each series, `counties` is keyed by five-digit FIPS and includes vote or ID counts, two rates, count and percentage-point change, relative change, fixed group label, and per-outcome diagnostics. Absence of a county in a restricted series means its paired measure is unavailable in that series. It remains in the county selector. Outcome keys are `2022`, `2026` and `change`. Each has Pearson r, p and a Fisher interval, along with six models crossing three covariate sets with equal county vs. CVAP weights. The adjusted controls are log CVAP and Census latitude and longitude. The extended model adds ACS poverty and degree shares. `ci95_low` and `ci95_high` use the units of their enclosing statistic. The paired slope-change test regresses within-county change on the same covariates and weights used for the level models. Residuals and Holm-adjusted outlier p-values use the equal-county geographic model. Inference is exploratory and conditions on ACS inputs; the model does not account for residual spatial dependence.

The highest and lowest 20 youth-share counties are assigned once across all 82 counties. Restricted series omit only counties lacking a valid pair in the selected sample. `groups` provides the means, weights, relative change, and Welch comparisons of high-minus-low gaps, including the difference in changes. County-level results cannot establish age-specific voting behavior.

## House voting growth and partisan swing

The statewide comparison uses one dot per county. The district selector uses the matching county-by-district slice in both years and on both axes. The horizontal measure is the change in named House votes divided by the fixed 2020–2024 citizen-adult population of the whole county. For a split county, this measures the district portion’s contribution per county citizen adult. The age share and youth-group label always describe the whole county. The vertical measure subtracts the 2026 Republican-minus-Democratic margin from the 2022 margin, using all named-candidate votes. Positive values indicate movement toward Democrats. Votes and margins are aggregate.

`house_midterm_comparison.county_districts` is keyed by district ID, then county FIPS. Its records use the existing House comparison schema. `growth_swing_correlations` carries equal-weight Pearson r, two-sided unadjusted p, and the Fisher 95% interval for the statewide and four district views. The export derives all five results from the validated House CSV and workbook CVAP. Older datasets without the new fields can still load.

## Connect an API later

1. Have the API serve the validated aggregate JSON object described above as `application/json`. Preserve field names, units, availability flags, identifiers, and schema version. Serve it over HTTPS and allow the published site origin through CORS if the domains differ.
2. In `assets/data.js`, set `CONFIG.source` to `"api"` and `CONFIG.apiUrl` to the public endpoint. Keep `staticUrl` pointed at the most recent validated JSON export.
3. Verify the API response and a failure case locally. The centralized loader validates responses and uses the static release after an invalid response, timeout, or other request failure. All chart and table functions receive the same data shape in either mode.

Client requests omit credentials. Keep secrets and any restricted data on the server.

## Boundary data and publication scope

`counties.geojson` uses the [2024 U.S. Census Bureau 1:500,000 cartographic county boundaries](https://www.census.gov/geographies/mapping-files/2024/geo/carto-boundary-file.html). The export filters the official national shapefile to state FIPS 28, retains only the county name and GEOID, and rounds WGS84 coordinates to five decimal places. Each of the 82 GEOIDs joins to one county record. Boundaries can be updated separately from the electoral data.

Only county, district, and statewide aggregate data and official contest totals are shipped. Ballot choices are labeled by ordinal and published party or ballot category. The source workbook and individual records stay outside the public repository.

Plotly.js 3.3.1 is bundled locally under the [MIT license](assets/LICENSE-plotly.txt). Its coarse context geometry is bundled from the Plotly CDN. Mississippi county geometry comes from the Census source above.
