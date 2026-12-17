#!/usr/bin/env python3
"""Export validated, aggregate Mississippi dashboard data from a recalculated workbook."""

import argparse
from collections import defaultdict
import csv
from datetime import date, datetime
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from participation_growth import ACS_BASE_URL, ACS_SUMMARY, BALLOT_2022, BALLOT_2026, build_growth, house_growth_correlations

AGE_GROUPS = ("18_29", "30_44", "45_64", "65_plus")
AGE_LABELS = ("18–29", "30–44", "45–64", "65+")
MIDTERMS = (2018, 2022, 2026)
FIPS = {f"28{n:03}" for n in range(1, 164, 2)}
ROOT = Path(__file__).resolve().parents[1]
SCHEMA_VERSION = "1.0.0"


class ValidationError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise ValidationError(message)


def close(actual, expected, label):
    require(
        isinstance(actual, (int, float)) and math.isfinite(actual)
        and math.isclose(actual, expected, rel_tol=1e-10, abs_tol=1e-9),
        f"{label}: expected {expected!r}, found {actual!r}",
    )


def rows(book, name, header_row, end_row=None):
    require(name in book.sheetnames, f"Missing worksheet: {name}")
    sheet = book[name]
    headers = [c.value for c in sheet[header_row]]
    named = [h for h in headers if h]
    if name == "Historical participation" and header_row == 16:
        repeated = [i for i, h in enumerate(headers) if h == "Change / CVAP"]
        require(len(repeated) == 2, "Historical participation: expected two change percentage-point columns")
        for i, y in zip(repeated, (2022, 2018)):
            headers[i] += f" {y}"
        named = [h for h in headers if h]
    require(named and len(set(named)) == len(named), f"{name}, row {header_row}: invalid or duplicate headers")
    first = next(i for i, h in enumerate(headers) if h)
    records = []
    for cells in sheet.iter_rows(min_row=header_row + 1, max_row=end_row, max_col=len(headers)):
        if cells[first].value in (None, ""):
            if end_row is None:
                break
            raise ValidationError(f"{name}, row {cells[first].row}: missing record label")
        rec = {}
        for head, cell in zip(headers, cells):
            if head is None:
                continue
            require(cell.data_type != "e", f"{name}!{cell.coordinate}: {cell.value}")
            rec[head] = None if cell.value == "" else cell.value
        records.append(rec)
    require(records, f"{name}, row {header_row}: empty table")
    return records


def indexed(records, label, name):
    result = {}
    for record in records:
        key = record[label]
        require(key is not None and key not in result, f"{name}: missing or duplicate {label}: {key!r}")
        result[key] = record
    return result


def pick(record, mapping):
    return {field: record[header] for field, header in mapping.items()}


def ratio(numerator, denominator):
    return numerator / denominator if numerator is not None and denominator else None


def missing_2026(record):
    """Remove absence-derived statistics for counties without coverage."""
    for key in (
        "observed_2026_count", "neither_earlier_count", "neither_earlier_share_proportion", "2018_only_prior_count",
        "2022_only_prior_count", "both_earlier_count", "recorded_2026_count", "2026_only_count",
        "2018_and_2026_only_count", "2022_and_2026_only_count", "all_three_count",
        "2026_voters_without_2022_record_count", "2026_voters_without_2018_record_count",
        "2022_voters_without_2026_record_count", "2018_voters_without_2026_record_count",
        "retained_from_both_earlier_count", "both_earlier_without_2026_record_count",
        "retention_proportion", "2012_voters_also_recorded_2026_count", "2012_voters_in_2026_only_group_count",
        "youth_ceiling_among_observed_2026_count", "2026_only_effective_date_after_2022_count",
        "added_from_date_voted_2026_count", "none_of_three_count", "2018_only_count", "2022_only_count",
        "both_earlier_only_count",
    ):
        if key in record:
            record[key] = None
    return record


