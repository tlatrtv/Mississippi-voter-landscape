import {loadDataset, loadBoundaries} from "./data.js";

const $ = id => document.getElementById(id);
const NA = "Unavailable";
const theme = {panel: "#101b2c", grid:"#293b55", text:"#e8f0fc", muted:"#aebed3", blue:"#76b7ff", pink:"#ec99c8",
  slate:"#607990", cyan:"#5ec9d3", red:"#f195a9", gray:"#546477"};
const ageLabels = {"18_29":"18–29","30_44":"30–44","45_64":"45–64","65_plus":"65+"};
const oneDecimal = new Intl.NumberFormat("en-US", {minimumFractionDigits:1,maximumFractionDigits:1});
const wholePercent = new Intl.NumberFormat("en-US", {style:"percent",maximumFractionDigits:0});
const fmtN = new Intl.NumberFormat("en-US", {maximumFractionDigits:0});
const fmtP = new Intl.NumberFormat("en-US", {style:"percent",maximumFractionDigits:2,minimumFractionDigits:1});
const fmtPP = new Intl.NumberFormat("en-US", {maximumFractionDigits:2,minimumFractionDigits:2,signDisplay:"exceptZero"});
const fmtMagnitude = new Intl.NumberFormat("en-US", {minimumFractionDigits:2,maximumFractionDigits:2});
const fmtDecimal = new Intl.NumberFormat("en-US", {maximumFractionDigits:3,minimumFractionDigits:3});
const fmtSignedCount = new Intl.NumberFormat("en-US", {maximumFractionDigits:0,signDisplay:"exceptZero"});
const fmtDay = new Intl.DateTimeFormat("en-US", {dateStyle:"medium",timeZone:"UTC"});
const isNumber = value => typeof value === "number" && Number.isFinite(value);
const n = value => isNumber(value) ? fmtN.format(value) : NA;
const p = value => isNumber(value) ? fmtP.format(value) : NA;
const pp = value => isNumber(value) ? fmtPP.format(value) + " pp" : NA;
const margin = lead => lead===0 ? "Even" : (lead>0 ? "R+" : "D+") + fmtMagnitude.format(Math.abs(lead));
const swingLabel = shift => shift===0 ? "No change" :
  `${fmtMagnitude.format(Math.abs(shift))} pp toward ${shift>0 ? "Democrats" : "Republicans"}`;
const signed = value => isNumber(value) ? fmtSignedCount.format(value) : NA;
const decimal = value => isNumber(value) ? fmtDecimal.format(value) : NA;
const pval = value => !isNumber(value) ? NA : value < .001 ? value.toExponential(2) : decimal(value);
const label = value => value ?? NA;
const topography = new URL("./", import.meta.url).href;
const safePlotly = s => String(s).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const rowLimit = 9;

const metrics = {
  youth: {label:"Age 18–29 share of citizen adults", value:c=>c.census.age_groups["18_29"].share_proportion, format:p,
          unit:"ACS citizen adults age 18–29 divided by all citizen adults, using the workbook’s five-year period.", colors:["#392547","#95528a","#f8afd8"]},
  youth_count: {label:"Citizen adults age 18–29",value:c=>c.census.age_groups["18_29"].count,format:n,
                unit:"Estimated citizen adults age 18–29 in each county.",colors:["#392547","#95528a","#f8afd8"]},
  active: {label:"Active registrations / fixed CVAP", value:c=>c.registration.active_of_cvap_proportion,format:p,
           unit:"Active voter-file registrations divided by fixed ACS citizen voting-age population (CVAP).",colors:["#1d344f","#357eb2","#95d4ff"]},
  recorded: {label:"2026 recorded voters / fixed CVAP", value:c=>c.historical_participation["2026"].combined_of_fixed_cvap_proportion,format:p,
             unit:"Recorded voter-file participation divided by fixed ACS CVAP. Gray means 2026 history is missing.",colors:["#1d344f","#357eb2","#95d4ff"]},
  change: {label:"Recorded participation change since 2022",value:c=>c.midterm_changes["2022"].change_pp,format:pp,
           unit:"Change in recorded voters divided by the same fixed ACS CVAP, shown in percentage points. Gray means unavailable.",colors:["#eb93aa","#2b3b55","#93d2ff"],diverging:true},
  senate: {label:"2026 official Senate votes / fixed CVAP",value:c=>c.official_senate_2026.of_fixed_cvap_proportion,format:p,
           unit:"Votes for named Senate candidates divided by fixed ACS CVAP. This is an independent official measure.",colors:["#14364a","#338a9a","#a0e6ea"]},
  paired_growth: {label:"Paired participation change, 2022 to 2026",
                  value:c=>selectedGrowth()?.counties[c.fips]?.change_pp,format:pp,
                  unit:()=>`${selectedGrowth().unit}. Counties without paired outcomes are gray.`,
                  colors:["#eb93aa","#2b3b55","#93d2ff"],diverging:true},
  house_swing: {label:"U.S. House swing, 2022 to 2026",
               value:c=>state.data.house_midterm_comparison?.counties[c.fips].change_toward_democrats_pp,format:pp,
               unit:"Change in the party margin across all named U.S. House votes. Positive values indicate a shift toward Democrats and negative values indicate a shift toward Republicans. All 82 counties have election returns.",colors:["#fa9aa8","#2b3b55","#86c9ff"],diverging:true},
  coverage: {label:"2026 file coverage relative to Senate votes",value:c=>c.coverage.file_to_official_senate_proportion,format:p,
             unit:"Recorded voter-file IDs divided by official Senate votes. Treat this as a coverage cross-check.",colors:["#393549","#788ab0","#afd4ff"]},
};

const state = {data:null, geojson:null, county:"", metric:"youth", page:0, sort:"measure", ascending:false, mapVersion:0};

function element(tag, content, className) {
  const el = document.createElement(tag);
  if (content !== undefined) el.textContent = String(content);
  if (className) el.className = className;
  return el;
}
function options(el, choices, selected) {
  el.replaceChildren(...choices.map(([value, text])=> {
    const opt = element("option",text);
    opt.value = value;
    return opt;
  }));
  if (selected !== undefined) el.value = selected;
}
function facts(id, pairs) {
  const dl = element("dl");
  dl.className = "facts-inner";
  dl.style.display = "contents";
  for (const [heading,value] of pairs) {
    const item = element("div",undefined,"fact");
    item.append(element("dt",heading),element("dd",value));
    dl.append(item);
  }
  $(id).replaceChildren(dl);
}
function htmlTable(id, headers, records) {
  const table = element("table"), thead = element("thead"), tbody = element("tbody"), header = element("tr");
  for (const name of headers) {
    const th = element("th",name);
    th.scope = "col";
    header.append(th);
  }
  thead.append(header);
  for (const values of records) {
    const tr = element("tr");
    for (const cell of values) tr.append(element("td",cell));
    tbody.append(tr);
  }
  table.append(thead,tbody);
  $(id).replaceChildren(table);
}

function chart(id,traces,layout={},config={}) {
  const base = {
    autosize:true,paper_bgcolor:"rgba(0,0,0,0)",plot_bgcolor:"rgba(0,0,0,0)",
    font:{family:"system-ui, sans-serif",color:theme.text,size:11},
    margin:{l:52,r:14,t:14,b:48},showlegend:false,
    hoverlabel:{bgcolor:"#172842",bordercolor:"#4b6991",font:{color:"#fff",size:12}},
    xaxis:{gridcolor:theme.grid,zerolinecolor:theme.grid,tickfont:{color:theme.muted}},
    yaxis:{gridcolor:theme.grid,zerolinecolor:theme.grid,tickfont:{color:theme.muted}},
    ...layout,
  };
  return window.Plotly.react($(id),traces,base,{responsive:true,displaylogo:false,displayModeBar:false,topojsonURL:topography,...config});
}

