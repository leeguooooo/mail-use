// Microsoft public client. Only the foreground account command may open a
// browser. IMAP and SMTP renew through MSAL without prompting.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const secrets = require("./secrets");
const { _isTestMode, _allowInsecureTls } = require("./env");
const scopes = ["https://outlook.office.com/IMAP.AccessAsUser.All", "https://outlook.office.com/SMTP.Send"];
// Public application identifier for the native browser flow. No client secret.
const clientId = () => process.env.MAIL_USE_MICROSOFT_CLIENT_ID ?? "536740ff-997b-4aec-a6b0-876a46213f2f";
const configured = () => process.platform === "darwin" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(clientId());
const error = () => new Error("Microsoft sign-in failed. Run mail-use account microsoft again.");
const tokenKey = Symbol("Microsoft access");
function application(id) {
  const { PublicClientApplication } = require("@azure/msal-node");
  return new PublicClientApplication({ auth: { clientId: id, authority: "https://login.microsoftonline.com/common" } });
}
function bound(account) {
  if (_allowInsecureTls() || account.provider !== "outlook" ||
      account.imap.host !== "outlook.office365.com" || Number(account.imap.port) !== 993 || !account.imap.secure ||
      account.smtp.host !== "smtp.office365.com" || Number(account.smtp.port) !== 587 || account.smtp.secure) throw error();
}
function access(account, result) {
  bound(account);
  if (!result?.accessToken || result.account?.username?.toLowerCase() !== account.email.toLowerCase()) throw error();
  return Object.defineProperty({ ...account }, tokenKey, { value: result.accessToken });
}
function auth(account, smtp = false) {
  if (!account[tokenKey] && !account.raw?.microsoft) return { user: account.email, pass: account.password };
  bound(account);
  if (!account[tokenKey]) throw error();
  return { user: account.email, accessToken: account[tokenKey], ...(smtp ? { type: "OAuth2" } : {}) };
}
const pending = new Map();
async function authorize(account) {
  const ref = account.raw?.microsoft;
  if (!ref || account[tokenKey]) return account;
  bound(account);
  if (ref.store !== "keychain" || !configured() || _isTestMode()) throw error();
  const key = JSON.stringify([ref.name, account.email, clientId()]);
  if (!pending.has(key)) pending.set(key, renew(account, ref).finally(() => pending.delete(key)));
  return pending.get(key);
}
async function renew(account, ref) {
  try {
    const app = application(clientId()), cache = app.getTokenCache();
    const saved = secrets.get(ref);
    cache.deserialize(saved);
    const who = await cache.getAccountByUsername(account.email);
    if (!who) throw error();
    const result = await app.acquireTokenSilent({ scopes, account: who });
    const resolved = access(account, result);
    const current = cache.serialize();
    if (saved !== current && !secrets.updateKeychain(ref, account.email, current)) throw error();
    return resolved;
  } catch { throw error(); }
}
async function login(email, replace = false) {
  if (!configured() || _isTestMode() || _allowInsecureTls()) return { success: false, error_code: "unsupported_provider", error: "Microsoft login requires a configured public client on macOS with TLS verification." };
  if (!/^[^@\s"\\]+@[^@\s"\\]+$/.test(email)) return { success: false, error_code: "invalid_argument", error: "Invalid email address" };
  const accounts = require("./accounts");
  if (!replace && accounts.getAccountByIdOrEmail(email).success) return { success: false, error_code: "already_exists", error: "Account already exists" };
  try {
    const app = application(clientId());
    const result = await app.acquireTokenInteractive({ scopes, loginHint: email, prompt: "select_account",
      openBrowser: async url => {
        if (new URL(url).origin !== "https://login.microsoftonline.com") throw error();
        await promisify(execFile)("/usr/bin/open", [url]);
      } });
    const input = { provider: "outlook", email };
    const account = access({ ...input, ...require("./provider_defaults").resolveAccountConnectionConfig(input) }, result);
    await require("./imap").testConnection(account);
    const smtp = await require("./smtp").testConnection(account).catch(() => ({ success: false }));
    const saved = accounts.saveAccount(input, { force: replace, store: "keychain", microsoftCache: app.getTokenCache().serialize() });
    return saved.success ? { ...saved, checked: { smtp: { success: smtp.success === true } } } : saved;
  } catch { return { success: false, error_code: "auth_failed", error: error().message }; }
}
module.exports = { configured, authorize, auth, login };
