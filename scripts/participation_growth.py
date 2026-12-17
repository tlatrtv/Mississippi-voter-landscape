"""Paired county-level 2022 to 2026 electoral participation analysis."""

import csv
from math import sqrt

import numpy as np
from scipy import stats


ACS_SUMMARY = "https://www.census.gov/programs-surveys/acs/data/summary-file.2024.html"
ACS_BASE_URL = "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/"
BALLOT_2022 = "https://www.sos.ms.gov/Content/documents/Elections/2022%20General%20Election%20Sample%20Ballot.pdf"
BALLOT_2026 = "https://www.sos.ms.gov/content/documents/elections/2026/Sample%20Ballot%209-9-26.pdf"
OUTCOMES = {"2022": "2022 participation", "2026": "2026 participation", "change": "2022–2026 change / slope-change test"}
MODEL_LABELS = {
    "unadjusted": "Unadjusted · equal county weight",
    "adjusted": "Geographic controls · equal county weight",
    "weighted_unadjusted": "Unadjusted · CVAP weighted",
    "weighted_adjusted": "Geographic controls · CVAP weighted",
    "socioeconomic": "Geographic and socioeconomic controls · equal county weight",
    "weighted_socioeconomic": "Geographic and socioeconomic controls · CVAP weighted",
}
GROWTH_METHODS = {
    "Outcome": "The 82-county series divides votes for named U.S. House candidates by fixed county ACS 2020–2024 citizen voting-age population (CVAP). The 2022 county totals are from a precinct transcription, with one additional Republican vote in District 1 versus the certified total. The 2026 totals come from the state recapitulation.",
    "Ballot comparability": "The House is the common federal office in both November midterms. The 2026 ballot also included a U.S. Senate race. Candidates, House contest margins and local or judicial contests varied by year. House votes omit ballots that skipped the race or had no valid named-candidate vote. Changes can reflect ballot composition, competition, and roll-off as well as participation.",
    "Fixed population": "Both years use ACS 2020–2024 pooled estimates for total CVAP and the share of citizen adults ages 18–29. The fixed base isolates differences in recorded vote counts per common denominator. Population change, migration and aging can affect comparisons with year-specific turnout; model intervals condition on the ACS estimates.",
    "Voter-file sensitivity": "The December 2026 roster provides the 78-county matched voter-file series and its 73-county coverage-screened subset. Four counties lack 2026 history. Historical records are subject to roster attrition, mobility and uneven reporting. This measure is separate from House race votes.",
    "Paired slope test": "The same counties, predictors and weights are used in both years within each series. Regressing each county’s 2026 minus 2022 rate on those predictors tests the year-by-youth slope difference directly and keeps the pairing. Pearson correlations are descriptive comparisons; the paired regression provides the change test.",
    "Models": "OLS and CVAP-weighted least squares use HC3 standard errors and t intervals. Geographic controls retain log CVAP and Census latitude/longitude. The extended model adds ACS B17001 poverty share and B15003 bachelor's degree or higher share among adults 25+. Poverty uses people for whom poverty status is determined. Education and poverty are county-level controls.",
    "Inference": "Two-sided tests are exploratory and do not model spatial dependence or ACS sampling error. Pearson uses equal county weight and a Fisher-z interval. R² uses the corresponding model weights. Residuals are observed minus fitted participation in points. Outlier tests use external studentization for the equal-weight geographic model and Holm adjustment across counties within each series and outcome.",
    "County groups": "The 20 lowest and 20 highest youth-share counties are assigned once using all 82 counties and fixed for both elections and all series. Counties without paired outcomes are omitted only from the affected pair. Group means give each county equal weight; weighted means are also available. Welch intervals and p-values compare the groups’ county-level changes. Relative change uses the 2022 group mean.",
    "Age limitation": "The data identify county-level associations. The supplied workbook and aggregate returns have no age-linked individual voter history for these elections, so actual youth turnout and youth share of voters cannot be measured here.",
}


def read_controls(path, fips):
    names = ("county_fips", "poverty_universe_count", "below_poverty_count",
             "adults_25_plus_count", "bachelors_or_higher_count")
    result = {}
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        if tuple(reader.fieldnames or ()) != names:
            raise ValueError("Unexpected ACS controls columns")
        for row in reader:
            key = row["county_fips"]
            if key not in fips or key in result or None in row:
                raise ValueError(f"Invalid or duplicate ACS controls county at line {reader.line_num}")
            counts = {field: int(row[field]) for field in names[1:]}
            poor_base, poor, edu_base, degree = counts.values()
            if not (poor_base > 0 and edu_base > 0 and 0 <= poor <= poor_base and 0 <= degree <= edu_base):
                raise ValueError(f"Invalid ACS counts for {key}")
            result[key] = {**counts, "poverty_proportion": poor / poor_base, "bachelors_plus_proportion": degree / edu_base}
    if set(result) != set(fips):
        raise ValueError("ACS controls must contain each Mississippi county exactly once")
    return result