function showDates(metadata) {
  const setDate = (id,value) => {$(id).dateTime=value;$(id).textContent=fmtDay.format(new Date(value+"T00:00:00Z"));};
  setDate("roster-date",metadata.voter_file_reporting_date);
  setDate("update-date",metadata.last_updated_date);
  $("census-period").textContent = `${metadata.census_period.start_year}–${metadata.census_period.end_year}`;
  $("registration-context").textContent = `Ratios use the fixed ACS ${$("census-period").textContent} citizen voting-age population.`;
  $("participation-context").textContent = `Historical votes are observed among people who remain on the ${$("roster-date").textContent} voter roll.`;
  $("reporting-dates").hidden=false;
}
function renderStatewideHouse() {
  const data = state.data.house_midterm_comparison;
  $("state-house-summary").hidden = !data;
  if (!data) return;
  const before = data.statewide["2022"].total_count, after = data.statewide["2026"].total_count;
  const change = after - before;
  const counties = Object.values(data.counties);
  const rising = counties.filter(row => row["2026"].total_count > row["2022"].total_count).length;
  const direction = change >= 0 ? "more" : "fewer";
  $("state-house-totals").textContent = `${n(before)} in 2022 · ${n(after)} in 2026`;
  $("state-house-copy").replaceChildren(
    document.createTextNode("Mississippi recorded about "),
    element("strong", `${n(Math.round(Math.abs(change) / 1000) * 1000)} ${direction} votes for U.S. House candidates in 2026 than in 2022}`),
    document.createTextNode(`, a${change>=0?"n increase":" decrease"} of `),
    element("strong", wholePercent.format(Math.abs(change) / before)),
    document.createTextNode(". House vote counts rose in "),
    element("strong", `${n(rising)} of ${n(counties.length)} counties`),
    document.createTextNode(".")
  );
}

function renderSnapshotDelta() {
  const groups = state.data.participation_growth?.series.house?.groups;
  $("snapshot-delta").hidden = !groups;
  if (!groups) return;

  const {higher,lower,gap} = groups;
  const headline = higher.change_pp > lower.change_pp
    ? "House voting grew faster in counties with the largest shares of young adults."
    : "House voting grew at different rates across Mississippi counties.";
  const before = Math.abs(gap["2022"].difference_pp), after = Math.abs(gap["2026"].difference_pp);
  const gapVerb = after < before ? "narrowed" : after > before ? "widened" : "held steady";
  $("snapshot-delta-copy").replaceChildren(
    element("strong", headline),
    document.createTextNode(` The ${n(higher.count)} counties with the highest shares of citizen adults ages 18–29 rose `),
    element("strong", `${oneDecimal.format(higher.change_pp)} percentage points`),
    document.createTextNode(`, compared with `),
    element("strong", `${oneDecimal.format(lower.change_pp)} points`),
    document.createTextNode(` in the ${n(lower.count)} counties with the lowest shares. The gap ${gapVerb} from ${oneDecimal.format(before)} points in 2022 to ${oneDecimal.format(after)} in 2026.`)
  );
}

function setupHouseSwing() {
  const house = state.data.house_midterm_comparison;
  const visible = Boolean(house?.growth_swing_correlations && state.data.participation_growth);
  $("house-swing-story").hidden = $("house-swing-nav").hidden = !visible;
  if (!visible) return;
  options($("house-swing-scope"), [["statewide","All counties"], ...Object.keys(house.districts).map(k => [k,`U.S. House District ${k}`])], "statewide");
  $("house-swing-scope").onchange = renderHouseSwing;

  const sw = house.statewide, before = sw["2022"].republican_lead_pp, after = sw["2026"].republican_lead_pp;
  const context = before > after && after >= 0
    ? `Across Mississippi’s U.S. House races, the combined Republican lead fell from ${oneDecimal.format(before)} points in 2022 to ${oneDecimal.format(after)} points in 2026, a ${oneDecimal.format(sw.change_toward_democrats_pp)}-point shift toward Democrats.`
    : `Across Mississippi’s U.S. House races, the combined margin went from ${margin(before)} in 2022 to ${margin(after)} in 2026 (${swingLabel(sw.change_toward_democrats_pp)}).`;
  $("house-swing-context").textContent = `${context} Did the counties with the biggest gains in House voting also shift the most?`;
  const voteChange = party => signed(sw["2026"][party + "_count"] - sw["2022"][party + "_count"]);
  $("house-swing-votes-note").textContent = `Statewide, Democratic House votes changed by ${voteChange("democratic")} and Republican House votes by ${voteChange("republican")}. One party gaining votes faster than the other can move the margin even as both gain votes. County totals cannot identify individual party switching or how young people voted.`;
  htmlTable("house-swing-stats", ["Geography","Counties or county portions","Pearson r","95% CI","p-value"],
    [["statewide","All counties"], ...Object.keys(house.districts).map(k => [k,`District ${k}`])].map(([k,label]) => {
      const fit = house.growth_swing_correlations[k];
      return [label,n(fit.county_count),decimal(fit.pearson_r),`${decimal(fit.ci95_low)} to ${decimal(fit.ci95_high)}`,pval(fit.p_value)];
    }));
}

function renderHouseSwing() {
  if ($("house-swing-story").hidden) return;
  const house = state.data.house_midterm_comparison, scope = $("house-swing-scope").value;
  const countywide = scope === "statewide";
  const source = countywide ? house.counties : house.county_districts[scope];
  const ageGroups = state.data.participation_growth.series.house.counties;
  const rows = Object.entries(source).map(([fips,row]) => {
    const c = state.data.counties[fips], before = row["2022"], after = row["2026"];
    return {fips, county:c.name, youth:c.census.age_groups["18_29"].share_proportion,
      group:ageGroups[fips].group, growth:100 * (after.total_count - before.total_count) / c.census.cvap_count,
      swing:row.change_toward_democrats_pp, before:before.republican_lead_pp, after:after.republican_lead_pp,
      changeD:after.democratic_count-before.democratic_count, changeR:after.republican_count-before.republican_count};
  });
  const labels = [["higher","Highest youth shares",theme.pink,"diamond"],["middle","Middle youth shares","#8198b4","circle"],["lower","Lowest youth shares",theme.cyan,"square"]];
  const traces = labels.map(([group,label,color,symbol]) => {
    const points = rows.filter(row => row.group === group);
    return {type:"scatter",mode:"markers",name:`${label} (${points.length})`,
      x:points.map(r=>r.growth),y:points.map(r=>r.swing),
      marker:{color,symbol,size:points.map(r=>r.fips===state.county?14:8),
        line:{color:points.map(r=>r.fips===state.county?"#fff":theme.panel),width:1.1}},
      customdata:points.map(r=>[r.fips,safePlotly(r.county),p(r.youth),margin(r.before),margin(r.after),signed(r.changeD),signed(r.changeR)]),
      hovertemplate:"<b>%{customdata[1]} County</b><br>Countywide age 18–29 share %{customdata[2]}<br>House voting rate change %{x:+.2f} pp<br>Partisan swing %{y:+.2f} pp<br>2022 margin %{customdata[3]} · 2026 margin %{customdata[4]}<br>Change in D votes %{customdata[5]}<br>Change in R votes %{customdata[6]}<extra></extra>"};
  });
  const swings = rows.map(r=>r.swing);
  const min = Math.min(-1,...swings), max = Math.max(1,...swings), pad = (max-min)*.09;
  chart("house-swing-chart",traces,{margin:{l:56,t:54,b:62,r:20},showlegend:true,legend:growthLegend,uirevision:scope,
    xaxis:{title:{text:countywide?"Change in House voting rate (pp)":"Change in district House votes / county CVAP (pp)"},gridcolor:theme.grid,automargin:true,zeroline:false},
    yaxis:{title:{text:"Change in partisan margin (pp)"},gridcolor:theme.grid,automargin:true,zeroline:false,range:[min-pad,max+pad]},
    shapes:[{type:"line",xref:"paper",x0:0,x1:1,y0:0,y1:0,layer:"below",line:{color:theme.muted,width:1,dash:"dash"}}],
    annotations:[{x:.98,y:0,xref:"paper",xanchor:"right",yshift:9,text:"Zero swing",showarrow:false,font:{color:theme.muted,size:11}}],
  }).then(()=>{
    const node=$("house-swing-chart");
    if(node.dataset.bound) return;
    node.on("plotly_click",event=>{
      const fips=event.points[0]?.customdata?.[0];
      if(state.data.counties[fips]) {
        chooseCounty(fips);
        $("county-title").focus();
      }
    });
    node.dataset.bound="true";
  });
  const fit = house.growth_swing_correlations[scope];
  const result = fit.p_value < .05
    ? `Bigger voting gains tended to go with ${fit.pearson_r > 0 ? "larger shifts toward Democrats" : "smaller shifts toward Democrats"}.`
    : "The comparison gives no clear answer about whether bigger gains went with larger shifts.";
  const summary = countywide && fit.pearson_r > 0 && fit.p_value < .05 && fit.pearson_r < .4
    ? "Counties with bigger voting gains tended to shift a little more toward Democrats. The link was modest statewide and varied by district."
    : result;
  $("house-swing-interpretation").textContent = `${summary} (r = ${decimal(fit.pearson_r)}, p = ${pval(fit.p_value)}).`;
  $("house-swing-scope-note").textContent = countywide
    ? `The ${n(fit.county_count)} dots use countywide House returns and the same county citizen voting-age population in both years. Margins include votes for all named candidates.`
    : `The ${n(fit.county_count)} dots use only District ${scope} votes for both axes. The fixed citizen-adult denominator and age shares are countywide, including in split counties.`;
}

