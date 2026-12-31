// Who writes how much: counts per sender over a whole folder, from envelopes only.

const accounts = require("../accounts");
const { withImapClient } = require("../imap");
const { formatDateTime } = require("../format");
const { _parseDateInput } = require("./dates");
const { _normalizeFolder, _gid, _uidSetString, _uidsSortedDesc, _mapLimit, ACCOUNT_CONCURRENCY } = require("./internals");

const AT_ONCE = 1000;

async function _countAccount(account, folder, { since, before, unreadOnly }, into) {
  await withImapClient(account, async (client) => {
    await client.mailboxOpen(folder);
    const criteria = unreadOnly ? { seen: false } : { all: true };
    if (since) criteria.since = since;
    if (before) criteria.before = before;
    const uids = _uidsSortedDesc(await client.search(criteria, { uid: true }));
    into.clear(); // a retry after a lost connection starts over
    for (let i = 0; i < uids.length; i += AT_ONCE) {
      for await (const msg of client.fetch(_uidSetString(uids.slice(i, i + AT_ONCE)), { envelope: true, flags: true, internalDate: true }, { uid: true })) {
        const from = ((msg.envelope && msg.envelope.from) || [])[0] || {};
        const address = String(from.address || "").toLowerCase();
        const date = formatDateTime(msg.internalDate || (msg.envelope && msg.envelope.date));
        const row = into.get(address) || { address, name: "", count: 0, unread: 0, latest: "", latest_gid: "" };
        row.count += 1;
        if (!(msg.flags || new Set()).has("\\Seen")) row.unread += 1;
        if (!row.latest_gid || date > row.latest) Object.assign(row, { latest: date, latest_gid: _gid(account.id, folder, msg.uid), name: from.name || row.name });
        into.set(address, row);
      }
    }
  }, { idempotent: true });
}

async function countSenders({ account_id = "", folder = "INBOX", date_from = "", date_to = "", unread_only = false, limit = 50 } = {}) {
  const from = _parseDateInput(date_from);
  const to = _parseDateInput(date_to, { end: true });
  let list;
  if (account_id) {
    const acc = accounts.getAccountByIdOrEmail(account_id);
    if (!acc.success) return acc;
    list = [acc.account];
  } else {
    const all = accounts.getAllAccountsResolved();
    if (!all.success) return all;
    list = all.accounts || [];
  }
  const where = _normalizeFolder(folder);
  const parts = await _mapLimit(list, ACCOUNT_CONCURRENCY, async (account) => {
    const rows = new Map();
    try {
      await _countAccount(account, where, { since: from.date, before: to.date, unreadOnly: Boolean(unread_only) }, rows);
      return { account, rows };
    } catch (e) {
      return { account, rows: new Map(), error: (e && e.message) || "fetch failed" };
    }
  });
  const merged = new Map();
  for (const { rows } of parts) {
    for (const r of rows.values()) {
      const old = merged.get(r.address);
      if (!old) { merged.set(r.address, r); continue; }
      const newer = r.latest > old.latest ? r : old;
      merged.set(r.address, { ...newer, count: old.count + r.count, unread: old.unread + r.unread });
    }
  }
  const senders = [...merged.values()].sort((a, b) => b.count - a.count || (a.address < b.address ? -1 : 1));
  const failed = parts.filter((p) => p.error).map((p) => ({ account: p.account.email || "", account_id: p.account.id || "", error: p.error }));
  const warnings = [from.warning, to.warning].filter(Boolean);
  return {
    success: failed.length === 0,
    ...(failed.length ? { error: failed.map((f) => `${f.account || f.account_id}: ${f.error}`).join("; "), failed_accounts: failed } : {}),
    senders: senders.slice(0, Math.max(0, Number(limit) || 0)),
    total_senders: senders.length,
    total_messages: senders.reduce((n, r) => n + r.count, 0),
    folder: where,
    ...(warnings.length ? { warnings } : {}),
  };
}

module.exports = { countSenders };