def fit(x, y, weights):
    root = np.sqrt(weights / np.mean(weights))
    design, response = x * root[:, None], y * root
    if np.linalg.matrix_rank(design) != x.shape[1]:
        raise ValueError("Participation model has a singular design")
    df = len(y) - x.shape[1]
    inverse = np.linalg.pinv(design)
    coefficients = inverse @ response
    fitted = x @ coefficients
    residual = y - fitted
    scaled_residual = response - design @ coefficients
    leverage = np.einsum("ij,ji->i", design, inverse)
    if np.any(leverage >= 1):
        raise ValueError("Participation model has a county with unit leverage")
    hc3_b = inverse[1] * scaled_residual / (1 - leverage)
    se = float(np.linalg.norm(hc3_b))
    rss = np.sum(scaled_residual ** 2)
    sst = np.sum(weights / np.mean(weights) * (y - np.average(y, weights=weights)) ** 2)
    slope = float(coefficients[1])
    bound = stats.t.ppf(.975, df) * se
    summary = {"slope_pp_per_pp": slope, "standard_error": se, "ci95_low": slope - bound,
               "ci95_high": slope + bound, "p_value": float(2 * stats.t.sf(abs(slope / se), df)),
               "r_squared": float(1 - rss / sst), "degrees_freedom": df, "intercept_pp": float(coefficients[0])}
    return summary, fitted, residual, leverage, rss


def holm(values):
    adjusted = np.empty_like(values)
    running = 0
    for i, j in enumerate(np.argsort(values, kind="stable")):
        running = max(running, min(1, (len(values) - i) * values[j]))
        adjusted[j] = running
    return adjusted


def difference(high, low):
    v_high, v_low = np.var(high, ddof=1) / len(high), np.var(low, ddof=1) / len(low)
    se = sqrt(v_high + v_low)
    df = (v_high + v_low) ** 2 / (v_high ** 2 / (len(high) - 1) + v_low ** 2 / (len(low) - 1))
    change = float(np.mean(high) - np.mean(low))
    bound = stats.t.ppf(.975, df) * se
    return {"difference_pp": change, "ci95_low": change - bound, "ci95_high": change + bound,
            "p_value": float(2 * stats.t.sf(abs(change / se), df))}