function renderKpis() {
  const {benchmarks,statewide,metadata} = state.data;
  const all = benchmarks.all_counties, age = all.census.age_groups["18_29"], era = $("census-period").textContent;
  const values = [
    ["Citizen adults aged 18–29", n(age.count), `${p(age.share_proportion)} of citizen adults · ACS ${era}`],
    ["Citizen voting-age population", n(all.census.cvap_count), `${all.county_count} Mississippi counties · ACS ${era}`],
    ["Active voter registrations", n(statewide.registration_including_unassigned.active_count), "Statewide voter roll"],
    [`${metadata.election_years.at(-1)} observed voters`,n(all.historical_participation["2026"].recorded_count),
     `Voter file · ${benchmarks.comparable.county_count} counties with records`],
  ];
  $("kpis").replaceChildren(...values.map(([title,value,note])=>{
    const block=element("article",undefined,"kpi");
    block.append(element("span",title),element("strong",value),element("small",note));
    return block;
  }));
}

function plotlyBoundaries(collection) {
  // Plotly's spherical projection expects the opposite winding from GeoJSON.
  const reverse = polygon => polygon.map(ring => [...ring].reverse());
  return {
    type:"FeatureCollection",
    features:collection.features.map(f=>({
      ...f, geometry:{...f.geometry,coordinates:f.geometry.type==="Polygon"
        ? reverse(f.geometry.coordinates) : f.geometry.coordinates.map(reverse)},
    })),
  };
}

function drawMap() {
  const {label:title,value,format,unit,colors,diverging} = metrics[state.metric];
  $("map-title").textContent=title;
  $("map-note").textContent=typeof unit==="function"?unit():unit;
  const counties=Object.values(state.data.counties);
  const known=counties.filter(c=>isNumber(value(c))), missing=counties.filter(c=>!isNumber(value(c)));
  const numbers=known.map(value), upper=Math.max(...numbers),lower=Math.min(...numbers);
  let min=lower,max=upper;
  if(diverging){max=Math.max(Math.abs(lower),Math.abs(upper));min=-max;}
  if(max===min){max=min+1;}
  const make = (subset, colorScale, z, lo, hi) => ({
    type:"choropleth",geojson:state.geojson,featureidkey:"properties.GEOID",
    locations:subset.map(c=>c.fips),z,zmin:lo,zmax:hi,colorscale:colorScale,showscale:false,
    marker:{line:{color:"#101a2b",width:1}},
    customdata:subset.map(c=>[safePlotly(c.name),format(value(c))]),
    hovertemplate:"<b>%{customdata[0]} County</b><br>%{customdata[1]}<extra></extra>",
  });
  const spans=[element("span",format(min)),element("span",undefined,"gradient"),element("span",format(max))];
  spans[1].style.background=`linear-gradient(90deg,${colors.join(",")})`;
  if(missing.length){
    const unavailable=element("span"),swatch=element("span",undefined,"swatch");
    unavailable.append(swatch,document.createTextNode("Unavailable"));
    spans.push(unavailable);
  }
  $("map-key").replaceChildren(...spans);
  const traces=[];
  if(known.length) traces.push(make(known,colors.map((c,i)=>[i/(colors.length-1),c]),numbers,min,max));
  if(missing.length) traces.push(make(missing,[[0,theme.gray],[1,theme.gray]],missing.map(()=>0),0,1));
  const selected = state.data.counties[state.county];
  if(selected) traces.push({type:"choropleth",geojson:state.geojson,featureidkey:"properties.GEOID",locations:[selected.fips],z:[1],
    zmin:0,zmax:1,showscale:false,colorscale:[[0,"rgba(255,255,255,0.10)"],[1,"rgba(255,255,255,0.10)"]],
    marker:{line:{color:"#fff5fd",width:2.5}},customdata:[[safePlotly(selected.name),format(value(selected))]],
    hovertemplate:"<b>%{customdata[0]} County</b><br>%{customdata[1]}<extra></extra>"});
  return chart("county-map",traces,{
    margin:{l:3,r:3,t:6,b:6},uirevision:state.mapVersion,
    geo:{projection:{type:"mercator"},fitbounds:"geojson",visible:false,bgcolor:"rgba(0,0,0,0)",showframe:false},
  },{scrollZoom:false}).then(()=>{
    const map=$("county-map");
    if (!map.dataset.bound) {
      map.on("plotly_click", event=>{
        const id=event.points[0]?.location;
        if(state.data.counties[id]) chooseCounty(id);
      });
      map.dataset.bound="true";
    }
  });
}

function ageChart(id, groups) {
  const keys=Object.keys(ageLabels).reverse();
  return chart(id,[{
    type:"bar",orientation:"h",x:keys.map(k=>groups[k].share_proportion),y:keys.map(k=>ageLabels[k]),
    marker:{color:keys.map(k=>k==="18_29"?theme.pink:theme.blue)},
    text:keys.map(k=>p(groups[k].share_proportion)),textposition:"outside",cliponaxis:false,
    customdata:keys.map(k=>[n(groups[k].count),n(groups[k].moe90_count)]),
    error_x:{type:"data",array:keys.map(k=>groups[k].share_moe90_proportion ?? 0),color:"#e4eefb",width:3,thickness:1},
    hovertemplate:"Age %{y}<br>%{customdata[0]} citizen adults<br>90% count MOE ±%{customdata[1]}<br>%{x:.2%}<extra></extra>",
  }],{margin:{l:49,b:26,t:5,r:47},xaxis:{tickformat:".0%",gridcolor:theme.grid,range:[0,Math.max(.41,...keys.map(k=>groups[k].share_proportion+.11))]},
    yaxis:{automargin:true},bargap:.34});
}

function renderCounty() {
  const c=state.data.counties[state.county];
  $("county-select").value=state.county;
  $("county-placeholder").hidden=Boolean(c);
  $("county-profile-data").hidden=!c;
  const harrison=$("harrison");
  harrison.hidden=c?.fips!==state.data.harrison_election_results.county_fips;
  if(harrison.hidden) harrison.open=false;
  renderGrowthCounty(c);
  const countyOption=$("participation-group").querySelector('option[value="county"]');
  countyOption.disabled=!c;
  if(!c) {
    $("county-house-panel").hidden=true;
    if($("participation-group").value==="county") {
      $("participation-group").value="comparable";
      renderParticipation();
    }
    return;
  }
  const v=c.historical_participation["2026"], age=c.census.age_groups["18_29"];
  const status = c.coverage.status;
  $("county-title").textContent=c.name+" County";
  $("county-coverage").classList.toggle("warn",status!=="passes_screen");
  $("county-coverage").textContent = status==="no_2026_history" ? "2026 voter-file history is unavailable for this county." :
    status==="below_screen_threshold" ? "2026 records are available. This county falls below the coverage screen." : "Included in the screened comparison.";
  facts("county-facts",[
    ["Citizen adults aged 18–29",n(age.count)],["Youth share of citizen adults",p(age.share_proportion)],
    ["2026 recorded voter IDs",n(v.combined_recorded_count)],["Official 2026 Senate votes",n(c.official_senate_2026.total_count)],
    ["Active registrations",n(c.registration.active_count)],["2026 records / fixed CVAP",p(v.combined_of_fixed_cvap_proportion)],
  ]);
  facts("county-parity",[["Active registrations",n(c.age_parity_benchmark.active_registrations_count)],
                         ["Recorded 2026 voters",n(c.age_parity_benchmark.observed_2026_count)]]);
  ageChart("county-age",c.census.age_groups);
  renderCountyHouse(c);
}

