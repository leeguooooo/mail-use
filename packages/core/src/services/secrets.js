// Where an account's authorization code is kept.
//
//   keychain   the login keychain (macOS)
//   bitwarden  the vault that bitwarden-use has open
//   file       auth.json itself, in plaintext, as it always was
//
// For the first two, auth.json only holds password_ref: { store, name }. The
// secret goes to the other program through its stdin, never as an argument:
// arguments show in `ps`.

const { spawnSync } = require("child_process");
const { randomBytes } = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { _isTestMode } = require("./env");

const SERVICE = "mail-use";
const STORES = ["keychain", "bitwarden", "file"];
// The keychain may ask the user to unlock it, so this is not short.
const TIMEOUT_MS = 60000;

// Another keychain than the login one, for tests.
const _keychainPath = () => String(process.env.MAIL_USE_KEYCHAIN_PATH || "").trim();

function defaultStore() {
  if (process.platform !== "darwin") return "file";
  return _isTestMode() && !_keychainPath() ? "file" : "keychain";
}

function _run(bin, args, input) {
  const r = spawnSync(bin, args, { input: input || "", encoding: "utf8", timeout: TIMEOUT_MS, stdio: ["pipe", "pipe", "pipe"] });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || ""), status: r.status };
}

// `security` prints a value that is not plain ASCII as hex, which cannot be
// told from a code that is hex. Such values are kept encoded.
const PLAIN = /^[\x20-\x7e]+$/;
const _encode = (s) => (PLAIN.test(s) && !s.startsWith("b64:") ? s : "b64:" + Buffer.from(s, "utf8").toString("base64"));
const _decode = (s) => (s.startsWith("b64:") ? Buffer.from(s.slice(4), "base64").toString("utf8") : s);

const _tail = () => (_keychainPath() ? [_keychainPath()] : []);

const keychain = {
  put(name, email, secret) {
    const quoted = (s) => `"${s}"`;
    if (/["\\\r\n]/.test(name + _keychainPath())) return false;
    const hex = Buffer.from(_encode(secret), "utf8").toString("hex");
    const line = ["add-generic-password", "-U", "-s", quoted(SERVICE), "-a", quoted(name), "-X", hex, ..._tail().map(quoted)].join(" ");
    _run("/usr/bin/security", ["-i"], line + "\n");
    // `security -i` exits 0 also when the command in it failed: look.
    return keychain.get(name) === secret;
  },
  get(name) {
    const r = _run("/usr/bin/security", ["find-generic-password", "-s", SERVICE, "-a", name, "-w", ..._tail()]);
    return r.ok ? _decode(r.out.replace(/\n$/, "")) : null;
  },
  drop(name) {
    const r = _run("/usr/bin/security", ["delete-generic-password", "-s", SERVICE, "-a", name, ..._tail()]);
    return r.ok || r.status === 44; // 44: there was none
  },
};

// The daemon is started by the system, whose PATH leaves out ~/.local/bin,
// where bitwarden-use installs itself.
function _bitwarden() {
  const own = path.join(os.homedir(), ".local", "bin", "bitwarden-use");
  return fs.existsSync(own) ? own : "bitwarden-use";
}

const bitwarden = {
  put(name, email, secret) {
    if (!_run(_bitwarden(), ["add", "--yes", name, email], secret + "\n").ok) return false;
    return bitwarden.get(name) === secret;
  },
  get(name) {
    const r = _run(_bitwarden(), ["get", "--reveal", name]);
    return r.ok ? r.out.replace(/\r?\n$/, "") : null;
  },
  drop: (name) => _run(_bitwarden(), ["remove", "--yes", name]).ok,
};

const KEEPERS = { keychain, bitwarden };

// -> the reference for auth.json, or null when it could not be kept there.
// Every one has a name of its own: replacing a code leaves the old one alone
// until auth.json names the new one.
function put(store, email, secret) {
  const keeper = KEEPERS[store];
  if (!keeper) return null;
  const name = `${email} ${randomBytes(4).toString("hex")}`;
  return keeper.put(name, email, secret) ? { store, name } : null;
}

// Read once per process: a reference never changes what it stands for.
const _known = new Map();
function get(ref) {
  const key = `${ref.store} ${ref.name}`;
  if (_known.has(key)) return _known.get(key);
  const keeper = KEEPERS[ref.store];
  const secret = keeper ? keeper.get(ref.name) : null;
  if (secret == null) {
    const where = ref.store === "keychain" ? "the login keychain (locked, or the entry is gone)" : `${ref.store} (locked, or the entry is gone)`;
    throw Object.assign(new Error(`Cannot read the authorization code from ${where}`), { code: "secret_unavailable" });
  }
  _known.set(key, secret);
  return secret;
}

function drop(ref) {
  const keeper = ref && KEEPERS[ref.store];
  if (!keeper) return true;
  _known.delete(`${ref.store} ${ref.name}`);
  return keeper.drop(ref.name);
}

// Renew only a cache already stored for this account. Never fall back to a file.
function updateKeychain(ref, email, value) {
  if (ref.store !== "keychain" || !keychain.get(ref.name) || !keychain.put(ref.name, email, value)) return false;
  _known.set(ref.store + " " + ref.name, value);
  return true;
}

module.exports = { updateKeychain, STORES, defaultStore, put, get, drop };
