/**
 * Cave Springs — Ad Audience and Ad Spend (Google Ads script)
 *
 * Paste this into Google Ads: Tools → Bulk actions → Scripts → + (new script).
 *
 * What it does:
 *   - READS reports from Google Ads. It never changes campaigns, budgets, bids, ads or tracking.
 *   - WRITES only to these tabs of the dashboard sheet:
 *       AD_AUDIENCE_CLEAN  (Ad Audience page)
 *       AD_SPEND_AUTO, AD_KEYWORDS_AUTO, AD_DAILY_AUTO, AD_NETWORK_AUTO, AD_BRAND_AUTO  (spend for the Paid Ads page)
 *     Each run rebuilds those tabs from scratch, for every billing cycle from FIRST_CYCLE to today.
 *     It never touches AD_SPEND_CLEAN, AD_KEYWORDS_CLEAN or AD_DAILY_CLEAN (the imported spend).
 *   - Billing cycles run from the 15th through the 14th of the next month, the same as the dashboard.
 *     The cycle still running is filled through today.
 *
 * Location (city and state) is where the people who saw the ads were.
 * Run it any time with the Run button; schedule it daily to keep the dashboard fresh.
 * If any report fails, nothing is written and the tab keeps what it had.
 * Audience and spend are separate: if one fails, the other is still written.
 * Spend stops at yesterday, so a day's spend is only saved once the day is over.
 */

var SHEET_ID    = '18Jn8voijFQHCLfZn6xwrkqjvDhTO2E3A5tVshtGRRyc';
var TAB         = 'AD_AUDIENCE_CLEAN';
var CYCLE_DAY   = 15;
var FIRST_CYCLE = '2026-05-15';
var HEADER = ['Cycle', 'CycleStart', 'Report', 'Group', 'Item', 'Impressions', 'Clicks', 'Cost', 'Conversions', 'ImportedOn', 'DataThrough'];

var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Google's codes → the names the dashboard shows
var AGE = { AGE_RANGE_18_24: '18-24', AGE_RANGE_25_34: '25-34', AGE_RANGE_35_44: '35-44', AGE_RANGE_45_54: '45-54',
            AGE_RANGE_55_64: '55-64', AGE_RANGE_65_UP: '65+', AGE_RANGE_UNDETERMINED: 'Unknown' };
var GENDER = { FEMALE: 'Female', MALE: 'Male', UNDETERMINED: 'Unknown' };
var DEVICE = { MOBILE: 'Mobile phones', DESKTOP: 'Computers', TABLET: 'Tablets', CONNECTED_TV: 'TV screens', OTHER: 'Other' };
var NETWORK = { SEARCH: 'Google search', SEARCH_PARTNERS: 'Search partners', CONTENT: 'Display network', YOUTUBE: 'YouTube',
                YOUTUBE_SEARCH: 'YouTube', YOUTUBE_WATCH: 'YouTube', GOOGLE_TV: 'Google TV', MIXED: 'Cross-network' };
var MATCH = { BROAD: 'Broad', PHRASE: 'Phrase', EXACT: 'Exact' };
var DAY = { MONDAY: 'Monday', TUESDAY: 'Tuesday', WEDNESDAY: 'Wednesday', THURSDAY: 'Thursday', FRIDAY: 'Friday',
            SATURDAY: 'Saturday', SUNDAY: 'Sunday' };

function main() {
  var failed = [];
  try { audience(); } catch (e) { failed.push('Audience: ' + (e && e.message || e)); }
  try { spend(); } catch (e) { failed.push('Spend: ' + (e && e.message || e)); }
  if (failed.length) throw new Error(failed.join(' | '));
}