function renderCountyHouse(c) {
  const house = state.data.house_midterm_comparison;
  $("county-house-panel").hidden = !house;
  if (!house) return;

  const county = house.counties[c.fips];
  const before = county["2022"], after = county["2026"];
  const swing = county.change_toward_democrats_pp;
  $("county-house-title").textContent = `${c.name} County U.S. House results, 2022 to 2026`;
  $("county-house-headline").replaceChildren(
    element("strong", swingLabel(swing)),
    document.createTextNode(` · ${margin(before.republican_lead_pp)} in 2022 to ${margin(after.republican_lead_pp)} in 2026`)
  );
  const voteCell = (record, party) => `${p(record[party + "_share_proportion"])} (${n(record[party + "_count"])})`;
  const changeCell = (record, party) => `${pp((record["2026"][party + "_share_proportion"] - record["2022"][party + "_share_proportion"]) * 100)} (${signed(record["2026"][party + "_count"] - record["2022"][party + "_count"])} votes)`;
  htmlTable("county-house-table", ["Results", "Democratic", "Republican", "Party margin"], [
    ["County · 2022", voteCell(before, "democratic"), voteCell(before, "republican"), margin(before.republican_lead_pp)],
    ["County · 2026", voteCell(after, "democratic"), voteCell(after, "republican"), margin(after.republican_lead_pp)],
    ["County change", changeCell(county, "democratic"), changeCell(county, "republican"), swingLabel(swing)],
    ["Statewide change", changeCell(house.statewide, "democratic"), changeCell(house.statewide, "republican"), swingLabel(house.statewide.change_toward_democrats_pp)],
  ]);
  const describe = districts => `${districts.length === 1 ? "District" : "Districts"} ${districts.join(" and ")}`;
  $("county-house-note").textContent = before.district_ids.join() === after.district_ids.join()
    ? `County totals include the county’s votes in ${describe(after.district_ids)} in both years.`
    : `County totals combine votes from ${describe(before.district_ids)} in 2022 and ${describe(after.district_ids)} in 2026.`;
}

function chooseCounty(fips) {
  state.county=fips;
  renderCounty();
  renderCountyTable();
  if(selectedGrowth()) drawGrowthScatter(selectedGrowth());
  renderHouseSwing();
  if($("participation-group").value==="county") renderParticipation();
  drawMap();
}

const tableColumns = [
  {key:"name",title:"County",value:c=>c.name,format:label},
  {key:"measure",title:() => metrics[state.metric].label,value:c=>metrics[state.metric].value(c),format:v=>metrics[state.metric].format(v)},
  {key:"youth_count",title:"Youth citizens",value:c=>c.census.age_groups["18_29"].count,format:n},
  {key:"recorded",title:"2026 recorded voters",value:c=>c.historical_participation["2026"].combined_recorded_count,format:n},
  {key:"change",title:"Change vs. 2022",value:c=>c.midterm_changes["2022"].change_pp,format:pp},
];

function renderCountyTable() {
  const term=$("county-search").value.trim().toLowerCase();
  const current=tableColumns.find(c=>c.key===state.sort);
  let counties=Object.values(state.data.counties).filter(c=>c.name.toLowerCase().includes(term)||c.fips.includes(term));
  counties.sort((a,b)=>{
    const x=current.value(a),y=current.value(b);
    if(x==null || y==null) return (x==null)-(y==null) || a.name.localeCompare(b.name);
    return (state.ascending?1:-1)*(typeof x==="string"?x.localeCompare(y):x-y) || a.name.localeCompare(b.name);
  });
  const head=$("county-table").tHead,body=$("county-table").tBodies[0],hr=element("tr");
  for(const col of tableColumns){
    const th=element("th"), button=element("button",typeof col.title==="function"?col.title():col.title,"sort");
    th.scope="col";button.type="button";
    if (col.key===state.sort) {
      th.setAttribute("aria-sort",state.ascending?"ascending":"descending");
      button.append(document.createTextNode(state.ascending?" ↑":" ↓"));
    }
    button.addEventListener("click",()=>{
      if(state.sort===col.key) state.ascending=!state.ascending;
      else {state.sort=col.key;state.ascending=col.key==="name";}
      state.page=0;
      renderCountyTable();
      Array.from($("county-table").tHead.querySelectorAll("button"))[tableColumns.indexOf(col)].focus();
    });
    th.append(button);hr.append(th);
  }
  head.replaceChildren(hr);
  const total=counties.length;
  const maxPage=Math.max(0,Math.ceil(total/rowLimit)-1);
  state.page=Math.min(state.page,maxPage);
  const first=state.page*rowLimit;
  body.replaceChildren(...counties.slice(first,first+rowLimit).map(c=>{
    const tr=element("tr");if(c.fips===state.county)tr.className="selected";
    const td=element("td"), select=element("button",c.name,"link");
    select.type="button";
    select.setAttribute("aria-label","View "+c.name+" County profile");
    select.addEventListener("click",()=>{chooseCounty(c.fips);$("county-title").focus();});
    td.append(select);tr.append(td);
    for(const col of tableColumns.slice(1))tr.append(element("td",col.format(col.value(c))));
    return tr;
  }));
  $("page-label").textContent=total?`${first+1}–${Math.min(first+rowLimit,total)} of ${total} counties`:"No matching counties";
  $("prev-page").disabled=state.page===0;$("next-page").disabled=state.page===maxPage;
  $("ranking-note").textContent="Sort by a column or select a county to update the profile.";
}

function renderParticipation() {
  const choice=$("participation-group").value;
  const county=state.data.counties[state.county], selected=choice==="county";
  const group=selected?null:state.data.benchmarks[choice];
  const epochs=state.data.historical_participation;
  const preferred={all_counties:"combined_all_counties_count",comparable:"combined_comparable_count",screened:"combined_screened_count"};
  const combined=epochs.map(e=>selected?county.historical_participation[String(e.year)]?.combined_recorded_count:e[preferred[choice]]);
  const historyOnly=epochs.map(e=>e.type==="presidential"?
    (selected?county.historical_participation[String(e.year)]?.history_export_recorded_count:choice==="all_counties"?e.history_export_all_counties_count:null):null);
  const years=epochs.map(e=>String(e.year));
  chart("participation-chart",[
    {type:"bar",x:years,y:combined,name:"Combined voter file",marker:{color:theme.blue},
     hovertemplate:"%{x}<br>%{y:,} recorded voters<extra>Combined file</extra>"},
    {type:"bar",x:years,y:historyOnly,name:"History export only",marker:{color:theme.slate},
     hovertemplate:"%{x}<br>%{y:,} recorded voters<extra>History export only</extra>"},
  ],{barmode:"overlay",showlegend:historyOnly.some(isNumber),legend:{orientation:"h",y:-.21},
    xaxis:{type:"category",categoryorder:"array",categoryarray:years},yaxis:{rangemode:"tozero",gridcolor:theme.grid,tickformat:"~s"}});
  const changes=selected?county.midterm_changes:group.midterm_changes;
  facts("year-summary",[
    ["2026 recorded voters",n(combined.at(-1))],["Change from 2022",signed(changes["2022"].change_count)],
    ["Relative change from 2022",p(changes["2022"].change_proportion)],["Fixed-CVAP change from 2022",pp(changes["2022"].change_pp)],
  ]);
  $("participation-note").textContent=selected ? county.name+" County. Presidential years use the history export only."
    : choice==="all_counties" ? "All-county counts show the available records. The workbook omits a 2026 change for this group because coverage differs."
      : "The county group is held fixed across midterms. Presidential counts for this group are unavailable.";
  const r=selected?county.voter_overlap:group.voter_overlap;
  const parts=[["2026 only","2026_only_count",theme.blue],["2018 and 2026","2018_and_2026_only_count","#5eccca"],
               ["2022 and 2026","2022_and_2026_only_count",theme.slate],["All three","all_three_count",theme.pink]];
  const overlapAvailable=isNumber(r.recorded_2026_count)&&r.recorded_2026_count>0;
  const retainAvailable=isNumber(r.retention_proportion);
  if (!overlapAvailable) {
    chart("overlap-chart",[],{xaxis:{visible:false},yaxis:{visible:false},
      annotations:[{text:"2026 overlap unavailable",showarrow:false,x:.5,y:.5,xref:"paper",yref:"paper",font:{color:theme.muted,size:15}}]});
  } else {
    const yLabels=retainAvailable?["2026 voters","Both earlier midterms"]:["2026 voters"];
    const bars=parts.map(([title,key,color])=>({type:"bar",orientation:"h",name:title,marker:{color},x:yLabels.map((_,i)=>i?null:r[key]/r.recorded_2026_count),
      y:yLabels,text:yLabels.map((_,i)=>i?"":p(r[key]/r.recorded_2026_count)),textposition:"auto",insidetextfont:{color:"#080e19"},
      hovertemplate:`%{x:.1%}<extra>${title}</extra>`}));
    if(retainAvailable) for(const [title,value,color] of [["Recorded in 2026",r.retention_proportion,"#64a9ee"],["No 2026 record",1-r.retention_proportion,"#627b95"]]){
      bars.push({type:"bar",orientation:"h",name:title,marker:{color},x:[null,value],y:yLabels,text:["",p(value)],textposition:"auto",
        hovertemplate:"%{x:.1%}<extra>"+title+"</extra>"});
    }
    chart("overlap-chart",bars,{barmode:"stack",showlegend:true,legend:{orientation:"h",y:-.24,font:{size:10}},
      margin:{l:112,r:13,t:4,b:79},xaxis:{range:[0,1],tickformat:".0%",gridcolor:theme.grid},
      yaxis:{autorange:"reversed",automargin:true},bargap:.46});
  }
  facts("overlap-summary",[
    ["2026 only",n(r["2026_only_count"])],["Retained from both prior midterms",n(r.retained_from_both_earlier_count)],
    ["Both prior midterms, no 2026 record",n(r.both_earlier_without_2026_record_count)],["Retention proportion",p(r.retention_proportion)],
  ]);
  $("overlap-note").textContent="Missing a recorded vote may reflect later registration, relocation, or gaps in the voter-file history.";
}

