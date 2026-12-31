// The mail servers of an address whose domain mail-use does not know.
//
// Asked in this order, and only the domain is ever sent, never the address:
//   1. DNS: whom the domain's mail is delivered to. This finds the company
//      mail of the big providers.
//   2. Mozilla's public list, the one Thunderbird uses.
//   3. What the domain itself publishes, over https only.

const dns = require("dns");
const { _isTestMode } = require("./env");

const TIMEOUT_MS = 6000;
const MAX_BYTES = 256 * 1024;

// Mail exchanger -> provider (provider_defaults.js).
const MX_PROVIDERS = [
  [/^mxbiz\d*\.qq\.com$/, "exmail"],
  [/^(qiye163|hz)mx\d*\.mxmail\.netease\.com$|\.qiye\.163\.com$/, "qiye163"],
  [/\.mxhichina\.com$|\.qiye\.aliyun\.com$/, "qiyealiyun"],
  [/^mx\d*\.feishu\.cn$/, "feishu"],
  [/^mx\d*\.larksuite\.com$/, "lark"],
  [/(^|\.)google(mail)?\.com$/, "gmail"],
  [/\.mail\.protection\.outlook\.com$|\.mx\.microsoft$/, "outlook"],
  [/\.messagingengine\.com$/, "fastmail"],
  [/\.mail\.icloud\.com$/, "icloud"],
];

function providerOfMx(host) {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  for (const [re, provider] of MX_PROVIDERS) if (re.test(h)) return provider;
  return "";
}

const _tag = (xml, name) => {
  const m = new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`, "i").exec(xml);
  return m ? m[1] : "";
};

// The first server of a kind that is encrypted. Without encryption the code
// would go over the wire in the clear, so such an entry counts as none.
function _server(xml, tag, type) {
  const re = new RegExp(`<${tag}\\s+type="${type}"[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
  const found = [];
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const host = _tag(m[1], "hostname").toLowerCase();
    const port = Number(_tag(m[1], "port"));
    const socket = _tag(m[1], "socketType").toUpperCase();
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (socket !== "SSL" && socket !== "STARTTLS") continue;
    found.push({ host, port, secure: socket === "SSL", password: /<authentication>\s*password-/i.test(m[1]) });
  }
  return found.find((x) => x.secure && x.password) || found.find((x) => x.password) || found[0] || null;
}

function parseConfig(xml) {
  const imap = _server(String(xml || ""), "incomingServer", "imap");
  if (!imap) return null;
  return { imap, smtp: _server(String(xml), "outgoingServer", "smtp"), password: imap.password };
}

/* global AbortSignal */
async function _get(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": "mail-client" } });
    if (!r.ok) return "";
    const text = await r.text();
    return text.length > MAX_BYTES ? "" : text;
  } catch {
    return "";
  }
}

async function _mx(domain) {
  const resolver = new dns.promises.Resolver({ timeout: 2500, tries: 2 });
  try {
    return (await resolver.resolveMx(domain)).sort((a, b) => a.priority - b.priority).map((x) => x.exchange);
  } catch {
    return [];
  }
}

// -> { source, provider } for one that mail-use knows,
//    { source, imap, smtp, password } for others (password false: the server
//    takes no password, only a sign-in on the web), or null.
async function discover(domain, { get = _get, mx = _mx } = {}) {
  // Tests reach no network: they say what would have been found.
  if (_isTestMode() && get === _get) return JSON.parse(process.env.MAILBOX_TEST_DISCOVER || "null");
  const d = String(domain || "").trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return null;
  for (const host of await mx(d)) {
    const provider = providerOfMx(host);
    if (provider) return { source: "mx", provider };
  }
  const listed = parseConfig(await get(`https://autoconfig.thunderbird.net/v1.1/${d}`));
  if (listed) return { source: "ispdb", ...listed };
  const own = await Promise.all([get(`https://autoconfig.${d}/mail/config-v1.1.xml`), get(`https://${d}/.well-known/autoconfig/mail/config-v1.1.xml`)]);
  for (const xml of own) {
    const found = parseConfig(xml);
    if (found) return { source: "domain", ...found };
  }
  return null;
}

module.exports = { discover, parseConfig, providerOfMx };