function audience() {
  var tz = AdsApp.currentAccount().getTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var stamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');

  // Build every row first; write only if all reports came back.
  var rows = [HEADER];
  var geoProblem = '';
  cycles(today).forEach(function (c) {
    var add = function (report, group, item, m) {
      rows.push([c.label, c.start, report, group || '', item, m.impressions, m.clicks, m.cost, m.conversions, stamp, c.through]);
    };
    var range = " WHERE segments.date BETWEEN '" + c.start + "' AND '" + c.through + "'";

    collect('SELECT ad_group_criterion.age_range.type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM age_range_view' + range,
      function (r) { return ['', name(AGE, r.adGroupCriterion.ageRange.type)]; }).forEach(function (x) { add('age', x.group, x.item, x.m); });

    collect('SELECT ad_group_criterion.gender.type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM gender_view' + range,
      function (r) { return ['', name(GENDER, r.adGroupCriterion.gender.type)]; }).forEach(function (x) { add('gender', x.group, x.item, x.m); });

    collect('SELECT segments.device, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign' + range,
      function (r) { return ['', name(DEVICE, r.segments.device)]; }).forEach(function (x) { add('device', x.group, x.item, x.m); });

    collect('SELECT segments.day_of_week, metrics.impressions FROM campaign' + range,
      function (r) { return ['', name(DAY, r.segments.dayOfWeek)]; }).forEach(function (x) { add('day', x.group, x.item, x.m); });

    collect('SELECT segments.hour, metrics.impressions FROM campaign' + range,
      function (r) { return ['', hourName(r.segments.hour)]; }).forEach(function (x) { add('hour', x.group, x.item, x.m); });

    collect('SELECT segments.day_of_week, segments.hour, metrics.impressions FROM campaign' + range,
      function (r) { return [name(DAY, r.segments.dayOfWeek), hourName(r.segments.hour)]; }).forEach(function (x) { add('day_hour', x.group, x.item, x.m); });

    collect('SELECT segments.ad_network_type, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign' + range,
      function (r) { return ['', name(NETWORK, r.segments.adNetworkType)]; }).forEach(function (x) { add('network', x.group, x.item, x.m); });

    collect('SELECT search_term_view.search_term, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM search_term_view' + range,
      function (r) { return ['', String(r.searchTermView.searchTerm || '').toLowerCase()]; }).forEach(function (x) { add('search', x.group, x.item, x.m); });

    // Where people were (their physical location). Kept separate: if Google refuses these
    // reports, the log says so and every other report above is still written.
    try {
      var cities = geo('city', range), states = geo('state', range);   // both first, so a cycle never gets only half
      cities.forEach(function (x) { add('city', '', x.item, x.m); });
      states.forEach(function (x) { add('state', '', x.item, x.m); });
    } catch (e) {
      geoProblem = String(e && e.message || e);
    }
  });
  if (geoProblem) Logger.log('Location reports skipped: ' + geoProblem);

  var ss = retry('Opening the sheet', function () { return SpreadsheetApp.openById(SHEET_ID); });
  writeTab(ss, TAB, rows);
  Logger.log('Wrote ' + (rows.length - 1) + ' rows to ' + TAB + ' for ' + cycles(today).length + ' cycles.');
}

// Every cycle from FIRST_CYCLE through the one running today. Dates as yyyy-MM-dd text.
// Spend per campaign and per search keyword for each cycle, plus spend per day.
// Same columns as the tabs the Paid Ads import fills, so the page reads them the same way.
var SPEND_TAB = 'AD_SPEND_AUTO', KW_TAB = 'AD_KEYWORDS_AUTO', DAILY_TAB = 'AD_DAILY_AUTO';
var SPEND_HEADER = ['Cycle', 'CycleStart', 'Campaign', 'Cost', 'Impressions', 'Clicks', 'Conversions', 'ConvValue', 'PhoneCalls', 'ImportedOn', 'DataThrough', 'Adjustment'];
var KW_HEADER = ['Cycle', 'CycleStart', 'Keyword', 'Cost', 'Clicks', 'ImportedOn', 'Campaign', 'MatchType'];
var DAILY_HEADER = ['Date', 'Cost', 'ImportedOn'];
// Where each campaign's spend ran (Google search, Search partners, Display network, YouTube...), per cycle.
var NET_TAB = 'AD_NETWORK_AUTO';
var NET_HEADER = ['Cycle', 'CycleStart', 'Campaign', 'Network', 'Cost', 'Clicks', 'Impressions', 'ImportedOn'];
// Spend on searches that contain the resort's name, per campaign and cycle. Same words the Paid Ads page looks for.
var BRAND = 'cave springs';
var BRAND_TAB = 'AD_BRAND_AUTO';
var BRAND_HEADER = ['Cycle', 'CycleStart', 'Campaign', 'Cost', 'Clicks', 'Impressions', 'ImportedOn'];