OVERLAP = {
    "roster_count": "Records on roll", "none_of_three_count": "No record in three elections",
    "2018_only_count": "2018 only", "2022_only_count": "2022 only", "both_earlier_only_count": "2018 and 2022 only",
    "2026_only_count": "2026 only", "2018_and_2026_only_count": "2018 and 2026 only",
    "2022_and_2026_only_count": "2022 and 2026 only", "all_three_count": "All three",
    "recorded_2026_count": "2026 voters", "2026_voters_without_2022_record_count": "No 2022 vote, voted 2026",
    "2026_voters_without_2018_record_count": "No 2018 vote, voted 2026",
    "2022_voters_without_2026_record_count": "2022 vote, no 2026 record",
    "2018_voters_without_2026_record_count": "2018 vote, no 2026 record",
    "retained_from_both_earlier_count": "Retained from both prior years",
    "both_earlier_without_2026_record_count": "Both earlier years, no 2026 record",
    "retention_proportion": "Retention share of both earlier years", "2012_voters_on_roster_count": "2012 voters on roll",
    "2012_voters_currently_active_count": "2012 voters currently active",
    "2012_voters_also_recorded_2026_count": "2012 voters who voted 2026",
    "2012_voters_in_2026_only_group_count": "2012 voters in 2026-only group",
    "youth_ceiling_among_observed_2026_count": "Youth ceiling among 2026 voters",
    "2026_only_effective_date_after_2022_count": "2026-only with effective date after 2022",
}
GEOGRAPHY_OVERLAP = {
    "observed_2026_count": "2026 observed", "neither_earlier_count": "No 2018 or 2022 record",
    "neither_earlier_share_proportion": "Share of 2026", "2018_only_prior_count": "2018 only",
    "2022_only_prior_count": "2022 only", "both_earlier_count": "Both earlier elections",
    "observed_2022_count": "2022 observed", "observed_2018_count": "2018 observed",
    "comparable_2026_count": "2026 in 78 counties", "comparable_2022_count": "2022 in 78 counties",
    "comparable_2018_count": "2018 in 78 counties", "change_from_2022_count": "2026 vs. 2022",
    "change_from_2022_proportion": "% change vs. 2022", "change_from_2018_count": "2026 vs. 2018",
    "change_from_2018_proportion": "% change vs. 2018",
    "excluded_roster_count": "Roster in 4 missing counties or unassigned",
    "added_from_date_voted_2026_count": "2026 added from DATE_VOTED",
}
STAT_MODELS = {
    "outcome": "County outcome", "sample_count": "n", "pearson_r": "Pearson r", "pearson_p_value": "Pearson p",
    "spearman_rho": "Spearman ρ", "spearman_p_value": "Spearman p", "ols_slope_pp_per_pp": "Adjusted OLS slope",
    "ols_ci95_low_pp_per_pp": "OLS 95% low", "ols_ci95_high_pp_per_pp": "OLS 95% high",
    "ols_p_value": "OLS p", "ols_r_squared": "OLS R²", "weighted_slope_pp_per_pp": "CVAP-weighted slope",
    "weighted_ci95_low_pp_per_pp": "WLS 95% low", "weighted_ci95_high_pp_per_pp": "WLS 95% high",
    "weighted_p_value": "WLS p", "weighted_r_squared": "WLS R²",
    "acs_sensitivity_p05_pp_per_pp": "ACS sensitivity p05", "acs_sensitivity_p95_pp_per_pp": "ACS sensitivity p95",
    "largest_residual_county": "Largest residual", "slope_without_largest_residual_pp_per_pp": "Slope without that county",
}
STAT_GROUPS = {
    "outcome": "County outcome", "counties_per_group_count": "Counties per group",
    "low_youth_share_proportion": "Low youth share", "high_youth_share_proportion": "High youth share",
    "low_mean_proportion": "Low group mean", "high_mean_proportion": "High group mean",
    "high_minus_low_pp": "High minus low", "welch_ci95_low_pp": "Welch 95% low", "welch_ci95_high_pp": "Welch 95% high",
    "low_cvap_weighted_proportion": "Low CVAP-weighted", "high_cvap_weighted_proportion": "High CVAP-weighted",
}
COVER_LABELS = {
    "No 2026 history": "no_2026_history",
    "Below 80% of Senate votes": "below_screen_threshold",
    "Meets 80% screen": "passes_screen",
}


def demographics(count, moe, ages):
    return {"cvap_count": count, "cvap_moe90_count": moe, "age_groups": ages}