def series(keys, year_counts, counties, controls, group_by_fips):
    records = {}
    for key in keys:
        county = counties[key]
        cvap = county["census"]["cvap_count"]
        before, after = year_counts(key)
        if before is None or after is None or before <= 0 or after < 0:
            raise ValueError(f"Invalid paired participation counts for {key}")
        records[key] = {
            "count_2022": before, "count_2026": after,
            "rate_2022_proportion": before / cvap, "rate_2026_proportion": after / cvap,
            "change_pp": 100 * (after - before) / cvap, "change_count": after - before,
            "relative_change_proportion": (after - before) / before, "group": group_by_fips.get(key, "middle"),
            "diagnostics": {},
        }
    cvap = np.array([counties[k]["census"]["cvap_count"] for k in keys])
    youth = 100 * np.array([counties[k]["census"]["age_groups"]["18_29"]["share_proportion"] for k in keys])
    geo = np.column_stack([np.log(cvap), *([counties[k]["centroid"][a] for k in keys] for a in ("latitude", "longitude"))])
    social = 100 * np.array([[controls[k][f] for f in ("poverty_proportion", "bachelors_plus_proportion")] for k in keys])
    basic = np.column_stack([np.ones(len(keys)), youth])
    geographic = np.column_stack([basic, geo - geo.mean(axis=0)])
    extended = np.column_stack([geographic, social - social.mean(axis=0)])
    equal = np.ones(len(keys))
    designs = {
        "unadjusted": (basic, equal), "adjusted": (geographic, equal),
        "weighted_unadjusted": (basic, cvap), "weighted_adjusted": (geographic, cvap),
        "socioeconomic": (extended, equal), "weighted_socioeconomic": (extended, cvap),
    }
    before = 100 * np.array([r["rate_2022_proportion"] for r in records.values()])
    after = 100 * np.array([r["rate_2026_proportion"] for r in records.values()])
    change = np.array([r["change_pp"] for r in records.values()])
    model_results = {}
    for outcome, y in (("2022", before), ("2026", after), ("change", change)):
        pearson = stats.pearsonr(youth, y)
        interval = pearson.confidence_interval()
        models = {}
        for model, (x, w) in designs.items():
            summary, fitted, residual, leverage, rss = fit(x, y, w)
            models[model] = summary
            if model != "adjusted":
                continue
            df = summary["degrees_freedom"]
            residual_variance = (rss - residual ** 2 / (1 - leverage)) / (df - 1)
            student = residual / np.sqrt(residual_variance * (1 - leverage))
            p_outlier = 2 * stats.t.sf(abs(student), df - 1)
            adjusted_p = holm(p_outlier)
            for i, record in enumerate(records.values()):
                record["diagnostics"][outcome] = {
                    "fitted_pp": float(fitted[i]), "residual_pp": float(residual[i]),
                    "studentized_residual": float(student[i]), "p_value": float(p_outlier[i]),
                    "holm_p_value": float(adjusted_p[i]), "outlier": bool(adjusted_p[i] < .05),
                }
        model_results[outcome] = {"pearson_r": float(pearson.statistic), "pearson_p_value": float(pearson.pvalue),
                                  "pearson_ci95_low": float(interval.low), "pearson_ci95_high": float(interval.high),
                                  "models": models}

    for model in MODEL_LABELS:
        estimated = model_results["change"]["models"][model]["slope_pp_per_pp"]
        levels = [model_results[yr]["models"][model]["slope_pp_per_pp"] for yr in ("2022", "2026")]
        if not np.isclose(estimated, levels[1] - levels[0], atol=1e-10, rtol=0):
            raise ValueError("Paired change slope does not reconcile with the two level slopes")

    masks = {name: np.array([group_by_fips.get(k) == name for k in keys]) for name in ("lower", "higher")}
    groups = {}
    for name, mask in masks.items():
        a, b = float(np.mean(before[mask])), float(np.mean(after[mask]))
        groups[name] = {"county_fips": [k for k, matched in zip(keys, mask) if matched],
                        "count": int(mask.sum()), "mean_2022_proportion": a / 100, "mean_2026_proportion": b / 100,
                        "change_pp": b - a, "relative_change_proportion": (b - a) / a,
                        "cvap_weighted_2022_proportion": float(np.average(before[mask], weights=cvap[mask]) / 100),
                        "cvap_weighted_2026_proportion": float(np.average(after[mask], weights=cvap[mask]) / 100)}
    hi, lo = masks["higher"], masks["lower"]
    groups["gap"] = {"2022": difference(before[hi], before[lo]), "2026": difference(after[hi], after[lo]),
                     "change": difference(change[hi], change[lo])}
    return {"county_count": len(keys), "counties": records, "outcomes": model_results, "groups": groups,
            "total_2022_count": sum(r["count_2022"] for r in records.values()),
            "total_2026_count": sum(r["count_2026"] for r in records.values())}


def build_growth(counties, house, path):
    controls = read_controls(path, counties)
    ranked = sorted(counties, key=lambda k: (counties[k]["census"]["age_groups"]["18_29"]["share_proportion"], k))
    groups = {**dict.fromkeys(ranked[:20], "lower"), **dict.fromkeys(ranked[-20:], "higher")}
    official = series(sorted(counties), lambda k: tuple(house["counties"][k][year]["total_count"]
                      for year in ("2022", "2026")), counties, controls, groups)
    output = {"house": {**official, "label": "U.S. House votes · all counties",
                        "unit": "Votes for named U.S. House candidates per fixed ACS 2020–2024 CVAP"}}
    for identifier, flag, note in (
        ("roster", "included_in_comparable_group", "December 2026 roster · comparable counties"),
        ("screened", "included_in_screened_group", "December 2026 roster · coverage-screened counties"),
    ):
        keys = sorted(k for k in counties if counties[k]["coverage"][flag])
        get_counts = lambda k: tuple(counties[k]["historical_participation"][year]["combined_recorded_count"]
                                     for year in ("2022", "2026"))
        result = series(keys, get_counts, counties, controls, groups)
        output[identifier] = {**result, "label": note, "unit": "Recorded voter IDs per fixed ACS 2020–2024 CVAP"}
    return {"series": output, "controls": controls, "outcome_labels": OUTCOMES,
            "model_labels": MODEL_LABELS, "methods": GROWTH_METHODS}



def house_growth_correlations(counties, house):
    """Compare the change in named House votes per county CVAP with margin swing."""
    views = {"statewide": house["counties"], **house["county_districts"]}
    result = {}
    for key, view in views.items():
        vote_growth = [100 * (r["2026"]["total_count"] - r["2022"]["total_count"])
                       / counties[fips]["census"]["cvap_count"] for fips, r in view.items()]
        swings = [r["change_toward_democrats_pp"] for r in view.values()]
        fit = stats.pearsonr(vote_growth, swings)
        ci = fit.confidence_interval()
        result[key] = {"county_count": len(view), "pearson_r": float(fit.statistic),
                       "p_value": float(fit.pvalue), "ci95_low": float(ci.low), "ci95_high": float(ci.high)}
    return result
