/**
 * ISP Registrations - the school's registration inbox, replacing JotForm.
 *
 * Deployed as a web app (execute as the deploying account, access: anyone).
 * The ispmd.org Pages Function (site/functions/api/enroll.ts) POSTs each
 * registration here as JSON with a shared token. This script:
 *
 *   1. appends one row per child to the "Registrations" tab of the Google
 *      Sheet "ISP Registrations 2026-27" (created on first use in FOLDER_ID,
 *      its id is kept in Script Properties);
 *   2. emails the registration to the school (NOTIFY_TO), reply-to the parent.
 *
 * Idempotent per registration id: a retried delivery of an id already in the
 * sheet is acknowledged without adding rows or sending a second email, so the
 * Pages Function can safely retry.
 *
 * Configuration lives in Config.gs (not committed): TOKEN, NOTIFY_TO,
 * FOLDER_ID. The Sheet lives in the deploying account's Drive and is shared
 * with info@ispmd.org as editor.
 */

var SHEET_TITLE = 'ISP Registrations 2026-27';
var TAB = 'Registrations';

var COLUMNS = [
  'Submitted', 'Registration #', 'Student #', 'Student first name', 'Student last name', 'Gender',
  'Date of birth', 'Program', 'Quran reading (Arabic)', 'Health / learning needs',
  'Parent first name', 'Parent last name', 'Parent email', 'Parent mobile', 'Parent WhatsApp group',
  'Parent home phone', 'Street address', 'City', 'State', 'ZIP',
  'Parent 2 first name', 'Parent 2 last name', 'Parent 2 email', 'Parent 2 mobile', 'Parent 2 WhatsApp group',
  'Parent 2 home phone', 'Parent 2 street', 'Parent 2 city', 'Parent 2 state', 'Parent 2 ZIP',
  'Emergency contact', 'Emergency phone', 'Emergency email',
  'Talents to share', 'Agrees to mission provisions', 'Insurance acknowledged',
  'Registration fee', 'Donation', 'Total due', 'Payment received (staff)'
];

var FEES = { one: 'For one student ($60)', family: 'For 2 or more students ($100)', none: 'Prefer not to pay' };

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.token !== TOKEN) return reply_({ ok: false, error: 'unauthorized' });
    var r = body.registration;
    if (!body.id || !r || !r.children || !r.children.length) return reply_({ ok: false, error: 'bad-request' });

    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      var sheet = sheet_();
      if (alreadyRecorded_(sheet, body.id)) return reply_({ ok: true, duplicate: true, sheetUrl: sheet.getParent().getUrl() });
      var rows = r.children.map(function (c, i) { return row_(body, r, c, i + 1); });
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, COLUMNS.length).setValues(rows);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    notify_(body, r, sheet_().getParent().getUrl());
    return reply_({ ok: true, sheetUrl: sheet_().getParent().getUrl() });
  } catch (err) {
    return reply_({ ok: false, error: String(err && err.message || err) });
  }
}

/**
 * Health check: GET returns ok, how many notification emails this script has
 * sent (MailApp keeps no Sent copy, so this counter is the record that they
 * go out), and the account's remaining MailApp quota. The quota is a rolling
 * 24-hour window shared with anything else the account sends through Apps
 * Script, so it is a ceiling to watch, not a count of registrations.
 */
function doGet() {
  var props = PropertiesService.getScriptProperties();
  return reply_({
    ok: true,
    service: 'isp-registrations',
    emailQuotaRemaining: MailApp.getRemainingDailyQuota(),
    notificationsSent: Number(props.getProperty('NOTIFICATIONS_SENT') || 0),
  });
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** The Registrations tab, creating the spreadsheet in FOLDER_ID on first use. */
function sheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID');
  var ss;
  if (id) {
    ss = SpreadsheetApp.openById(id);
  } else {
    ss = SpreadsheetApp.create(SHEET_TITLE);
    DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(FOLDER_ID));
    props.setProperty('SHEET_ID', ss.getId());
  }
  var sh = ss.getSheetByName(TAB);
  if (!sh) {
    sh = ss.getSheets()[0];
    sh.setName(TAB);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setFrozenColumns(5);
  }
  return sh;
}