def build_counties(book, overlaps):
    master = indexed(rows(book, "County master", 6), "County FIPS", "County master")
    census = indexed(rows(book, "County CVAP source", 6), "County FIPS", "County CVAP source")
    coverage = indexed(rows(book, "Coverage reconciliation", 6), "FIPS", "Coverage reconciliation")
    roster = indexed(rows(book, "County registration", 6), "Current county", "County registration")
    geography = indexed(rows(book, "County overlap", 6), "County", "County overlap")
    require(set(master) == set(census) == set(coverage) == FIPS, "All county sheets must contain the same 82 valid Mississippi FIPS strings")
    result = {}
    for fips in sorted(master):
        m, c, q = master[fips], census[fips], coverage[fips]
        name = m["County"]
        require(name == c["County"] == q["County"], f"{fips}: divergent county names")
        r, g, o = roster[c["Voter file county"]], geography[c["Voter file county"]], overlaps[name]
        status = COVER_LABELS.get(m["2026 file coverage"])
        require(status and q["Coverage status"] == m["2026 file coverage"], f"{fips}: inconsistent coverage")
        has_history = status != "no_2026_history"
        screened = status == "passes_screen"
        require(m["Coverage screen"] == ("Included" if screened else "Excluded"), f"{fips}: inconsistent screen")
        count = m["Citizen adults"]
        close(count, c["Total CVAP"], f"{fips} CVAP")
        ages = {}
        for key, label in zip(AGE_GROUPS, AGE_LABELS):
            age = m[f"Age {label}"]
            close(age, c[label], f"{fips} age {label}")
            close(m[f"Age {label} MOE"], c[f"{label} MOE"], f"{fips} age {label} MOE")
            close(m[f"Age {label} share"], age / count, f"{fips} age share")
            ages[key] = {"count": age, "moe90_count": c[f"{label} MOE"], "share_proportion": m[f"Age {label} share"],
                         "share_moe90_proportion": m["Youth share MOE"] if key == "18_29" else None}
        close(sum(a["count"] for a in ages.values()), count, f"{fips} age total")
        close(m["CVAP MOE"], c["Total MOE"], f"{fips} CVAP MOE")
        reg = pick(m, {"active_count":"Active registration","inactive_count":"Inactive registration","total_count":"Total registration",
                       "active_of_cvap_proportion":"Active / CVAP","inactive_of_cvap_proportion":"Inactive / CVAP",
                       "total_of_cvap_proportion":"Total / CVAP","total_of_cvap_moe90_proportion":"Total / CVAP MOE"})
        for field, col in (("active", "Active"), ("inactive", "Inactive"), ("total", "Total on roster")):
            close(reg[field+"_count"], r[col], f"{fips} {field} registrations")
            close(reg[field+"_of_cvap_proportion"], ratio(r[col], count), f"{fips} {field} registration ratio")
        close(reg["total_count"], reg["active_count"] + reg["inactive_count"] + r["Other status"], f"{fips} registration total")
        close(o["roster_count"], reg["total_count"], f"{fips} overlap roster")
        grouped = pick(g, GEOGRAPHY_OVERLAP)
        elections = {}
        for year in (2018, 2020, 2022, 2024, 2026):
            key = str(year)
            combined = m[f"{year} voters"] if year in MIDTERMS else None
            if year in MIDTERMS:
                field = f"observed_{year}_count"
                if year == 2026 and not has_history:
                    require(combined is None and grouped[field] == o["recorded_2026_count"] == q["Combined voter file"] == 0,
                            f"{fips}: incomplete county has inconsistent 2026 records")
                else:
                    close(combined, grouped[field], f"{fips} {year} combined history")
                    close(m[f"{year} voters / CVAP"], combined / count, f"{fips} {year} participation ratio")
            elections[key] = {"combined_recorded_count": combined,
                              "history_export_recorded_count": None if year == 2026 and not has_history else r[f"{year} matched"],
                              "combined_of_fixed_cvap_proportion": ratio(combined, count)}
        official = pick(q, {"democratic_count":"Democratic votes","republican_count":"Republican votes",
                            "other_count":"Other named votes","total_count":"Official Senate total"})
        close(official["total_count"], sum(official[k] for k in ("democratic_count","republican_count","other_count")), f"{fips} Senate total")
        close(official["total_count"], m["Official 2026 Senate votes"], f"{fips} Senate reconciliation")
        for party in ("D", "R", "other"):
            close(c[f"2026 Senate {party}"], official[{"D":"democratic_count","R":"republican_count","other":"other_count"}[party]],
                  f"{fips} official {party} reconciliation")
        numerator = elections["2026"]["combined_recorded_count"]
        if has_history:
            close(q["Combined voter file"], numerator, f"{fips} coverage count")
            close(o["recorded_2026_count"], numerator, f"{fips} overlap count")
            close(q["File / official"], numerator / official["total_count"], f"{fips} coverage ratio")
            close(m["2026 file / Senate votes"], q["File / official"], f"{fips} duplicate coverage ratio")
            require(screened == (q["File / official"] >= .8), f"{fips} 80% status")
            close(grouped["added_from_date_voted_2026_count"], numerator-r["2026 matched"], f"{fips} supplemental records")
        official["of_fixed_cvap_proportion"] = m["Senate votes / CVAP"]
        close(official["of_fixed_cvap_proportion"], official["total_count"] / count, f"{fips} Senate CVAP ratio")
        changes = {}
        for year in (2022, 2018):
            change = m[f"2026 vs. {year} (voters)"]
            if has_history:
                base = elections[str(year)]["combined_recorded_count"]
                close(change, numerator - base, f"{fips} change since {year}")
                close(m[f"2026 vs. {year} (%)"], change / base, f"{fips} relative change since {year}")
                close(m[f"2026 vs. {year} (pp)"], 100 * change / count, f"{fips} pp change since {year}")
            changes[str(year)] = {"change_count": change, "change_proportion": m[f"2026 vs. {year} (%)"],
                                  "change_pp": m[f"2026 vs. {year} (pp)"]}
        for k in ("2026_only_count","2018_and_2026_only_count","2022_and_2026_only_count","all_three_count"):
            require(o[k] is not None, f"{fips}: missing workbook cohort tally")
        close(o["recorded_2026_count"], sum(o[k] for k in ("2026_only_count","2018_and_2026_only_count","2022_and_2026_only_count","all_three_count")), f"{fips} 2026 cohort sum")
        parity = pick(m, {"active_registrations_count":"Parity youth active", "inactive_registrations_count":"Parity youth inactive",
                          "total_registrations_count":"Parity youth total registered","registrations_acs_moe90_count":"Parity youth registration ACS MOE",
                          "observed_2018_count":"Parity youth 2018 voters","observed_2022_count":"Parity youth 2022 voters",
                          "observed_2026_count":"Parity youth 2026 voters","observed_2026_acs_moe90_count":"Parity youth 2026 ACS MOE"})
        close(parity["total_registrations_count"], reg["total_count"] * ages["18_29"]["share_proportion"], f"{fips} registration parity")
        if has_history:
            close(parity["observed_2026_count"], numerator * ages["18_29"]["share_proportion"], f"{fips} participation parity")
        result[fips] = {
            "fips": fips, "name": name, "centroid": {"latitude":c["Latitude"],"longitude":c["Longitude"]},
            "census": demographics(count, c["Total MOE"], ages),
            "share_of_state_age_18_29_proportion": m["Share of MS youth"], "registration": reg,
            "historical_participation": elections, "midterm_changes": changes,
            "voter_overlap": o if has_history else missing_2026(o.copy()), "age_parity_benchmark": parity,
            "official_senate_2026": official,
            "coverage": {"status":status,"included_in_comparable_group":has_history,"included_in_screened_group":screened,
                         "file_to_official_senate_proportion":q["File / official"] if has_history else None,
                         "official_minus_combined_file_count":q["Official minus file"] if has_history else None,
                         "supplemental_date_voted_count":grouped["added_from_date_voted_2026_count"] if has_history else None,
                         "combined_cvap_moe90_proportion":m["2026 voters / CVAP MOE"]},
        }
    required = {c["Voter file county"] for c in census.values()}
    require(set(roster) == required | {"Unknown"} and set(geography) == required | {"Unassigned"}
            and set(overlaps) == {m["County"] for m in master.values()} | {"All records, raw export","Same 78 counties",
                                                                        "73 screened counties","Harrison County","No county assigned"},
            "Unexpected or missing roster or overlap geography")
    return result, roster["Unknown"]