function renderRegistration() {
  const all=state.data.benchmarks.all_counties,registered=state.data.statewide.registration_including_unassigned;
  facts("registration-facts",[
    ["Total statewide registrations",n(registered.total_count)],["Inactive registrations",n(registered.inactive_count)],
    ["Active registrations / fixed CVAP",p(all.registration.active_of_cvap_proportion)],["Total registrations / fixed CVAP",p(all.registration.total_of_cvap_proportion)],
    ["Youth active registration at parity",n(all.age_parity_benchmark.active_registration_count)],
    ["Youth 2026 voting at parity",n(all.age_parity_benchmark.voting_2026_count)],
  ]);
  $("registration-facts").after(element("p","Age parity is a hypothetical benchmark based on the citizen-adult age distribution.","fine"));
  ageChart("state-age",all.census.age_groups);
}

function renderDistricts(reset=false) {
  const districts=state.data.legislative_districts[$("chamber").value].filter(d=>d.district_id!==null);
  const ranked=[...districts].filter(d=>isNumber(d.change_from_2022_count))
    .sort((a,b)=>b.change_from_2022_count-a.change_from_2022_count).slice(0,8).reverse();
  if(reset) options($("district"),[...districts].sort((a,b)=>a.district_id-b.district_id).map(d=>[String(d.district_id),d.label]));
  const d=districts.find(x=>String(x.district_id)===$("district").value);
  $("district-title").textContent=d.label;
  facts("district-facts",[
    ["2026 recorded voters",n(d.observed_2026_count)],["2022 recorded voters",n(d.observed_2022_count)],
    ["2026 vs. 2022 · comparable",signed(d.change_from_2022_count)],["Relative change · comparable",p(d.change_from_2022_proportion)],
    ["2026 voters with neither earlier record",n(d.neither_earlier_count)],["Registrants outside comparable coverage",n(d.excluded_roster_count)],
  ]);
  $("district-note").textContent="District boundaries and county assignments follow the roster. Partial county coverage can affect district comparisons.";
  const house = $("chamber").value === "us_house" ? state.data.house_midterm_comparison?.districts[d.district_id] : null;
  $("district-house-panel").hidden = !house;
  if (house) {
    const before = house["2022"], after = house["2026"];
    $("district-house-headline").textContent = `${swingLabel(house.change_toward_democrats_pp)} · ${margin(before.republican_lead_pp)} in 2022 to ${margin(after.republican_lead_pp)} in 2026`;
    facts("district-house-facts", [
      ["Change in Democratic share", pp((after.democratic_share_proportion - before.democratic_share_proportion) * 100)],
      ["Change in Republican share", pp((after.republican_share_proportion - before.republican_share_proportion) * 100)],
      ["Change in Democratic votes", signed(after.democratic_count - before.democratic_count)],
      ["Change in Republican votes", signed(after.republican_count - before.republican_count)],
    ]);
  }
  chart("district-chart",[{type:"bar",orientation:"h",x:ranked.map(d=>d.change_from_2022_count),y:ranked.map(d=>safePlotly(d.label)),
    marker:{color:ranked.map(d=>d.district_id===Number($("district").value)?theme.pink:theme.blue)},customdata:ranked.map(d=>d.district_id),
    hovertemplate:"%{y}<br>%{x:+,d} recorded voters<extra>2026 vs. 2022</extra>"
  }],{margin:{l:88,r:18,t:3,b:35},xaxis:{tickformat:"~s",gridcolor:theme.grid},yaxis:{automargin:true}}).then(()=>{
    const node=$("district-chart");
    if(node.dataset.bound) return;
    node.on("plotly_click",event=>{
      const id=event.points[0]?.customdata;
      if(id!=null){$("district").value=String(id);renderDistricts();}
    });
    node.dataset.bound="true";
  });
}

function renderHarrisonHouseComparison(partyResults) {
  const panel=$("harrison-house-comparison");
  const before=partyResults.find(row=>row.label==="2022 U.S. House District 4");
  const after=partyResults.find(row=>row.label==="2026 U.S. House District 4");
  // A later data refresh may remove a comparison. Keep the remaining results usable.
  panel.hidden=!isNumber(before?.republican_lead_pp)||!isNumber(after?.republican_lead_pp);
  if(panel.hidden)return;

  const shift=before.republican_lead_pp-after.republican_lead_pp;
  const direction=shift>0?"Democrats":"Republicans";
  $("harrison-house-headline").replaceChildren(
    element("strong",shift===0?"No change in the party margin.":`${fmtMagnitude.format(Math.abs(shift))}-point shift toward ${direction}.`),
    document.createTextNode(` The county margin went from ${margin(before.republican_lead_pp)} to ${margin(after.republican_lead_pp)}.`)
  );
  const difference=key=>isNumber(before[key])&&isNumber(after[key])?after[key]-before[key]:null;
  const democraticShare=difference("democratic_share_proportion");
  facts("harrison-house-facts",[
    ["Change in Democratic vote share",pp(democraticShare===null?null:democraticShare*100)],
    ["Change in Democratic votes",signed(difference("democratic_count"))],
    ["Change in Republican votes",signed(difference("republican_count"))],
  ]);
}