function alreadyRecorded_(sheet, id) {
  var last = sheet.getLastRow();
  if (last < 2) return false;
  var ids = sheet.getRange(2, 2, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (ids[i][0] === id) return true;
  return false;
}

function yn_(b) { return b ? 'Yes' : 'No'; }
function s_(v) { return v == null ? '' : String(v); }

function row_(body, r, c, n) {
  var p = r.parent || {}, a = r.address || {}, q = r.parent2 || {}, qa = q.address || {}, ec = r.emergency || {};
  var amounts = { one: 60, family: 100, none: 0 };
  var total = (amounts[r.fee] || 0) + (Number(r.donation) || 0);
  return [
    new Date(body.createdAt || Date.now()), body.id, n, s_(c.first), s_(c.last), s_(c.gender),
    s_(c.dob), s_(c.program), s_(c.reading), s_(c.health),
    s_(p.first), s_(p.last), s_(p.email), s_(p.mobile), p.mobile ? (p.whatsapp ? 'Yes' : 'Not now') : '',
    s_(p.home), s_(a.street), s_(a.city), s_(a.state), s_(a.zip),
    s_(q.first), s_(q.last), s_(q.email), s_(q.mobile), q.mobile ? (q.whatsapp ? 'Yes' : 'Not now') : '',
    s_(q.home), s_(qa.street), s_(qa.city), s_(qa.state), s_(qa.zip),
    s_(ec.name), s_(ec.phone), s_(ec.email),
    s_(r.talents), yn_(r.mission), yn_(r.insurance),
    FEES[r.fee] || s_(r.fee), Number(r.donation) || 0, total, ''
  ];
}

function esc_(v) {
  return s_(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function notify_(body, r, sheetUrl) {
  var p = r.parent || {}, a = r.address || {}, q = r.parent2 || {}, ec = r.emergency || {};
  var n = r.children.length;
  var amounts = { one: 60, family: 100, none: 0 };
  var total = (amounts[r.fee] || 0) + (Number(r.donation) || 0);
  var subject = 'New ISP registration: ' + s_(p.first) + ' ' + s_(p.last) + ' (' + n + (n === 1 ? ' student' : ' students') + ') ' + body.id;

  var line = function (k, v) { return v ? '<tr><td style="padding:2px 12px 2px 0;color:#55665B">' + esc_(k) + '</td><td>' + esc_(v) + '</td></tr>' : ''; };
  var html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#17301F">' +
    '<p>A new registration came in through ispmd.org. Registration number <b>' + esc_(body.id) + '</b>.</p>' +
    '<h3 style="margin:16px 0 4px">Family</h3><table>' +
    line('Parent', s_(p.first) + ' ' + s_(p.last)) + line('Email', p.email) + line('Mobile', p.mobile) +
    line('WhatsApp group', p.whatsapp ? 'Yes' : 'Not now') + line('Home phone', p.home) +
    line('Address', [a.street, a.city, a.state, a.zip].filter(Boolean).join(', ')) +
    (q.first || q.last || q.email ? line('Parent 2', s_(q.first) + ' ' + s_(q.last)) + line('Parent 2 email', q.email) + line('Parent 2 mobile', q.mobile) : '') +
    line('Emergency contact', ec.name) + line('Emergency phone', ec.phone) + line('Emergency email', ec.email) +
    '</table>';
  r.children.forEach(function (c, i) {
    html += '<h3 style="margin:16px 0 4px">Student ' + (i + 1) + ': ' + esc_(c.first) + ' ' + esc_(c.last) + '</h3><table>' +
      line('Gender', c.gender) + line('Date of birth', c.dob) + line('Program', c.program) +
      line('Quran reading', c.reading) + line('Health / learning needs', c.health) + '</table>';
  });
  html += '<h3 style="margin:16px 0 4px">Agreements and tuition</h3><table>' +
    line('Mission provisions', r.mission ? 'Agreed' : 'Not ticked') + line('Insurance statement', r.insurance ? 'Acknowledged' : 'No') +
    line('Registration fee', FEES[r.fee] || r.fee) + line('Donation', r.donation ? '$' + r.donation : '') +
    line('Total due', '$' + total) + line('Talents to share', r.talents) + '</table>' +
    '<p style="margin-top:16px">All registrations: <a href="' + sheetUrl + '">' + SHEET_TITLE + '</a>. ' +
    (total > 0 ? 'The parent was sent to PayPal for $' + total + '; check PayPal for the payment marked ' + esc_(body.id) + '.' : 'No payment is due.') + '</p></div>';

  var props = PropertiesService.getScriptProperties();
  props.setProperty('NOTIFICATIONS_SENT', String(Number(props.getProperty('NOTIFICATIONS_SENT') || 0) + 1));
  MailApp.sendEmail({
    to: NOTIFY_TO,
    replyTo: s_(p.email),
    subject: subject,
    htmlBody: html,
    name: 'ISP Registrations',
  });
}