def build_benchmarks(book, coverage_sets, counties):
    b = indexed(rows(book, "Benchmarks", 6, 59), "Measure", "Benchmarks")
    result = {}
    for key, label in (("all_counties","All 82 counties"),("comparable","Same 78 counties"),
                       ("screened","73 screened counties"),("harrison","Harrison")):
        read = lambda field: b[field][label]
        members = [counties[f] for f in coverage_sets[key]]
        c = read("Citizen voting-age population")
        close(c, sum(g["census"]["cvap_count"] for g in members), f"{label} CVAP")
        close(read("Counties in population denominator"), len(members), f"{label} county count")
        age = {}
        for age_key, age_label in zip(AGE_GROUPS, AGE_LABELS):
            age[age_key] = {"count":read(f"Age {age_label} estimate"),"moe90_count":read(f"Age {age_label} 90% MOE"),
                            "share_proportion":read(f"Age {age_label} share"),"share_moe90_proportion":read(f"Age {age_label} share 90% MOE")}
            close(age[age_key]["count"], sum(g["census"]["age_groups"][age_key]["count"] for g in members), f"{label} {age_label}")
            close(age[age_key]["share_proportion"], age[age_key]["count"] / c, f"{label} {age_label} proportion")
        registration = {}
        for field, head in (("active","Active"),("inactive","Inactive"),("total","Total")):
            registration[f"{field}_count"] = read(f"{head} registrations")
            registration[f"{field}_of_cvap_proportion"] = read(f"{head} registrations / CVAP")
            close(registration[f"{field}_count"], sum(g["registration"][f"{field}_count"] for g in members), f"{label} {head} registration")
            close(registration[f"{field}_of_cvap_proportion"], registration[f"{field}_count"] / c, f"{label} {head} registration ratio")
        history = {}
        for year in MIDTERMS:
            n = read(f"{year} recorded voter IDs")
            close(n, sum(g["historical_participation"][str(year)]["combined_recorded_count"] or 0 for g in members), f"{label} {year} combined history")
            value = read(f"{year} recorded voter IDs / fixed CVAP")
            close(value, n / c, f"{label} {year} CVAP ratio")
            history[str(year)] = {"recorded_count":n, "of_fixed_cvap_proportion":value}
        official = read("Official 2026 U.S. Senate votes")
        close(official, sum(g["official_senate_2026"]["total_count"] for g in members), f"{label} official Senate")
        changes = {}
        for y in (2022, 2018):
            changes[str(y)] = {"change_count":read(f"2026 vs. {y} voter count change"),"change_proportion":read(f"2026 vs. {y} relative change"),
                               "change_pp":read(f"2026 vs. {y} change / fixed CVAP")}
            diff = history["2026"]["recorded_count"] - history[str(y)]["recorded_count"]
            if key != "all_counties":
                close(changes[str(y)]["change_count"], diff, f"{label} change vs. {y}")
                close(changes[str(y)]["change_proportion"], diff / history[str(y)]["recorded_count"], f"{label} relative change vs. {y}")
                close(changes[str(y)]["change_pp"], 100 * diff / c, f"{label} percentage-point change vs. {y}")
        parity = {}
        for field, head in (("active_registration","Active registration"),("inactive_registration","Inactive registration"),
                            ("total_registration","Total registration"), *((f"voting_{year}",f"{year} voting") for year in MIDTERMS)):
            parity[f"{field}_count"] = read(f"{head} at statewide/group youth parity")
            parity[f"{field}_acs_moe90_count"] = read(f"{head} parity ACS-only MOE")
        parity["voting_2026_county_sum_count"] = read("2026 youth parity, sum of county benchmarks")
        close(parity["voting_2026_count"], history["2026"]["recorded_count"] * age["18_29"]["share_proportion"], f"{label} 2026 youth parity")
        result[key] = {"census":demographics(c,read("CVAP 90% MOE, approximate for groups"),age),
                       "registration":registration,"historical_participation":history,"midterm_changes":changes,
                       "age_parity_benchmark":parity,
                       "official_senate_2026":{"total_count":official,"of_fixed_cvap_proportion":read("Official 2026 U.S. Senate votes / CVAP")},
                       "county_count":len(members)}
    return result


def build_history(book, benchmarks):
    reg = indexed(rows(book, "Registration summary", 12, 17), "Selected November general election", "Registration summary")
    reg_by_year = {datetime.strptime(k, "%m/%d/%Y").year: (datetime.strptime(k, "%m/%d/%Y").date().isoformat(), v) for k, v in reg.items()}
    raw = indexed(rows(book, "Historical participation", 6), "November general election", "Historical participation")
    changes = indexed(rows(book, "Historical participation", 16), "Geography", "Historical participation changes")
    result = []
    for election, r in raw.items():
        year = int(election)
        iso, from_reg = reg_by_year[year]
        close(r["History export, all counties"], from_reg["On current roster"], f"{year} raw history total")
        for key, label in (("all_counties","Combined file, full geography"),("comparable","Same 78 counties"),
                           ("screened","Same 73 screened counties")):
            if year in MIDTERMS:
                close(r[label], benchmarks[key]["historical_participation"][election]["recorded_count"], f"{year} {key} history")
            else:
                require(r[label] is None, f"{year}: a combined presidential series requires an explicit schema update")
        if year in MIDTERMS:
            close(r["Harrison records"], benchmarks["harrison"]["historical_participation"][election]["recorded_count"], f"{year} Harrison history")
        result.append({"year":year,"election_date":iso,"type":r["Election type"].lower(),
                       **pick(r, {"history_export_all_counties_count":"History export, all counties",
                                  "combined_all_counties_count":"Combined file, full geography",
                                  "combined_comparable_count":"Same 78 counties","combined_screened_count":"Same 73 screened counties",
                                  "harrison_recorded_count":"Harrison records","harrison_of_fixed_cvap_proportion":"Harrison / fixed CVAP",
                                  "comparable_of_fixed_cvap_proportion":"Comparable 78 / fixed CVAP"}),
                       "history_export_currently_active_count":from_reg["Currently active"]})
    for label, key in (("78 counties","comparable"),("73 screened counties","screened"),("Harrison County","harrison")):
        for year in (2022,2018):
            reference = benchmarks[key]["midterm_changes"][str(year)]
            for field, col in (("change_count",f"2026 vs. {year} voters"),("change_proportion",f"Relative change vs. {year}"),
                               ("change_pp",f"Change / CVAP {year}")):
                close(changes[label][col], reference[field], f"{label} historical change {year} {field}")
    return sorted(result, key=lambda r:r["year"])