function spend() {
  var tz = AdsApp.currentAccount().getTimeZone();
  var now = new Date();
  var stamp = Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm');
  var t = Utilities.formatDate(now, tz, 'yyyy-MM-dd').split('-');
  var yesterday = iso(Number(t[0]), Number(t[1]) - 1, Number(t[2]) - 1);

  var spendRows = [SPEND_HEADER], kwRows = [KW_HEADER], dailyRows = [DAILY_HEADER];
  var netRows = [NET_HEADER], netProblem = '';
  var brandRows = [BRAND_HEADER], brandProblem = '';
  var list = cycles(yesterday);
  list.forEach(function (c) {
    var range = " WHERE segments.date BETWEEN '" + c.start + "' AND '" + c.through + "'";
    collect('SELECT campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign' + range,
      function (r) { return ['', r.campaign.name]; }).forEach(function (x) {
        spendRows.push([c.label, c.start, x.item, x.m.cost || 0, x.m.impressions, x.m.clicks, x.m.conversions, '', '', stamp, c.through, '']);
      });
    // One row per keyword, campaign and match type (the same keyword can sit in several campaigns).
    collect('SELECT campaign.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, metrics.clicks, metrics.cost_micros FROM keyword_view' + range,
      function (r) { return [r.campaign.name + '\u0002' + name(MATCH, r.adGroupCriterion.keyword.matchType), r.adGroupCriterion.keyword.text]; }).forEach(function (x) {
        var g = x.group.split('\u0002');
        kwRows.push([c.label, c.start, x.item, x.m.cost || 0, x.m.clicks || 0, stamp, g[0], g[1] || '']);
      });
    // Kept separate: if Google refuses this report, the log says so and the three spend tabs are still written.
    try {
      collect('SELECT campaign.name, segments.ad_network_type, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign' + range,
        function (r) { return [r.campaign.name, name(NETWORK, r.segments.adNetworkType)]; }).forEach(function (x) {
          netRows.push([c.label, c.start, x.group, x.item, x.m.cost || 0, x.m.clicks || 0, x.m.impressions || 0, stamp]);
        });
    } catch (e) {
      netProblem = String(e && e.message || e);
    }
    // Same: kept separate from the three spend tabs.
    try {
      collect('SELECT campaign.name, search_term_view.search_term, metrics.impressions, metrics.clicks, metrics.cost_micros FROM search_term_view' + range,
        function (r) {
          var t = String(r.searchTermView.searchTerm || '').toLowerCase().replace(/\s+/g, ' ');
          return ['', t.indexOf(BRAND) !== -1 ? r.campaign.name : ''];   // other searches are skipped
        }).forEach(function (x) {
          brandRows.push([c.label, c.start, x.item, x.m.cost || 0, x.m.clicks || 0, x.m.impressions || 0, stamp]);
        });
    } catch (e) {
      brandProblem = String(e && e.message || e);
    }
  });
  if (list.length) {
    collect("SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '" + FIRST_CYCLE + "' AND '" + yesterday + "'",
      function (r) { return ['', r.segments.date]; }).forEach(function (x) { dailyRows.push([x.item, x.m.cost || 0, stamp]); });
    dailyRows = [DAILY_HEADER].concat(dailyRows.slice(1).sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }));
  }

  // All three reports are in hand; now write them.
  var ss = retry('Opening the sheet', function () { return SpreadsheetApp.openById(SHEET_ID); });
  writeTab(ss, SPEND_TAB, spendRows);
  writeTab(ss, KW_TAB, kwRows);
  writeTab(ss, DAILY_TAB, dailyRows);
  if (netProblem) Logger.log('Spend by network skipped: ' + netProblem);
  else { writeTab(ss, NET_TAB, netRows); Logger.log('Spend by network: wrote ' + (netRows.length - 1) + ' rows.'); }
  if (brandProblem) Logger.log('Spend on "' + BRAND + '" searches skipped: ' + brandProblem);
  else { writeTab(ss, BRAND_TAB, brandRows); Logger.log('Spend on "' + BRAND + '" searches: wrote ' + (brandRows.length - 1) + ' rows.'); }
  Logger.log('Spend: wrote ' + (spendRows.length - 1) + ' campaign rows, ' + (kwRows.length - 1) + ' keyword rows and ' +
             (dailyRows.length - 1) + ' days, through ' + yesterday + '.');
}

// Google Sheets sometimes times out. Try up to 3 times, waiting a little longer each time.
function retry(what, fn) {
  var last;
  for (var i = 0; i < 3; i++) {
    try { return fn(); } catch (e) {
      last = e;
      Logger.log(what + ': try ' + (i + 1) + ' of 3 failed (' + (e && e.message || e) + ')');
      if (i < 2) Utilities.sleep(10000 * (i + 1));
    }
  }
  throw last;
}

// Writes the new rows over the old ones first, then clears whatever is left over from a longer earlier run.
// The tab is never emptied first, so a failure part-way leaves data in it, not a blank tab.
function writeTab(ss, name, rows) {
  retry('Writing ' + name, function () {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var nR = rows.length, nC = rows[0].length;
    var r = sh.getRange(1, 1, nR, nC);
    r.setNumberFormat('@');          // keep dates and numbers exactly as written (no auto-formatting)
    r.setValues(rows);
    var lastR = sh.getLastRow(), lastC = sh.getLastColumn();
    if (lastR > nR) sh.getRange(nR + 1, 1, lastR - nR, Math.max(lastC, nC)).clearContent();
    if (lastC > nC) sh.getRange(1, nC + 1, nR, lastC - nC).clearContent();
  });
}

