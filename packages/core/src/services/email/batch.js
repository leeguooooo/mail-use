// Run one IMAP command for a whole set of UIDs (STORE / MOVE / EXPUNGE all
// accept a sequence set) while still reporting a per-UID outcome.
//
// A server rejects a UID STORE/MOVE as a whole, so when a batch fails we do
// not know which UID it objected to. Retrying that chunk one UID at a time
// attributes the error to the UIDs that actually fail; the common case (the
// batch succeeds) costs one round trip per chunk instead of one per UID.

const { _uidSetString, _chunk } = require("./internals");
const { UID_CHUNK } = require("./trash");

function _errMsg(e) {
  return (e && e.message) || "failed";
}

// imapflow's messageFlagsAdd/Remove, messageMove and messageDelete resolve to
// false when the server answers NO instead of throwing, so a rejected command
// has to be turned into an error here or it would be reported as done.
async function _attempt(runCommand, range) {
  const res = await runCommand(range);
  if (res === false) throw new Error("server rejected the command");
  return res;
}

// runCommand(range: string) issues the IMAP command for a UID set string.
// Returns Map<number uid, string|null error>.
async function _runBatched(uids, runCommand, { chunkSize = UID_CHUNK } = {}) {
  const outcome = new Map();
  const unique = [...new Set((uids || []).map(Number))];
  for (const chunk of _chunk(unique, chunkSize)) {
    try {
      await _attempt(runCommand, _uidSetString(chunk));
      for (const u of chunk) outcome.set(u, null);
    } catch (batchErr) {
      if (chunk.length === 1) {
        outcome.set(chunk[0], _errMsg(batchErr));
        continue;
      }
      for (const u of chunk) {
        try {
          await _attempt(runCommand, String(u));
          outcome.set(u, null);
        } catch (e) {
          outcome.set(u, _errMsg(e));
        }
      }
    }
  }
  return outcome;
}

// Split raw ids into valid positive-integer UIDs and the ones that are not.
function _parseUidList(ids) {
  const valid = [];
  const invalid = [];
  for (const raw of ids) {
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0) valid.push(n);
    else invalid.push(String(raw));
  }
  return { valid, invalid };
}

// imap.qq.com: after one UID MOVE for a long list with gaps, unrelated mail
// between the listed UIDs disappeared from the folder (UID SEARCH and EXISTS
// both dropped it), although the tagged reply was OK. Moving one UID per
// command did not show this, so QQ never gets a UID set. Nor does Tencent's
// mail for companies, where it was not seen but may well be the same.
const SINGLE_UID_HOSTS = new Set(["imap.qq.com", "imap.exmail.qq.com"]);

function _moveChunkSize(account) {
  const host = String((account && account.imap && account.imap.host) || "").trim().toLowerCase();
  return SINGLE_UID_HOSTS.has(host) ? 1 : UID_CHUNK;
}

// Every UID in the selected mailbox, or null when the server did not say.
async function _allUids(client) {
  const hits = await client.search({ all: true }, { uid: true });
  return Array.isArray(hits) ? new Set(hits.map(Number)) : null;
}

// UIDs that were there before a move/delete, were not part of the request and
// are gone now. Best effort: the command itself already ran, so a failure
// here must not turn it into an error.
async function _unexpectedMissing(client, before, requested) {
  if (!before) return [];
  try {
    const after = await _allUids(client);
    if (!after) return [];
    const asked = new Set((requested || []).map(Number));
    return [...before].filter((u) => !after.has(u) && !asked.has(u)).sort((a, b) => a - b).map(String);
  } catch {
    return [];
  }
}

function _missingFields(ids, folder) {
  if (!ids.length) return {};
  return {
    unexpected_missing_ids: ids,
    warnings: [
      `${ids.length} other emails disappeared from "${folder}" during this operation. ` +
        "Another client may have moved them, or the server may have dropped them. Check the folder before continuing.",
    ],
  };
}

module.exports = {
  _runBatched, _parseUidList, _moveChunkSize, _allUids, _unexpectedMissing, _missingFields,
};