def district_tables(book, benchmarks):
    result = {}
    for group, sheet, label, expected_count in (
        ("us_house","US House overlap","US House",4),
        ("state_senate","State Senate overlap","State Senate",52),
        ("state_house","State House overlap","State House",122),
    ):
        records = indexed(rows(book, sheet, 6), label, sheet)
        require(set(records) == {"Unassigned"} | {f"District {n}" for n in range(1, expected_count+1)},
                f"{sheet}: unexpected district identifiers")
        mapped = []
        for name, record in records.items():
            data = pick(record, GEOGRAPHY_OVERLAP)
            if name == "Unassigned":
                data = missing_2026(data)
                for key in data:
                    if key.startswith("comparable_") or key.startswith("change_"):
                        data[key] = None
            else:
                close(data["observed_2026_count"],
                      sum(data[k] for k in ("neither_earlier_count","2018_only_prior_count","2022_only_prior_count","both_earlier_count")),
                      f"{sheet} {name} cohorts")
            mapped.append({"district_id":None if name == "Unassigned" else int(name.split()[1]),"label":name,**data})
        for y in MIDTERMS:
            close(sum(rec[f"comparable_{y}_count"] or 0 for rec in mapped),
                  benchmarks["comparable"]["historical_participation"][str(y)]["recorded_count"],
                  f"{sheet} {y} comparable electorate")
        result[group] = mapped
    return result


def harrison_results(book):
    results = rows(book, "Harrison all races", 6)
    unique = set()
    contests = {}
    for r in results:
        k = (r["Election"], r["Contest"], r["Candidate or choice"])
        require(all(k) and k not in unique, f"Harrison all races: missing or repeated option in {k[:2]}")
        unique.add(k)
        e = str(r["Election"])
        item = contests.setdefault((e, r["Contest"]), {
            "election_year":int(e.split()[0]),"election_stage":"runoff" if "runoff" in e else "general",
            "contest":r["Contest"],"choices":[],
        })
        # The website exposes only anonymous ballot options and published party/ballot categories.
        item["choices"].append({"option_number":len(item["choices"])+1,"party_or_ballot_type":r["Party or ballot type"],
                                "vote_count":r["Votes"],"vote_share_proportion":r["Vote share"],"source_page":str(r["Source page"])})
    for item in contests.values():
        n = sum(c["vote_count"] for c in item["choices"])
        require(n > 0, f"Empty official contest: {item['contest']}")
        item["total_named_votes_count"] = n
        for entry in item["choices"]:
            close(entry["vote_share_proportion"], entry["vote_count"] / n, f"{item['contest']} share")
    swing = indexed(rows(book, "Harrison party swings", 6), "Election and office", "Harrison party swings")
    sources = [{"label":cells[0].value,"url":cells[1].value}
               for cells in book["Harrison party swings"].iter_rows(min_row=32, min_col=2, max_col=3)
               if isinstance(cells[1].value,str) and cells[1].value.startswith("https://")]
    report = []
    for label, r in swing.items():
        item = pick(r, {"democratic_count":"Democratic votes","republican_count":"Republican votes","other_count":"Other votes",
                        "total_count":"Named votes","democratic_share_proportion":"Democratic share","republican_share_proportion":"Republican share",
                        "republican_lead_pp":"Republican lead (pp)"})
        close(item["total_count"], item["democratic_count"]+item["republican_count"]+item["other_count"], f"{label} official total")
        for party in ("democratic","republican"):
            close(item[f"{party}_share_proportion"], item[f"{party}_count"]/item["total_count"], f"{label} {party} share")
        close(item["republican_lead_pp"], 100*(item["republican_share_proportion"]-item["democratic_share_proportion"]), f"{label} lead")
        election = label[:4]
        contest_label = label[5:]
        if contest_label.startswith("runoff "):
            election += " runoff"
            contest_label = "U.S. Senate special runoff"
        contest = contests[(election, contest_label)]
        close(item["total_count"], contest["total_named_votes_count"], f"{label} candidate totals")
        for party, abbreviation in (("democratic", "D"), ("republican", "R")):
            count = sum(c["vote_count"] for c in contest["choices"] if c["party_or_ballot_type"] == abbreviation)
            close(item[f"{party}_count"], count, f"{label} candidate {party} totals")
        report.append({"label":label,**item})
    comparisons = rows(book, "Harrison party swings", 16)
    indexed(comparisons, "Comparison", "Harrison election swings")
    swings = [{"label":r["Comparison"], **pick(r, {"change_republican_votes_count":"Change in R votes",
            "change_democratic_votes_count":"Change in D votes","change_republican_share_pp":"R share change",
            "change_democratic_share_pp":"D share change","change_republican_lead_pp":"Change in R lead"})} for r in comparisons]
    cohorts = []
    for header, label in ((6,"Comparison"),(13,"Current roster group")):
        records = rows(book, "Harrison voter cohorts", header)
        indexed(records, label, f"Harrison voter cohorts row {header}")
        rows_out = []
        for r in records:
            entry = ({"label":r[label],"recorded_2026_only_count":r["2026 only"],"earlier_only_count":r["Earlier only"],
                     "net_count":r["Net voters"],"net_of_roster_pp":r["Net / same roster"]} if header == 6 else
                     {"label":r[label],"recorded_2026_only_count":r["2026 only"],"earlier_only_count":r["Both earlier only"],
                      "roster_count":r["Total roster"],"net_of_roster_pp":r["Net / group roster"]})
            rows_out.append(entry)
        cohorts.append(rows_out)
    return {"county_fips":"28047","contests":list(contests.values()),"party_results":report,
            "partisan_swings":swings,"timing_cohorts":cohorts[0],"registration_timing_check":cohorts[1],
            "election_sources":sources}