function cycles(today) {
  var out = [];
  var p = FIRST_CYCLE.split('-');
  var y = Number(p[0]), m = Number(p[1]) - 1;
  while (true) {
    var start = iso(y, m, CYCLE_DAY);
    if (start > today) break;
    var lastD = new Date(y, m + 1, CYCLE_DAY - 1);
    var last = iso(lastD.getFullYear(), lastD.getMonth(), lastD.getDate());
    out.push({
      start: start,
      through: last < today ? last : today,
      label: MON[m] + ' ' + CYCLE_DAY + ' – ' + MON[lastD.getMonth()] + ' ' + lastD.getDate() + ', ' + lastD.getFullYear()
    });
    m++; if (m > 11) { m = 0; y++; }
  }
  return out;
}

// Runs one report and adds up the rows that share the same name (e.g. all campaigns' Mobile phones).
function collect(query, keyOf) {
  var by = {}, order = [];
  var it = AdsApp.search(query);
  while (it.hasNext()) {
    var r = it.next();
    var k = keyOf(r);
    if (!k[1]) continue;
    var id = k[0] + '\u0001' + k[1];
    if (!by[id]) { by[id] = { group: k[0], item: k[1], m: { impressions: '', clicks: '', cost: '', conversions: '' } }; order.push(id); }
    var m = by[id].m, x = r.metrics || {};
    if (x.impressions != null) m.impressions = (Number(m.impressions) || 0) + Number(x.impressions);
    if (x.clicks != null) m.clicks = (Number(m.clicks) || 0) + Number(x.clicks);
    if (x.costMicros != null) m.cost = Math.round(((Number(m.cost) || 0) + Number(x.costMicros) / 1e6) * 100) / 100;
    if (x.conversions != null) m.conversions = Math.round(((Number(m.conversions) || 0) + Number(x.conversions)) * 100) / 100;
  }
  return order.map(function (id) { return by[id]; });
}

// Location report for one cycle: 'city' or 'state'. Google returns location codes; their names are looked up after.
var STATE_FIELD = null;   // 'geo_target_state', or 'geo_target_region' if this account's API version has no state field
function geo(level, range) {
  var fields = level === 'city' ? ['geo_target_city'] : (STATE_FIELD ? [STATE_FIELD] : ['geo_target_state', 'geo_target_region']);
  var last;
  for (var i = 0; i < fields.length; i++) {
    var fld = fields[i], key = fld.replace(/_([a-z])/g, function (a, c) { return c.toUpperCase(); });
    try {
      var rows = collect('SELECT segments.' + fld + ', metrics.impressions, metrics.clicks, metrics.cost_micros FROM user_location_view' + range,
        function (r) { return ['', r.segments && r.segments[key] || '']; });
      if (level === 'state') STATE_FIELD = fld;
      var names = geoNames(rows.map(function (x) { return x.item; }), level);
      return rows.map(function (x) { return { item: names[x.item] || 'Unknown', m: x.m }; });
    } catch (e) { last = e; }
  }
  throw last;
}
// geoTargetConstants/1014221 → 'Redding, California' (city) or 'California' (state). Remembered between cycles.
var GEO_NAMES = {};
function geoNames(ids, level) {
  var need = ids.filter(function (id) { return id && !(id in GEO_NAMES); });
  for (var i = 0; i < need.length; i += 200) {
    var list = need.slice(i, i + 200).map(function (id) { return "'" + id + "'"; }).join(',');
    var it = AdsApp.search('SELECT geo_target_constant.resource_name, geo_target_constant.name, geo_target_constant.canonical_name FROM geo_target_constant WHERE geo_target_constant.resource_name IN (' + list + ')');
    while (it.hasNext()) {
      var g = it.next().geoTargetConstant;
      var parts = String(g.canonicalName || g.name || '').split(',');
      if (parts.length > 1) parts.pop();               // drop the country
      GEO_NAMES[g.resourceName] = { city: parts.join(', '), state: g.name };
    }
  }
  var out = {};
  ids.forEach(function (id) { var n = GEO_NAMES[id]; if (n) out[id] = level === 'city' ? n.city : n.state; });
  return out;
}

function name(map, code) { return map[code] || (code ? String(code).charAt(0) + String(code).slice(1).toLowerCase().replace(/_/g, ' ') : ''); }
function hourName(h) { h = Number(h); return (h % 12 === 0 ? 12 : h % 12) + (h < 12 ? ' AM' : ' PM'); }
function iso(y, m, d) { var t = new Date(y, m, d); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); }
