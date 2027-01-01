const { _isTestMode } = require("./env");
const { createImapClient } = require("./imap_client");

// Optional persistent connection pool. The mailbox daemon installs one
// here at startup; everything else (one-shot CLI, tests) leaves it null
// and gets the original "open + use + logout" behavior.
let _GLOBAL_POOL = null;
function setGlobalPool(pool) { _GLOBAL_POOL = pool; }
function getGlobalPool() { return _GLOBAL_POOL; }

// opts.idempotent: the pool may re-run fn on a fresh connection after a
// connection-level failure. Only reads should set it — see ImapPool.withClient.
async function withImapClient(account, fn, opts = {}) {
  if (_isTestMode()) {
    const { createMockImapClient } = require("../testing/mock_imap_client");
    const client = createMockImapClient(account);
    return fn(client);
  }
  if (_GLOBAL_POOL) {
    return _GLOBAL_POOL.withClient(account, fn, opts);
  }

  // Without a listener a socket 'error' is an uncaught exception that takes
  // the process down; the failing command rejects on its own anyway.
  const client = createImapClient(await require("./microsoft").authorize(account), {
    onError: (err) => {
      if (process.env.MAILBOX_DEBUG) process.stderr.write(`mail-use: imap connection error for ${account.email}: ${(err && err.message) || err}\n`);
    },
  });

  await client.connect();
  try {
    return await fn(client);
  } finally {
    try {
      await client.logout();
    } catch {
      // ignore
    }
  }
}

// opts.latest: read the newest mail's header too, as proof that mail can be
// read and not only counted.
async function testConnection(account, folder, opts = {}) {
  const openFolder = String(folder || "INBOX") || "INBOX";
  return withImapClient(account, async (client) => {
    const lock = typeof client.getMailboxLock === "function" ? await client.getMailboxLock(openFolder) : null;
    try {
      if (typeof client.mailboxOpen === "function") {
        // Ensure mailbox is selected and mailbox stats are updated.
        await client.mailboxOpen(openFolder);
      }

      const mb = client.mailbox || {};
      const total = Number(mb.exists || 0);
      // `mb.unseen` is the SEQUENCE of the first unseen message (often
      // undefined on Gmail), not the unread count. STATUS UNSEEN gives
      // the real number. Surface the failure explicitly so callers can
      // tell "0 unread" from "we couldn't ask".
      let unseen = 0;
      let unreadError = null;
      try {
        const ss = await client.status(openFolder, { unseen: true });
        if (ss && ss.unseen != null) unseen = Number(ss.unseen);
      } catch (e) {
        unreadError = (e && e.message) || String(e);
        if (process.env.MAILBOX_DAEMON_DEBUG) process.stderr.write(`mail-use: STATUS UNSEEN failed for ${account.email}/${openFolder}: ${unreadError}\n`);
      }
      const out = { success: true, total_emails: total, unread_emails: unseen };
      if (opts.latest) {
        const msg = total > 0 ? await client.fetchOne(String(total), { envelope: true }) : null;
        const env = msg && msg.envelope;
        out.latest = env ? { subject: String(env.subject || ""), date: env.date ? new Date(env.date).toISOString() : "" } : null;
      }
      if (unreadError) { out.unread_emails_unavailable = true; out.unread_emails_error = unreadError; }
      return out;
    } finally {
      if (lock && typeof lock.release === "function") lock.release();
    }
  }, { idempotent: true });
}

// Close a client whose caller gave up on it (deadline hit). Lives in
// imap_pool.js because the pool is what must not reuse or retry it; for a
// one-shot connection it simply ends the orphaned scan early.
function abandonClient(client) {
  return require("./imap_pool").abandonClient(client);
}

module.exports = {
  abandonClient,
  withImapClient,
  testConnection,
  setGlobalPool,
  getGlobalPool,
};