def build_statistics(book, counties):
    models = [pick(r, STAT_MODELS) for r in rows(book, "Statistical findings", 6)]
    groups = [pick(r, STAT_GROUPS) for r in rows(book, "Statistical findings", 23)]
    indexed(models, "outcome", "Statistical findings models")
    indexed(groups, "outcome", "Statistical findings youth groups")
    names = {x["name"]:fips for fips, x in counties.items()}
    residual = [pick(r, {"outcome":"County outcome","county":"County","observed_proportion":"Observed ratio",
                        "model_proportion":"Model ratio","residual_pp":"Residual","studentized_residual":"Studentized residual"})
                for r in rows(book, "Statistical findings", 35)]
    indexed([{"key":(x["outcome"],x["county"])} for x in residual], "key", "Statistical residuals")
    for row in residual:
        row["county_fips"] = names[row.pop("county")]
    sheet = book["Statistical findings"]
    header = next(r[0].row for r in sheet.iter_rows(min_col=3,max_col=3)
                  if r[0].value == "Lower youth concentration counties")
    grouped = indexed(rows(book, "Statistical findings", header), "County outcome", "Youth group membership")
    for row in groups:
        membership = grouped[row["outcome"]]
        for label, field in (("Lower youth concentration counties","lower_county_fips"),("Higher youth concentration counties","higher_county_fips")):
            row[field] = [names[n.strip()] for n in membership[label].split(",")]
    return {"models":models,"youth_concentration_comparisons":groups,"residual_outliers":residual,
            "methodology_notes":[sheet[f"B{i}"].value for i in range(15,21) if sheet[f"B{i}"].value]}


HOUSE_DISTRICTS = {"1", "2", "3", "4"}
HOUSE_COUNTS = ("democratic_count", "republican_count", "other_count")
HOUSE_YEARS = ("2022", "2026")
HOUSE_CERTIFIED = {
    "2022": [(45238, 122151, 0), (108285, 71884, 0), (54803, 132481, 0), (42876, 127813, 3569)],
    "2026": [(99147, 141401, 3390), (169048, 73941, 6004), (106650, 147295, 3225), (79367, 133614, 6726)],
}
HOUSE_2022_SOURCE = "https://github.com/openelections/openelections-data-ms/blob/master/2022/20221108__ms__general__precinct.csv"
HOUSE_2022_CERTIFIED = "https://www.sos.ms.gov/elections/electionresults_aspx/elections_results_2022_certified.aspx"
HOUSE_2026_SOURCE = "https://www.sos.ms.gov/Content/documents/Elections/results/Statewide%20Recapitulation%20Report2026.pdf"


def house_comparison(path, harrison):
    fields = ("year", "county_fips", "district", *HOUSE_COUNTS)
    records = {}
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        require(reader.fieldnames == list(fields), "Unexpected House returns CSV columns")
        for row in reader:
            label = f"House returns CSV line {reader.line_num}"
            year, fips, district = (row[key] for key in fields[:3])
            key = (year, fips, district)
            require(None not in row and year in HOUSE_YEARS and fips in FIPS and district in HOUSE_DISTRICTS,
                    f"{label}: invalid year, FIPS, district or row length")
            require(key not in records, f"{label}: duplicate county, district and year")
            require(all(re.fullmatch(r"[0-9]+", row[k] or "") for k in HOUSE_COUNTS),
                    f"{label}: expected nonnegative integer vote totals")
            records[key] = tuple(int(row[k]) for k in HOUSE_COUNTS)
            require(sum(records[key]) > 0, f"{label}: no named votes")

    by_county = defaultdict(list)
    by_district = defaultdict(list)
    statewide = defaultdict(list)
    for (year, fips, district), votes in records.items():
        by_county[fips, year].append((district, votes))
        by_district[district, year].append((district, votes))
        statewide[year].append((district, votes))

    def summarize(rows):
        totals = tuple(map(sum, zip(*(votes for _, votes in rows))))
        democratic, republican, other = totals
        total = sum(totals)
        return {
            **dict(zip(HOUSE_COUNTS, totals)),
            "total_count": total,
            "democratic_share_proportion": democratic / total,
            "republican_share_proportion": republican / total,
            "republican_lead_pp": 100 * (republican - democratic) / total,
            "district_ids": sorted({district for district, _ in rows}),
        }

    def compare(get_rows, geography):
        totals = {}
        for year in HOUSE_YEARS:
            entries = get_rows(year)
            require(entries, f"House returns missing for {geography}, {year}")
            totals[year] = summarize(entries)
        return {**totals, "change_toward_democrats_pp":
                totals["2022"]["republican_lead_pp"] - totals["2026"]["republican_lead_pp"]}

    counties = {fips: compare(lambda year: by_county[fips, year], fips) for fips in sorted(FIPS)}
    districts = {d: compare(lambda year: by_district[d, year], f"District {d}") for d in sorted(HOUSE_DISTRICTS)}
    for year in HOUSE_YEARS:
        for d, counts in zip(sorted(HOUSE_DISTRICTS), HOUSE_CERTIFIED[year]):
            # The precinct transcription is one Republican vote above the 2022 District 1 certification.
            expected = tuple(v + int(year == "2022" and d == "1" and k == "republican_count")
                             for k, v in zip(HOUSE_COUNTS, counts))
            require(tuple(districts[d][year][k] for k in HOUSE_COUNTS) == expected,
                    f"House returns fail certified totals reconciliation for {year} District {d}")
        harrison_result = next(row for row in harrison["party_results"]
                               if row["label"] == f"{year} U.S. House District 4")
        for k in HOUSE_COUNTS:
            close(counties["28047"][year][k], harrison_result[k], f"{year} Harrison House {k}")
    county_districts = {}
    for district in sorted(HOUSE_DISTRICTS):
        paired = set(fips for year, fips, d in records if year == "2022" and d == district)
        require(paired == {fips for year, fips, d in records if year == "2026" and d == district},
                f"House county coverage changed between elections in District {district}")
        county_districts[district] = {
            fips: compare(lambda year: [(district, records[year, fips, district])], f"{fips}, District {district}")
            for fips in sorted(paired)
        }
    return {"counties": counties, "districts": districts, "county_districts": county_districts,
            "statewide": compare(statewide.get, "Mississippi")}


