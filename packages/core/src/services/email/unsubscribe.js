/* global AbortSignal */
// Leaving mailing lists. Every address here was written by whoever sent the
// mail, so: nothing happens without the caller's yes, a page is never opened,
// and a request goes only to a public host over https.

const dns = require("dns");
const https = require("https");
const net = require("net");

const { _isTestMode } = require("../env");
const { showEmailsResolved } = require("./show");
const { sendEmail } = require("./send");

const TIMEOUT_MS = 15_000;
const ONE_CLICK_BODY = "List-Unsubscribe=One-Click";

const _private = new net.BlockList();
for (const [ip, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["224.0.0.0", 3]]) _private.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]]) _private.addSubnet(ip, bits, "ipv6");

// 198.18.0.0/15 is left alone: proxies hand it out as a stand-in for public hosts.
function _isPrivate(ip) {
  return _private.check(ip, net.isIP(ip) === 6 ? "ipv6" : "ipv4");
}

// Checked at the moment of connecting, so a name cannot change in between.
function _publicLookup(host, options, done) {
  dns.lookup(host, { ...options, all: true }, (err, list) => {
    if (err) return done(err);
    if (!list.length || list.some((a) => _isPrivate(a.address))) return done(new Error("not a public address"));
    return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
  });
}

function _postOneClick(target) {
  return new Promise((resolve) => {
    const url = new URL(target);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || url.port || url.username || url.password || (net.isIP(host) && _isPrivate(host))) {
      resolve({ ok: false, error: "not a public https address" });
      return;
    }
    if (_isTestMode()) { resolve({ ok: true, status: 200 }); return; }
    const req = https.request(url, {
      method: "POST",
      lookup: _publicLookup,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "content-type": "application/x-www-form-urlencoded", "content-length": ONE_CLICK_BODY.length, "user-agent": "mail-client" },
    }, (res) => {
      res.on("error", () => { /* the status is all that counts */ });
      res.destroy();
      const status = res.statusCode;
      // A redirect is not followed: the standard forbids it, and it may lead anywhere.
      resolve(status >= 200 && status < 300 ? { ok: true, status } : { ok: false, status, error: `the sender's server answered ${status}` });
    });
    req.on("error", (e) => resolve({ ok: false, error: e && e.name === "AbortError" ? "no answer in time" : (e && e.message) || "request failed" }));
    req.end(ONE_CLICK_BODY);
  });
}

function _parseMailto(mailto) {
  const m = /^mailto:([^?]+)(?:\?(.*))?$/i.exec(String(mailto || ""));
  if (!m) return null;
  try {
    const to = decodeURIComponent(m[1]).trim();
    // One plain address: more, or a header smuggled in, is not a way to leave a list.
    if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+$/.test(to)) return null;
    const fields = {};
    for (const pair of (m[2] || "").replace(/&amp;/g, "&").split("&")) {
      const at = pair.indexOf("=");
      if (at > 0) fields[pair.slice(0, at).toLowerCase()] = decodeURIComponent(pair.slice(at + 1));
    }
    const subject = String(fields.subject || "").replace(/\s+/g, " ").trim().slice(0, 500);
    return { to, subject: subject || "unsubscribe", body: String(fields.body || "").slice(0, 2000) };
  } catch {
    return null;
  }
}

// How one message says its list can be left: at once, by a mail, or only on a page.
function _wayOut(e) {
  const h = e.list_unsubscribe;
  if (h && h.one_click) return { method: "one_click", target: h.http };
  const mail = h && _parseMailto(h.mailto);
  if (mail) return { method: "mail", target: mail.to, mail };
  if (h && h.http) return { method: "web", target: h.http };
  if (e.unsubscribe_links) return { method: "web", target: e.unsubscribe_links[0], from_body: true };
  return { method: "none", target: "" };
}

// refs: [{ id, folder }] of one account. status: would | done | failed | open_page | none.
async function unsubscribe({ refs = [], account_id = "", dry_run = true } = {}) {
  const shown = await showEmailsResolved({ refs, account_id, include_html: false, body_max_len: 1 });
  if (!Array.isArray(shown.emails)) return shown;
  const did = new Map();
  const results = [];
  for (const e of shown.emails) {
    const { mail, ...way } = _wayOut(e);
    const row = { id: e.id, gid: e.gid, from: e.from, subject: e.subject, ...way };
    results.push(row);
    if (way.method === "none") { row.status = "none"; continue; }
    if (way.method === "web") { row.status = "open_page"; continue; }
    if (dry_run) { row.status = "would"; if (mail) Object.assign(row, { mail_subject: mail.subject, ...(mail.body ? { mail_body: mail.body } : {}) }); continue; }
    // Several mails of one list: it is told once.
    const key = `${way.method} ${way.target} ${mail ? mail.subject + mail.body : ""}`;
    if (!did.has(key)) {
      const r = mail ? await sendEmail({ ...mail, account_id: shown.account_id }) : await _postOneClick(way.target);
      did.set(key, r.ok || r.success ? { status: "done" } : { status: "failed", error: r.error || "failed" });
    }
    Object.assign(row, did.get(key));
  }
  const failed = results.filter((r) => r.status === "failed");
  return {
    success: failed.length === 0 && shown.failed_ids.length === 0,
    ...(failed.length ? { error: `${failed.length} could not be unsubscribed: ${failed[0].error}` } : shown.failed_ids.length ? { error: `Email not found: ${shown.failed_ids.map((f) => f.id).join(", ")}` } : {}),
    dry_run: Boolean(dry_run),
    results,
    failed_ids: shown.failed_ids,
    account_id: shown.account_id,
    ...(results.some((r) => r.status === "would") ? { note: "Unsubscribing tells the sender that this address is read. Do it for lists the user signed up for; for spam, move the mail to junk instead." } : {}),
    ...(results.some((r) => r.status === "open_page") ? { page_note: "open_page: only a web page is offered. It is not opened here; give the user the link." } : {}),
  };
}

module.exports = { unsubscribe, _postOneClick, _publicLookup, _parseMailto, _isPrivate, _wayOut };