function renderHarrison() {
  const data=state.data.harrison_election_results;
  if(!state.data.house_midterm_comparison) renderHarrisonHouseComparison(data.party_results);
  const swings=data.partisan_swings.filter(r=>r.label.includes("2026")).reverse();
  const short = s => safePlotly(s.replace("District 4, ","").replace(", 2026","").replace("2026 vs. "," vs. "));
  chart("swing-chart",[
    {type:"bar",orientation:"h",name:"Republican",y:swings.map(r=>short(r.label)),x:swings.map(r=>r.change_republican_share_pp),marker:{color:theme.red},
     hovertemplate:"%{y}<br>%{x:+.2f} pp<extra>Republican</extra>"},
    {type:"bar",orientation:"h",name:"Democratic",y:swings.map(r=>short(r.label)),x:swings.map(r=>r.change_democratic_share_pp),marker:{color:theme.blue},
     hovertemplate:"%{y}<br>%{x:+.2f} pp<extra>Democratic</extra>"},
  ],{barmode:"group",margin:{l:160,r:16,b:68,t:3},showlegend:true,legend:{orientation:"h",y:-.19},
     xaxis:{gridcolor:theme.grid,zerolinecolor:theme.muted,ticksuffix:" pp"},yaxis:{automargin:true}});
  htmlTable("harrison-timing",["Comparison","2026 only","Earlier only","Net change"],
    data.timing_cohorts.map(c=>[c.label,n(c.recorded_2026_only_count),n(c.earlier_only_count),signed(c.net_count)]));
  htmlTable("harrison-registration-timing",["Roster group","2026 only","Both earlier only"],
    data.registration_timing_check.map(c=>[c.label,n(c.recorded_2026_only_count),n(c.earlier_only_count)]));
  const years=[...new Set(data.contests.map(c=>`${c.election_year} ${c.election_stage}`))].sort().reverse();
  options($("race-election"),years.map(y=>[y,y]));
  renderContests(true);
}
function renderContests(reset=false) {
  const contests=state.data.harrison_election_results.contests.filter(c=>`${c.election_year} ${c.election_stage}`===$("race-election").value);
  if(reset) options($("race-contest"),contests.map((c,i)=>[String(i),c.contest]));
  const item=contests[Number($("race-contest").value)];
  $("race-total").textContent=`${n(item.total_named_votes_count)} votes reported in this contest.`;
  htmlTable("race-results",["Ballot option","Party or ballot type","Votes","Share of named votes"],item.choices.map(c=>
    [`Option ${c.option_number}`,label(c.party_or_ballot_type),n(c.vote_count),p(c.vote_share_proportion)]));
}

function renderStatistics() {
  const {models,youth_concentration_comparisons,residual_outliers} = state.data.statistical_findings;
  const model=models[Number($("model").value)];
  const labelText=model.outcome;
  const g=youth_concentration_comparisons.find(x=>x.outcome===labelText);
  const counties=Object.values(state.data.counties).filter(c=>
    !labelText.includes("coverage screen")||c.coverage.included_in_screened_group);
  const value = c => {
    if(labelText.startsWith("Active registration")) return c.registration.active_of_cvap_proportion;
    if(labelText.startsWith("Total registration")) return c.registration.total_of_cvap_proportion;
    if(labelText.startsWith("2026 official")) return c.official_senate_2026.of_fixed_cvap_proportion;
    if(labelText.startsWith("2026 vs. 2022")) return isNumber(c.midterm_changes["2022"].change_pp)?c.midterm_changes["2022"].change_pp/100:null;
    if(labelText.startsWith("2026 recorded")) return c.historical_participation["2026"].combined_of_fixed_cvap_proportion;
    return null;
  };
  const points=counties.filter(c=>isNumber(value(c)));
  chart("scatter-chart",[{
    type:"scatter",mode:"markers",x:points.map(c=>c.census.age_groups["18_29"].share_proportion),y:points.map(value),
    customdata:points.map(c=>safePlotly(c.name)),marker:{color:theme.pink,opacity:.82,size:8,line:{color:"#352740",width:1}},
    hovertemplate:"%{customdata}<br>Youth share %{x:.2%}<br>Outcome %{y:.2%}<extra></extra>",
  }],{margin:{l:62,t:6,b:51,r:17},xaxis:{title:{text:"Share of citizen adults aged 18–29"},tickformat:".0%",gridcolor:theme.grid},
    yaxis:{title:{text:labelText.includes("change")?"Change relative to fixed CVAP":"Share of fixed ACS CVAP"},tickformat:".0%",gridcolor:theme.grid}});
  $("scatter-note").textContent=`${n(model.sample_count)} counties in the workbook model. Dots show individual counties.`;
  facts("model-facts",[
    ["Pearson r",decimal(model.pearson_r)],["Pearson p-value",pval(model.pearson_p_value)],
    ["Adjusted slope, pp per pp",decimal(model.ols_slope_pp_per_pp)],["Adjusted p-value",pval(model.ols_p_value)],
    ["95% adjusted slope interval",`${decimal(model.ols_ci95_low_pp_per_pp)} to ${decimal(model.ols_ci95_high_pp_per_pp)}`],
    ["CVAP-weighted slope",decimal(model.weighted_slope_pp_per_pp)],
  ]);
  facts("model-groups",g?[
    ["Lower-youth group mean",p(g.low_mean_proportion)],["Higher-youth group mean",p(g.high_mean_proportion)],
    ["Higher minus lower",pp(g.high_minus_low_pp)],["Welch 95% interval",`${pp(g.welch_ci95_low_pp)} to ${pp(g.welch_ci95_high_pp)}`],
  ]:[]);
  htmlTable("model-outliers",["County","Observed","Model","Residual"],residual_outliers.filter(r=>r.outcome===labelText)
    .map(r=>[state.data.counties[r.county_fips]?.name??NA,p(r.observed_proportion),p(r.model_proportion),pp(r.residual_pp)]));
}

function selectedGrowth() {
  return state.data?.participation_growth?.series[$("growth-series").value];
}

function setupGrowth() {
  const growth = state.data.participation_growth;
  $("growth").hidden = $("growth-nav").hidden = !growth;
  if (!growth) return;
  options($("growth-series"), Object.entries(growth.series).map(([key, row]) => [
    key, `${{house:"U.S. House votes",roster:"Recorded voter participation",screened:"Recorded voter participation · screened"}[key]} (${n(row.county_count)})`,
  ]), "house");
  options($("growth-county"), Array.from($("county-select").options, opt => [opt.value, opt.textContent]), state.county);
  $("growth-series").onchange = () => {
    renderGrowth();
    renderGrowthCounty(state.data.counties[state.county]);
    if (state.metric === "paired_growth") {
      drawMap();
      renderCountyTable();
    }
  };
  $("growth-county").onchange = () => chooseCounty($("growth-county").value);
  $("growth-map").onclick = () => {
    $("metric").value = "paired_growth";
    $("metric").onchange();
    $("metric").focus();
  };
}

function renderGrowthCounty(c) {
  const series = selectedGrowth();
  $("county-growth-preview").hidden = !series || !c;
  if (!series) return;
  $("growth-county").value = state.county;
  $("growth-county-facts").hidden = !c;
  if(!c) {
    $("growth-county-title").textContent = "County participation";
    $("growth-county-note").textContent = "Select a county from the menu or scatterplot to see its change.";
    return;
  }
  const record = series.counties[c.fips];
  $("growth-county-title").textContent = c.name + " County";
  $("county-growth-note").textContent = record ? series.label : "Paired results unavailable in the selected comparison.";
  facts("county-growth-facts", [["2022",p(record?.rate_2022_proportion)],
    ["2026",p(record?.rate_2026_proportion)],["Change",pp(record?.change_pp)]]);
  facts("growth-county-facts", [
    ["2022 rate", p(record?.rate_2022_proportion)], ["2026 rate", p(record?.rate_2026_proportion)],
    ["Change", pp(record?.change_pp)], ["Relative change", p(record?.relative_change_proportion)],
    ["Change in votes or recorded IDs", signed(record?.change_count)], ["Expected change", pp(record?.diagnostics.change.fitted_pp)],
    ["Difference from expected", pp(record?.diagnostics.change.residual_pp)], ["Outlier test · Holm p", pval(record?.diagnostics.change.holm_p_value)],
  ]);
  const unit = $("growth-series").value === "house" ? "named House votes" : "recorded voter IDs";
  $("growth-county-note").textContent = record
    ? `Age 18–29 share ${p(c.census.age_groups["18_29"].share_proportion)}. ${n(record.count_2022)} → ${n(record.count_2026)} ${unit}.`
    : "This county has no paired results in the selected comparison. The House series covers all counties.";
}

function youthPoints(series) {
  return Object.entries(series.counties).map(([fips, row]) => ({
    ...row, fips, county: state.data.counties[fips].name,
    youth: state.data.counties[fips].census.age_groups["18_29"].share_proportion,
  }));
}

const growthXAxis = {title:{text:"Share of citizen adults aged 18–29"}, tickformat:".0%", gridcolor:theme.grid, automargin:true};
const growthLegend = {orientation:"h", x:0, y:1.04, yanchor:"bottom"};
const growthMargins = {l:52, t:35, b:48, r:14};

function growthLine(points, model, name, color, divisor=1, dash="solid") {
  const shares = points.map(row => row.youth);
  const x = [Math.min(...shares),Math.max(...shares)];
  return {type:"scatter", mode:"lines", name, x,
    y:x.map(value => (model.intercept_pp + model.slope_pp_per_pp * value * 100) / divisor),
    line:{color, width:3, dash}, hoverinfo:"skip"};
}