def build_dataset(path, updated, reporting_override, house_path, controls_path):
    digest = sha256(path.read_bytes()).hexdigest()
    with path.open("rb") as stream:
        book = load_workbook(stream, data_only=True, read_only=False, keep_links=False)
    raw_overlap = indexed(rows(book, "Voter overlap", 6), "Current geography", "Voter overlap")
    overlaps = {label:pick(row, OVERLAP) for label, row in raw_overlap.items()}
    counties, unassigned = build_counties(book, overlaps)
    sets = {"all_counties":list(counties), "comparable":[g for g,c in counties.items() if c["coverage"]["included_in_comparable_group"]],
            "screened":[g for g,c in counties.items() if c["coverage"]["included_in_screened_group"]], "harrison":["28047"]}
    benchmarks = build_benchmarks(book, sets, counties)
    elections = build_history(book, benchmarks)
    senate_total = sum(c["official_senate_2026"]["total_count"] for c in counties.values())
    close(senate_total, benchmarks["all_counties"]["official_senate_2026"]["total_count"], "Official Senate statewide total")
    roster_header = book["Registration summary"]["B5"].value
    require(isinstance(roster_header, str) and roster_header.strip().lower().endswith((" roll", " roster")),
            "Registration summary B5: expected a dated roster heading")
    registration = indexed(rows(book, "Registration summary", 5, 9), roster_header, "Registration summary")
    statewide_registration = {"total_count":registration["Total on roster"]["Voter IDs"], "active_count":registration["Active"]["Voter IDs"],
                             "inactive_count":registration["Inactive"]["Voter IDs"], "other_count":registration["Other status"]["Voter IDs"],
                             "unassigned_count":unassigned["Total on roster"]}
    for field in ("total","active","inactive"):
        lookup = {"total":"Total on roster","active":"Active","inactive":"Inactive"}[field]
        close(statewide_registration[f"{field}_count"],
              benchmarks["all_counties"]["registration"][f"{field}_count"] + unassigned[lookup], f"Statewide {field} reconciliation")
    for scope, label in (("all_counties","All records, raw export"),("comparable","Same 78 counties"),
                         ("screened","73 screened counties"),("harrison","Harrison County")):
        r = overlaps[label]
        close(r["recorded_2026_count"], benchmarks[scope]["historical_participation"]["2026"]["recorded_count"], f"{scope} 2026 overlap")
        close(r["recorded_2026_count"], sum(r[k] for k in ("2026_only_count","2018_and_2026_only_count","2022_and_2026_only_count","all_three_count")), f"{scope} overlap sum")
        benchmarks[scope]["voter_overlap"] = r
    harrison = harrison_results(book)
    house = house_comparison(house_path, harrison)
    house_digest = sha256(house_path.read_bytes()).hexdigest()
    controls_digest = sha256(controls_path.read_bytes()).hexdigest()
    growth = build_growth(counties, house, controls_path)
    house["growth_swing_correlations"] = house_growth_correlations(counties, house)
    version_digest = sha256((digest + house_digest + controls_digest).encode("ascii")).hexdigest()
    notes = indexed(rows(book, "Sources and methods", 6), "Topic", "Sources and methods")
    sources = [{"label":key,"url":row["Definition, source or limitation"]} for key,row in notes.items()
               if row["Definition, source or limitation"].startswith("https://")]
    sources.append({"label":"U.S. Census Bureau 2024 cartographic county boundaries, 1:500,000",
                    "url":"https://www.census.gov/geographies/mapping-files/2024/geo/carto-boundary-file.html"})
    sources.extend([
        {"label": "2022 U.S. House precinct returns, OpenElections transcription", "url": HOUSE_2022_SOURCE},
        {"label": "Mississippi certified 2022 U.S. House district totals", "url": HOUSE_2022_CERTIFIED},
        {"label": "Mississippi official 2026 statewide recapitulation, U.S. House", "url": HOUSE_2026_SOURCE},
    ])
    sources.extend([
        {"label": "2020–2024 ACS summary file documentation", "url": ACS_SUMMARY},
        {"label": "2020–2024 ACS B17001 poverty status", "url": ACS_BASE_URL + "acsdt5y2024-b17001.dat"},
        {"label": "2020–2024 ACS B15003 educational attainment", "url": ACS_BASE_URL + "acsdt5y2024-b15003.dat"},
        {"label": "Mississippi 2022 congressional and judicial sample ballot", "url": BALLOT_2022},
        {"label": "Mississippi 2026 federal and judicial sample ballot", "url": BALLOT_2026},
    ])
    allowed_topics = ("ACS demographic source","County match","Published versus county-sum ACS","ACS uncertainty","Observed voter-file sources",
                      "Presidential context","Official statewide cross-check","Coverage: 82 and 78 counties","Coverage: stricter 73-county check",
                      "Independent 2026 comparisons","Registration / CVAP","Participation / CVAP","Geography","Midterm changes","Parity scenario",
                      "MOE on ratios and parity","Individual age and historical age floor","Age bounds","Newly observed and new registration dates",
                      "Retained and dropped-off voters","Statistical analysis","Interpretation of partisan swing")
    methods = [{"topic":topic,"text":notes[topic]["Definition, source or limitation"]} for topic in allowed_topics]
    methods.append({"topic": "County and district U.S. House swing",
                    "text": "County totals combine all U.S. House districts in the county. Each party’s share uses votes for all named candidates. Positive swing is toward Democrats and equals the 2022 Republican margin minus the 2026 margin. The 82-county results are independent of voter-file coverage and cannot identify individual vote choice or age. The 2022 precinct transcription matches certified party totals except for one additional Republican vote in District 1. The 2026 returns reconcile to the official recapitulation."})
    roster_method = indexed(rows(book, "Registration methods", 5, 8), "Source or measure", "Registration methods")
    source_name = roster_method["Registration source"]["Definition or count"]
    stamp = re.search(r"_(\d{8})_\d{4}", source_name)
    require(reporting_override or stamp, "Provide --voter-file-date because registration source has no parseable MMDDYYYY date")
    reporting_date = reporting_override or datetime.strptime(stamp.group(1), "%m%d%Y").date()
    require(updated >= reporting_date, "Last updated date precedes the voter-file reporting date")
    return {
        "metadata":{"schema_version":SCHEMA_VERSION,"dataset_version":f"{reporting_date}-{version_digest[:12]}",
                    "last_updated_date":updated.isoformat(),"voter_file_reporting_date":reporting_date.isoformat(),
                    "census_period":{"start_year":2020,"end_year":2024,"table":"B29001","denominator":"citizen_voting_age_population"},
                    "election_years":[r["year"] for r in elections],
                    "geographic_coverage":{k:{"county_count":len(v),"county_fips":v} for k,v in sets.items()},
                    "source_information":{"voter_file_publisher":"Mississippi Secretary of State","census_publisher":"U.S. Census Bureau",
                                          "workbook_sha256":digest,"house_returns_sha256":house_digest,"acs_controls_sha256":controls_digest,"boundary_vintage":2024}},
        "statewide":{"registration_including_unassigned":statewide_registration},
        "benchmarks":benchmarks,"counties":counties,"historical_participation":elections,
        "legislative_districts":district_tables(book, benchmarks),"harrison_election_results":harrison,
        "house_midterm_comparison":house,
        "participation_growth":growth,
        "statistical_findings":build_statistics(book, counties),
        "coverage":{"screen_threshold_proportion":.8,
                    "missing_2026_fips":[k for k,c in counties.items() if c["coverage"]["status"]=="no_2026_history"],
                    "below_screen_fips":[k for k,c in counties.items() if c["coverage"]["status"]=="below_screen_threshold"],
                    "official_senate_total_count":senate_total},
        "sources_and_methodology":{"sources":sources,"methodology":methods},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path, help="Recalculated XLSX workbook with cached analytical worksheet values")
    parser.add_argument("--output", type=Path, default=ROOT/"data/dashboard.json")
    parser.add_argument("--house-returns", type=Path, default=ROOT/"data/house-returns.csv",
                        help="Aggregate 2022 and 2026 county-by-district House returns CSV")
    parser.add_argument("--acs-controls", type=Path, default=ROOT/"data/acs-county-controls.csv",
                        help="County ACS 2020–2024 poverty and educational attainment counts")
    parser.add_argument("--updated", type=date.fromisoformat, default=date.today(),
                        help="Date this validated dataset was prepared (YYYY-MM-DD)")
    parser.add_argument("--voter-file-date", type=date.fromisoformat,
                        help="Reporting date override for a workbook whose registration filename has no usable date")
    args = parser.parse_args()
    pending = None
    try:
        dataset = build_dataset(args.workbook, args.updated, args.voter_file_date, args.house_returns, args.acs_controls)
        payload = json.dumps(dataset, ensure_ascii=False, allow_nan=False, separators=(",",":")) + "\n"
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile("w", encoding="utf-8", dir=args.output.parent, delete=False) as stream:
            pending = Path(stream.name)
            stream.write(payload)
        os.replace(pending, args.output)
    except (OSError, KeyError, TypeError, ValueError, ZeroDivisionError, BadZipFile, InvalidFileException) as exc:
        if pending:
            pending.unlink(missing_ok=True)
        parser.exit(1, f"Export failed: {exc}. Existing dataset was left intact.\n")
    coverage = dataset["metadata"]["geographic_coverage"]
    print(f"Validated {coverage['all_counties']['county_count']} counties, "
          f"{coverage['comparable']['county_count']} comparable, {coverage['screened']['county_count']} screened. "
          f"Exported {args.output}.")


if __name__ == "__main__":
    main()
