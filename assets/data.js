// The API must return the same aggregate schema as the validated static export.
export const CONFIG = Object.freeze({
  source: "static",
  staticUrl: "./data/dashboard.json",
  boundariesUrl: "./data/counties.geojson",
  apiUrl: "",
  timeoutMs: 7000,
});

const expectedFips = Array.from({length: 82}, (_, i) => "28" + String(i * 2 + 1).padStart(3, "0"));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function dateString(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return !Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

function numeric(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function validateDataset(data) {
  const m = data?.metadata;
  check(m?.schema_version === "1.0.0", "Unsupported dashboard schema.");
  check(dateString(m.last_updated_date) && dateString(m.voter_file_reporting_date)
    && m.last_updated_date >= m.voter_file_reporting_date, "Dataset reporting dates are invalid.");
  check(typeof m.dataset_version === "string" && m.dataset_version && Number.isInteger(m.census_period?.start_year)
    && Number.isInteger(m.census_period.end_year) && m.census_period.start_year <= m.census_period.end_year,
    "Dataset metadata is incomplete.");
  const fips = Object.keys(data.counties ?? {}).sort();
  check(fips.join() === expectedFips.join() && m.geographic_coverage?.all_counties?.county_fips?.slice().sort().join() === fips.join(),
    "The dataset must contain all 82 Mississippi counties.");
  const groupSets = {};
  for (const group of ["all_counties", "comparable", "screened", "harrison"]) {
    const selection = m.geographic_coverage[group];
    const b = data.benchmarks?.[group];
    check(Array.isArray(selection?.county_fips) && selection.county_count === selection.county_fips.length
      && selection.county_count === b?.county_count
      && selection.county_fips.every(k => fips.includes(k))
      && new Set(selection.county_fips).size === selection.county_count
      && b.registration && b.voter_overlap && b.historical_participation && b.midterm_changes
      && b.census?.age_groups && numeric(b.census.cvap_count)
      && Object.values(b.census.age_groups).length === 4, "Coverage group is invalid: " + group);
    groupSets[group] = new Set(selection.county_fips);
  }
  check(groupSets.harrison.size === 1 && groupSets.harrison.has("28047"), "Harrison coverage group is invalid.");
  check(Array.isArray(data.coverage?.missing_2026_fips) && Array.isArray(data.coverage?.below_screen_fips)
    && numeric(data.coverage.screen_threshold_proportion), "Coverage flags are missing.");
  for (const k of fips) {
    const c = data.counties[k];
    const coverage = c?.coverage;
    const ageGroups = c?.census?.age_groups;
    check(c?.fips === k && typeof c.name === "string" && c.name.length > 0
      && count(c.census?.cvap_count) && c.census.cvap_count > 0
      && count(c.registration?.active_count) && count(c.registration?.total_count)
      && numeric(c.registration.active_of_cvap_proportion)
      && numeric(c.registration.total_of_cvap_proportion)
      && ageGroups && Object.keys(ageGroups).sort().join() === "18_29,30_44,45_64,65_plus"
      && Object.values(ageGroups).every(a => count(a.count) && numeric(a.share_proportion)
        && a.share_proportion >= 0 && a.share_proportion <= 1)
      && c.voter_overlap && c.midterm_changes?.["2022"] && c.midterm_changes?.["2018"]
      && c.age_parity_benchmark && count(c.official_senate_2026?.total_count)
      && numeric(c.official_senate_2026.of_fixed_cvap_proportion), "Invalid county record: " + k);
    const v = c.historical_participation?.["2026"];
    const missing = coverage?.status === "no_2026_history";
    check(v && ["no_2026_history","below_screen_threshold","passes_screen"].includes(coverage?.status)
      && groupSets.comparable.has(k) === !missing && coverage.included_in_comparable_group === !missing
      && groupSets.screened.has(k) === (coverage.status === "passes_screen")
      && coverage.included_in_screened_group === groupSets.screened.has(k)
      && missing === data.coverage.missing_2026_fips.includes(k)
      && (coverage.status === "below_screen_threshold") === data.coverage.below_screen_fips.includes(k)
      && (missing ? v.combined_recorded_count === null && v.combined_of_fixed_cvap_proportion === null
                  : count(v.combined_recorded_count) && numeric(v.combined_of_fixed_cvap_proportion)),
      "Invalid 2026 coverage or missing-value encoding: " + k);
  }
  check(count(data.statewide?.registration_including_unassigned?.total_count)
    && Array.isArray(data.historical_participation) && data.historical_participation.length > 0
    && data.historical_participation.every(x => Number.isInteger(x.year) && dateString(x.election_date)
      && ["midterm", "presidential"].includes(x.type))
    && Array.isArray(m.election_years) && m.election_years.join() === data.historical_participation.map(x => x.year).join()
    && new Set(m.election_years).size === m.election_years.length
    && ["us_house","state_senate","state_house"].every(k => Array.isArray(data.legislative_districts?.[k])
      && data.legislative_districts[k].some(x => Number.isInteger(x.district_id)))
    && ["contests","partisan_swings","party_results","timing_cohorts","registration_timing_check"].every(k => Array.isArray(data.harrison_election_results?.[k]))
    && data.harrison_election_results.contests.length > 0
    && data.harrison_election_results.contests.every(c => typeof c.contest === "string"
      && Number.isInteger(c.election_year) && c.choices?.length && c.choices.every(x => count(x.vote_count) && numeric(x.vote_share_proportion)))
    && Array.isArray(data.statistical_findings?.models) && data.statistical_findings.models.length > 0
    && Array.isArray(data.statistical_findings.youth_concentration_comparisons)
    && Array.isArray(data.statistical_findings.residual_outliers)
    && Array.isArray(data.statistical_findings.methodology_notes)
    && Array.isArray(data.sources_and_methodology?.sources) && Array.isArray(data.sources_and_methodology?.methodology),
    "Required analytical sections are missing or invalid.");
  const house = data.house_midterm_comparison;
  if (house !== undefined) {
    const districts = ["1", "2", "3", "4"];
    check(Object.keys(house?.counties ?? {}).sort().join() === fips.join()
      && Object.keys(house.districts ?? {}).sort().join() === districts.join(),
      "House comparison must cover all 82 counties and four districts.");
    const fields = ["democratic_count", "republican_count", "other_count"];
    const near = (a, b) => numeric(a) && Math.abs(a - b) < 1e-8;
    const slices = house.county_districts, correlations = house.growth_swing_correlations;
    const years = ["2022", "2026"];
    const sliceRows = [];
    if (slices !== undefined || correlations !== undefined) {
      check(Object.keys(slices ?? {}).sort().join() === districts.join()
        && Object.keys(correlations ?? {}).sort().join() === [...districts,"statewide"].join(),
        "House swing comparison coverage is invalid.");
      for (const id of districts) {
        const rows = slices[id];
        const expected = fips.filter(f => years.every(y => house.counties[f]?.[y]?.district_ids.includes(id)));
        check(Object.keys(rows ?? {}).sort().join() === expected.join()
          && Object.values(rows).every(row => years.every(y => row?.[y]?.district_ids?.join() === id)),
          "House swing county-district keys are invalid.");
        sliceRows.push(...Object.values(rows));
      }
      for (const [id,fit] of Object.entries(correlations)) {
        check(fit && fit.county_count === (id==="statewide" ? fips.length : Object.keys(slices[id]).length)
          && [fit.pearson_r,fit.ci95_low,fit.ci95_high].every(x => numeric(x)&&Math.abs(x)<=1)
          && fit.ci95_low <= fit.pearson_r && fit.pearson_r <= fit.ci95_high
          && numeric(fit.p_value) && fit.p_value>=0 && fit.p_value<=1, "Invalid House swing correlation.");
      }
    }
    for (const entry of [house.statewide, ...Object.values(house.counties), ...Object.values(house.districts), ...sliceRows]) {
      for (const year of ["2022", "2026"]) {
        const row = entry?.[year];
        check(row && fields.every(k => count(row[k])) && row.total_count > 0
          && row.total_count === fields.reduce((total, field) => total + row[field], 0)
          && near(row.democratic_share_proportion, row.democratic_count / row.total_count)
          && near(row.republican_share_proportion, row.republican_count / row.total_count)
          && near(row.republican_lead_pp, 100 * (row.republican_count - row.democratic_count) / row.total_count)
          && Array.isArray(row.district_ids) && row.district_ids.length > 0
          && new Set(row.district_ids).size === row.district_ids.length
          && row.district_ids.every(id => districts.includes(id)), "Invalid House comparison record.");
      }
      check(near(entry.change_toward_democrats_pp, entry["2022"].republican_lead_pp - entry["2026"].republican_lead_pp),
        "House comparison swing does not reconcile.");
    }
    for (const year of years) {
      for (const field of fields) {
        if (slices) {
          for (const id of districts) {
            const sum=Object.values(slices[id]).reduce((total,row)=>total+row[year][field],0);
            check(sum===house.districts[id][year][field], "County slices do not match district totals.");
          }
          for (const f of fips) {
            const sum=districts.reduce((total,id)=>total+(slices[id][f]?.[year][field] ?? 0),0);
            check(sum===house.counties[f][year][field], "District slices do not match county totals.");
          }
        }
        for (const regions of [house.counties, house.districts]) {
          check(house.statewide[year][field] === Object.values(regions).reduce((total, region) => total + region[year][field], 0),
            "House comparison totals do not reconcile.");
        }
      }
    }
  }
  if (data.participation_growth !== undefined) {
    const growth = data.participation_growth;
    const keys = ["house", "roster", "screened"];
    const years = ["2022", "2026", "change"];
    const models = ["unadjusted","adjusted","weighted_unadjusted","weighted_adjusted","socioeconomic","weighted_socioeconomic"];
    const sameNumbers = (a,b) => numeric(a) && Math.abs(a-b) < 1e-8;
    const probability = x => numeric(x) && x >= 0 && x <= 1;
    const interval = (row,x,lo,hi) => numeric(row?.[x]) && numeric(row[lo]) && numeric(row[hi]) && row[lo]<=row[x] && row[hi]>=row[x];
    check(house && Object.keys(growth?.series ?? {}).sort().join() === keys.join()
      && Object.keys(growth.controls ?? {}).sort().join() === fips.join()
      && typeof growth.methods?.Outcome === "string"
      && years.every(y => typeof growth.outcome_labels?.[y] === "string")
      && models.every(m => typeof growth.model_labels?.[m] === "string"), "Participation growth metadata is invalid.");
    const baselineGroups = {};
    for (const key of keys) {
      const series = growth.series[key];
      const groupSet = groupSets[{house:"all_counties",roster:"comparable",screened:"screened"}[key]];
      check(series?.county_count === groupSet.size && Object.keys(series.counties ?? {}).length === groupSet.size
        && typeof series.label === "string" && typeof series.unit === "string", "Invalid participation growth coverage.");
      for (const f of groupSet) {
        const row = series.counties[f], cvap = data.counties[f].census.cvap_count;
        check(row && count(row.count_2022) && row.count_2022 > 0 && count(row.count_2026)
          && sameNumbers(row.rate_2022_proportion, row.count_2022 / cvap)
          && sameNumbers(row.rate_2026_proportion, row.count_2026 / cvap)
          && row.change_count === row.count_2026 - row.count_2022
          && sameNumbers(row.change_pp, 100 * row.change_count / cvap)
          && sameNumbers(row.relative_change_proportion, row.change_count / row.count_2022)
          && ["lower","middle","higher"].includes(row.group)
          && (key==="house" || row.group === baselineGroups[f]), "Invalid participation growth county: " + f);
        if (key==="house") baselineGroups[f]=row.group;
        for (const year of years) {
          const diag = row.diagnostics?.[year];
          const observed = year==="change" ? row.change_pp : 100 * row["rate_" + year + "_proportion"];
          check(numeric(diag?.fitted_pp) && sameNumbers(diag.residual_pp, observed-diag.fitted_pp)
            && numeric(diag.studentized_residual) && probability(diag.holm_p_value)
            && diag.outlier === (diag.holm_p_value < .05), "Invalid participation residual: " + f);
          if (year==="change") continue;
          const sourceCount = key==="house" ? house.counties[f][year].total_count
            : data.counties[f].historical_participation[year].combined_recorded_count;
          check(row["count_" + year] === sourceCount, "Participation count does not match its source: " + f);
        }
      }
      for (const year of years) {
        const outcome = series.outcomes?.[year], gap = series.groups?.gap?.[year];
        check(interval(outcome,"pearson_r","pearson_ci95_low","pearson_ci95_high") && probability(outcome.pearson_p_value)
          && interval(gap,"difference_pp","ci95_low","ci95_high") && probability(gap.p_value)
          && models.every(model => {
            const row = outcome.models?.[model];
            return interval(row,"slope_pp_per_pp","ci95_low","ci95_high") && probability(row.p_value)
              && numeric(row.r_squared) && numeric(row.intercept_pp);
          }), "Invalid participation statistics: " + year);
      }
      for(const side of ["lower","higher"]) {
        const group = series.groups[side];
        const countyIds = Object.keys(series.counties).filter(f => series.counties[f].group===side);
        check(group && group.count===countyIds.length && group.count>0 && group.county_fips?.slice().sort().join()===countyIds.sort().join()
          && numeric(group.mean_2022_proportion) && numeric(group.mean_2026_proportion)
          && sameNumbers(group.change_pp, 100 * (group.mean_2026_proportion-group.mean_2022_proportion))
          && sameNumbers(group.relative_change_proportion, (group.mean_2026_proportion-group.mean_2022_proportion)/group.mean_2022_proportion),
          "Invalid participation comparison group: " + side);
      }
    }
  }
  return data;
}

export function validateBoundaries(geojson) {
  check(geojson?.type === "FeatureCollection" && Array.isArray(geojson.features)
    && geojson.features.every(f => ["Polygon","MultiPolygon"].includes(f.geometry?.type)
      && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length),
    "Invalid boundaries GeoJSON.");
  check(geojson.features.map(f => f.properties?.GEOID).sort().join() === expectedFips.join(),
    "Boundary FIPS do not match the 82 counties.");
  return geojson;
}

async function retrieve(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {signal: controller.signal, credentials: "omit",
      headers: {Accept: "application/json, application/geo+json"}});
    if (!response.ok) throw new Error("HTTP " + response.status);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function loadDataset(config = CONFIG) {
  if (config.source === "api") {
    try {
      const endpoint = new URL(config.apiUrl);
      check(endpoint.protocol === "https:" && !endpoint.username && !endpoint.password, "A public HTTPS API URL is required.");
      const data = validateDataset(await retrieve(endpoint.href, config.timeoutMs));
      return {data, source: "api"};
    } catch {
      const data = validateDataset(await retrieve(config.staticUrl, config.timeoutMs));
      return {data, source: "static_fallback"};
    }
  }
  check(config.source === "static", "Unknown dashboard data source.");
  return {data: validateDataset(await retrieve(config.staticUrl, config.timeoutMs)), source: "static"};
}

export async function loadBoundaries(config = CONFIG) {
  return validateBoundaries(await retrieve(config.boundariesUrl, config.timeoutMs));
}