function drawGrowthScatter(series) {
  const points = youthPoints(series);
  const rows = [{
    type:"scatter", mode:"markers", name:"Counties", x:points.map(row => row.youth), y:points.map(row => row.change_pp),
    marker:{size:points.map(row => row.fips===state.county?13:8),
      color:points.map(row => row.fips===state.county?theme.blue:theme.pink),
      line:{color:"#312a42",width:1}},
    customdata:points.map(row => [row.fips,safePlotly(row.county),p(row.rate_2022_proportion),p(row.rate_2026_proportion),
      signed(row.change_count),pp(row.diagnostics.change.residual_pp)]),
    hovertemplate:"<b>%{customdata[1]} County</b><br>Youth share %{x:.2%}<br>2022 %{customdata[2]} · 2026 %{customdata[3]}<br>Change %{y:+.2f} pp (%{customdata[4]})<br>Difference from expected %{customdata[5]}<extra></extra>",
  }, growthLine(points,series.outcomes.change.models.unadjusted,"Unadjusted fit",theme.blue)];
  chart("growth-scatter",rows,{margin:growthMargins,xaxis:growthXAxis,legend:growthLegend,showlegend:true,
    yaxis:{title:{text:"Participation change (pp)"}, gridcolor:theme.grid, zeroline:false, automargin:true},
    shapes:[{type:"line",xref:"paper",x0:0,x1:1,y0:0,y1:0,layer:"below",line:{color:theme.muted,width:1,dash:"dash"}}],
    uirevision:$("growth-series").value,
  }).then(() => {
    const node = $("growth-scatter");
    if (node.dataset.bound) return;
    node.on("plotly_click", event => {
      const fips = event.points[0]?.customdata?.[0];
      if (state.data.counties[fips]) chooseCounty(fips);
    });
    node.dataset.bound = "true";
  });
}

function renderGrowth() {
  const data = state.data.participation_growth;
  const s = selectedGrowth(), change = s.outcomes.change, adjusted = change.models.adjusted;
  const isHouse = $("growth-series").value === "house";
  const {lower,higher,gap} = s.groups, delta = gap.change;
  const gapDescription = `${pp(gap["2022"].difference_pp)} → ${pp(gap["2026"].difference_pp)}`;
  const points = youthPoints(s);
  $("growth-subtitle").textContent = isHouse
    ? `Did House voting grow more in counties with larger shares of young adults? A 2022–2026 comparison across all ${n(s.county_count)} Mississippi counties.`
    : `Recorded voter participation on the December 2026 roster. A 2022–2026 comparison across ${n(s.county_count)} Mississippi counties.`;
  facts("growth-cards", [
    ["Growth correlation", decimal(change.pearson_r)], ["Correlation p-value", pval(change.pearson_p_value)],
    ["Adjusted change slope · pp per pp", decimal(adjusted.slope_pp_per_pp)], ["Adjusted slope-change p-value",pval(adjusted.p_value)],
    ["Higher minus lower · 2022 → 2026", gapDescription], ["Difference in growth · p-value",`${pp(delta.difference_pp)} · ${pval(delta.p_value)}`],
  ]);
  const absoluteGap = year => Math.abs(gap[year].difference_pp);
  const gapDelta = absoluteGap("2022") - absoluteGap("2026");
  const gapDirection = gapDelta > 0 ? "narrowed" : gapDelta < 0 ? "widened" : "stayed the same";
  const metric = isHouse ? "House voting" : "Recorded participation";
  const groupTrend = higher.change_pp > lower.change_pp ? "grew faster in counties with the highest youth shares"
    : higher.change_pp < lower.change_pp ? "grew faster in counties with the lowest youth shares" : "grew at the same rate in both groups";
  const point = value => oneDecimal.format(Math.abs(value));
  const describeChange = value => value >= 0 ? "gained" : "lost";
  $("growth-interpretation").replaceChildren(
    element("strong", `${metric} ${groupTrend}.`),
    document.createTextNode(` The ${n(higher.count)} counties with the largest shares of citizen adults ages 18–29 ${describeChange(higher.change_pp)} `),
    element("strong", `${point(higher.change_pp)} percentage points`),
    document.createTextNode(`, compared with ${lower.change_pp < 0 ? "a loss of " : ""}`),
    element("strong", `${point(lower.change_pp)} points`),
    document.createTextNode(` in the ${n(lower.count)} counties with the smallest shares. The gap ${gapDirection} from `),
    element("strong", `${point(absoluteGap("2022"))} points in 2022 to ${point(absoluteGap("2026"))} points in 2026`),
    document.createTextNode(".")
  );
  $("growth-chart-note").textContent = isHouse
    ? "The rate uses votes for named U.S. House candidates divided by the same estimate of citizen adults in both years. Each county counts equally in these averages."
    : "The rate uses recorded voter participation on the December 2026 roster divided by the same estimate of citizen adults in both years. Each matched county counts equally in these averages.";
  const weightedGain = group => 100 * (group.cvap_weighted_2026_proportion - group.cvap_weighted_2022_proportion);
  const weightedGap = weightedGain(higher) - weightedGain(lower);
  $("growth-method-summary").textContent = `Across ${isHouse ? "all " : "the "}${n(s.county_count)} counties${isHouse ? "" : " in this view"}, youth share had ${adjusted.p_value >= .05 ? "an inconclusive relationship" : adjusted.slope_pp_per_pp > 0 ? "a positive relationship" : "a negative relationship"} with growth after accounting for county size and geography.`;
  $("growth-weighted-note").textContent = `Weighting counties by their citizen-adult populations ${Math.abs(weightedGap)<Math.abs(delta.difference_pp)?"reduces":"changes"} the difference in gains from ${point(delta.difference_pp)} to ${point(weightedGap)} points${Math.sign(weightedGap)!==Math.sign(delta.difference_pp)?", with the other group gaining more in the weighted comparison":""}.`;

  drawGrowthScatter(s);
  chart("growth-trends",[
    growthLine(points,s.outcomes["2022"].models.unadjusted,"2022 fit",theme.blue,100,"dash"),
    growthLine(points,s.outcomes["2026"].models.unadjusted,"2026 fit",theme.pink,100),
  ],{margin:growthMargins,xaxis:growthXAxis,
    yaxis:{title:{text:"Participation per fixed CVAP"},tickformat:".0%",gridcolor:theme.grid,automargin:true},legend:growthLegend,showlegend:true});
  $("growth-slope-note").textContent =
    `Both lines use the same counties and CVAP. Pearson r was ${decimal(s.outcomes["2022"].pearson_r)} in 2022 and ${decimal(s.outcomes["2026"].pearson_r)} in 2026. The paired adjusted change in slope is ${decimal(adjusted.slope_pp_per_pp)} pp per point of youth share (95% CI ${decimal(adjusted.ci95_low)} to ${decimal(adjusted.ci95_high)}).`;

  const groupLabels = ["Highest youth shares","Lowest youth shares"];
  const groupValues = [higher,lower];
  const gainLabel = row => `${row.change_pp>=0?"+":"−"}${point(row.change_pp)} pp`;
  chart("growth-bars",["2022","2026"].map((year,i) => ({
    type:"bar",name:year,x:groupLabels,
    y:groupValues.map(group => group[`mean_${year}_proportion`]),
    text:groupValues.map(group => p(group[`mean_${year}_proportion`])),textposition:"outside",cliponaxis:false,
    customdata:groupValues.map(group => group.count),marker:{color:i?theme.pink:theme.blue},
    hovertemplate:"%{x}<br>%{y:.2%} · %{customdata} counties<extra>%{fullData.name}</extra>",
  })),{barmode:"group",margin:{...growthMargins,b:55},legend:growthLegend,showlegend:true,
    xaxis:{tickmode:"array",tickvals:groupLabels,ticktext:groupLabels.map((text,i)=>`${text}<br><b>${gainLabel(groupValues[i])}</b>`)},
    yaxis:{tickformat:".0%",gridcolor:theme.grid,range:[0,1.16*Math.max(...groupValues.map(g=>Math.max(g.mean_2022_proportion,g.mean_2026_proportion)))]}});
  htmlTable("growth-group-table",["Youth share group","Counties","2022 mean","2026 mean","Change","Relative change"],[
    ["Lower",n(lower.count),p(lower.mean_2022_proportion),p(lower.mean_2026_proportion),pp(lower.change_pp),p(lower.relative_change_proportion)],
    ["Higher",n(higher.count),p(higher.mean_2022_proportion),p(higher.mean_2026_proportion),pp(higher.change_pp),p(higher.relative_change_proportion)],
  ]);
  $("growth-gap-note").textContent = `Gap change (higher minus lower) ${pp(delta.difference_pp)}. Welch 95% CI ${pp(delta.ci95_low)} to ${pp(delta.ci95_high)}, p = ${pval(delta.p_value)}. Group means give each county equal weight.`;

  const ranked = [...points].sort((a,b) => a.diagnostics.change.residual_pp - b.diagnostics.change.residual_pp);
  const flagged = new Set([...ranked.slice(0,3),...ranked.slice(-3),...ranked.filter(row=>row.diagnostics.change.outlier)]);
  htmlTable("growth-outliers",["County","Observed Δ","Expected Δ","Residual","Holm p"],ranked.filter(row=>flagged.has(row)).map(row=>[
    row.county,pp(row.change_pp),pp(row.diagnostics.change.fitted_pp),pp(row.diagnostics.change.residual_pp),pval(row.diagnostics.change.holm_p_value),
  ]));
  const outcomes = Object.entries(data.outcome_labels);
  htmlTable("growth-correlations",["Outcome","Pearson r","p-value","95% CI"], outcomes.map(([k,name])=> {
    const r=s.outcomes[k];
    return [name,decimal(r.pearson_r),pval(r.pearson_p_value),`${decimal(r.pearson_ci95_low)} to ${decimal(r.pearson_ci95_high)}`];
  }));
  htmlTable("growth-models",["Outcome","Regression","Slope (pp/pp)","95% CI","p-value","R²"], outcomes.flatMap(([k,name])=>
    Object.entries(data.model_labels).map(([m,description])=>{
      const model=s.outcomes[k].models[m];
      return [name,description,decimal(model.slope_pp_per_pp),`${decimal(model.ci95_low)} to ${decimal(model.ci95_high)}`,
        pval(model.p_value),decimal(model.r_squared)];
    })));
  $("growth-methods").replaceChildren(...Object.entries(data.methods).map(([topic, note])=>{
    const line = element("p", undefined,"fine");
    line.append(element("strong",topic+" · "),document.createTextNode(note));
    return line;
  }));
  $("growth-methods").prepend(element("p", "The election totals include voters of all ages. The 2026 ballot also included a U.S. Senate race, and House contests changed between cycles.", "fine"));
  const districts = state.data.house_midterm_comparison?.districts || {};
  htmlTable("growth-ballot",["House district","2022 party margin","2026 party margin"],Object.entries(districts).map(([k,result])=>[
    k,margin(result["2022"].republican_lead_pp),margin(result["2026"].republican_lead_pp),
  ]));
}

function renderMethods() {
  const data=state.data, geo=data.metadata.geographic_coverage;
  const byFips=ids=>ids.map(k=>data.counties[k].name).join(", ");
  const cards=[
    [geo.all_counties.county_count,"All counties","ACS demographics, registration, and official Senate results."],
    [geo.comparable.county_count,"Comparable midterm counties","2026 voter-file history unavailable in "+byFips(data.coverage.missing_2026_fips)+"."],
    [geo.screened.county_count,"Coverage-screened counties",`The ${p(data.coverage.screen_threshold_proportion)} screen also excludes ${byFips(data.coverage.below_screen_fips)}.`],
  ];
  $("coverage-grid").replaceChildren(...cards.map(([value,title,detail])=>{
    const c=element("article",undefined,"panel");c.append(element("strong",n(value)),element("h3",title),element("p",detail,"fine"));return c;
  }));
  const methods=data.sources_and_methodology.methodology.map(m=>{
    const s=element("details");s.append(element("summary",m.topic),element("p",m.text));return s;
  });
  let methodsStats=element("details");
  methodsStats.append(element("summary","Statistical model notes"),...data.statistical_findings.methodology_notes.map(x=>element("p",x)));
  $("methodology").replaceChildren(...methods,methodsStats);
  $("sources").replaceChildren(...data.sources_and_methodology.sources.flatMap(s=>{
    let url;
    try {url=new URL(s.url);} catch {return [];}
    if(url.protocol!=="https:")return [];
    const li=element("li"), a=element("a",s.label);
    a.href=url.href;a.target="_blank";a.rel="noopener noreferrer";li.append(a);return [li];
  }));
  $("dataset-version").textContent="Dataset version " + data.metadata.dataset_version;
}

function setup() {
  const counties=Object.values(state.data.counties).map(c=>[c.fips,c.name+" County"]).sort((a,b)=>a[1].localeCompare(b[1]));
  options($("county-select"),[["","Select a county"],...counties],state.county);
  options($("metric"),Object.entries(metrics).filter(([k])=>
    (k!=="house_swing"||state.data.house_midterm_comparison) && (k!=="paired_growth"||state.data.participation_growth)
  ).map(([k,v])=>[k,v.label]),state.metric);
  setupGrowth();
  setupHouseSwing();
  const groups=state.data.metadata.geographic_coverage;
  options($("participation-group"),[
    ["comparable",`Comparable ${groups.comparable.county_count} counties`],
    ["screened",`Screened ${groups.screened.county_count} counties`],
    ["all_counties",`All ${groups.all_counties.county_count} counties`],["county","Selected county"],
  ],"comparable");
  const models=state.data.statistical_findings.models;
  options($("model"),models.map((m,i)=>[String(i),m.outcome]),String(Math.max(0,models.findIndex(m=>m.outcome.startsWith("2026 official")))));
  $("metric").onchange=()=>{state.metric=$("metric").value;state.sort="measure";state.ascending=false;state.page=0;drawMap();renderCountyTable();};
  $("county-select").onchange=()=>chooseCounty($("county-select").value);
  $("reset-map").onclick=()=>{state.mapVersion++;drawMap();};
  $("county-search").oninput=()=>{state.page=0;renderCountyTable();};
  $("prev-page").onclick=()=>{state.page--;renderCountyTable();};
  $("next-page").onclick=()=>{state.page++;renderCountyTable();};
  $("participation-group").onchange=renderParticipation;
  $("chamber").onchange=()=>renderDistricts(true);
  $("district").onchange=()=>renderDistricts();
  $("race-election").onchange=()=>renderContests(true);
  $("race-contest").onchange=()=>renderContests();
  $("model").onchange=renderStatistics;
  const harrison=$("harrison");
  harrison.dataset.rendered="";
  harrison.ontoggle=()=>{
    if(harrison.open&&!harrison.dataset.rendered) {
      renderHarrison();
      harrison.dataset.rendered="true";
    }
  };
}

async function start() {
  $("load-error").hidden=true;
  $("dashboard").hidden=true;
  $("load-state").hidden=false;
  $("load-state").textContent="Loading dashboard data…";
  try {
    if(!window.Plotly) throw new Error("The local Plotly bundle could not be loaded.");
    const [{data,source},geojson]=await Promise.all([loadDataset(),loadBoundaries()]);
    state.data=data;state.geojson=plotlyBoundaries(geojson);
    setup();
    showDates(data.metadata);
    $("dashboard").hidden=false;
    renderKpis();renderStatewideHouse();renderSnapshotDelta();renderCounty();renderCountyTable();renderParticipation();renderRegistration();renderDistricts(true);renderStatistics();renderMethods();
    if(selectedGrowth()) renderGrowth();
    renderHouseSwing();
    await drawMap();
    if(location.hash==="#harrison") {
      chooseCounty(data.harrison_election_results.county_fips);
      $("harrison").open=true;
      $("harrison").scrollIntoView();
    }
    $("load-state").hidden=source!=="static_fallback";
    if(source==="static_fallback") $("load-state").textContent="The API could not be used. The validated static dataset is shown.";
  } catch(err) {
    $("dashboard").hidden=true;
    $("reporting-dates").hidden=true;
    $("load-state").hidden=true;
    $("load-error-message").textContent=`Dashboard could not load. ${err.message} Serve the repository over HTTP and check that its data and assets are available.`;
    $("load-error").hidden=false;
  }
}
$("retry").onclick=start;
start();
