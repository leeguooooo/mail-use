import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { discover, parseConfig, providerOfMx } = require("../src/services/autoconfig.js");
const { detectProvider, guideFor } = require("../src/services/auth_code_guide.js");
const { resolveProviderDefaults } = require("../src/services/provider_defaults.js");

const server = (tag, type, host, port, socket, auth = "password-cleartext") =>
  `<${tag} type="${type}"><hostname>${host}</hostname><port>${port}</port><socketType>${socket}</socketType><username>%EMAILADDRESS%</username><authentication>${auth}</authentication></${tag}>`;
const config = (...servers) => `<clientConfig version="1.1"><emailProvider id="x">${servers.join("")}</emailProvider></clientConfig>`;

describe("finding the servers of a domain", () => {
  it("knows company mail by whom it is delivered to, and asks nobody else", async () => {
    const asked = [];
    const get = async (url) => { asked.push(url); return ""; };
    for (const [mx, provider] of [
      ["mxbiz1.qq.com", "exmail"], ["qiye163mx01.mxmail.netease.com", "qiye163"], ["mxn.mxhichina.com", "qiyealiyun"], ["mx1.feishu.cn", "feishu"],
      ["ASPMX.L.GOOGLE.COM.", "gmail"], ["corp-example.mail.protection.outlook.com", "outlook"], ["in1-smtp.messagingengine.com", "fastmail"],
    ]) {
      expect(await discover("corp.example", { get, mx: async () => [mx] })).toEqual({ source: "mx", provider });
      expect(resolveProviderDefaults(provider)).toBeTruthy();
    }
    expect(asked).toEqual([]);
    // The mail of qq.com itself, and a look-alike.
    expect(providerOfMx("mx1.qq.com")).toBe("");
    expect(providerOfMx("mxbiz1.qq.com.evil.example")).toBe("");
  });

  it("then the public list, then the domain itself, and never sends the address", async () => {
    const asked = [];
    const own = config(server("incomingServer", "pop3", "pop.corp.example", 995, "SSL"), server("incomingServer", "imap", "imap.corp.example", 993, "SSL"), server("outgoingServer", "smtp", "smtp.corp.example", 587, "STARTTLS"));
    const get = async (url) => { asked.push(url); return url.startsWith("https://corp.example/") ? own : ""; };
    expect(await discover("corp.example", { get, mx: async () => [] })).toEqual({
      source: "domain", password: true,
      imap: { host: "imap.corp.example", port: 993, secure: true, password: true },
      smtp: { host: "smtp.corp.example", port: 587, secure: false, password: true },
    });
    expect(asked[0]).toBe("https://autoconfig.thunderbird.net/v1.1/corp.example");
    expect(asked.every((u) => u.startsWith("https://") && !u.includes("@"))).toBe(true);
    expect(await discover("not a domain/..", { get, mx: async () => [] })).toBeNull();
  });

  it("takes no server without encryption, and notices one that takes no password", () => {
    expect(parseConfig(config(server("incomingServer", "imap", "imap.corp.example", 143, "plain")))).toBeNull();
    expect(parseConfig(config(server("incomingServer", "imap", "bad host;rm", 993, "SSL")))).toBeNull();
    expect(parseConfig(config(server("incomingServer", "imap", "imap.corp.example", 993, "SSL", "OAuth2")))).toMatchObject({ password: false });
    expect(parseConfig("<html>not found</html>")).toBeNull();
  });

  it("company servers are not those of the private mailboxes", () => {
    expect(detectProvider("me@corp.example", "imap.exmail.qq.com")).toBe("exmail");
    expect(detectProvider("me@corp.example", "imap.qiye.163.com")).toBe("qiye163");
    expect(detectProvider("me@corp.example", "imap.qq.com")).toBe("qq");
    expect(new RegExp("^(?:" + guideFor("gmail").like + ")$").test("abcd efgh ijkl mnop")).toBe(true);
    expect(new RegExp("^(?:" + guideFor("qq").like + ")$").test("a sentence somebody copied")).toBe(false);
  });
});

// A stand-in that keeps entries in files, and its arguments, in its home.
describe("codes in Bitwarden", () => {
  it("go in through stdin, come back, and go away again", () => {
    const home = path.join(import.meta.dirname, ".tmp", "bitwarden");
    fs.rmSync(home, { recursive: true, force: true });
    fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
    fs.writeFileSync(path.join(home, ".local", "bin", "bitwarden-use"), `#!/bin/sh
echo "$*" >> "$HOME/args"
case "$1" in
  add) cat > "$HOME/$3" ;;
  get) cat "$HOME/$3" ;;
  remove) [ "$2" = "--yes" ] && rm "$HOME/$3" ;;
esac
`, { mode: 0o755 });
    const before = process.env.HOME;
    process.env.HOME = home;
    try {
      const secrets = require("../src/services/secrets.js");
      const ref = secrets.put("bitwarden", "me@example.com", "abcdefghijklmnop");
      expect(ref).toMatchObject({ store: "bitwarden" });
      expect(secrets.get(ref)).toBe("abcdefghijklmnop");
      expect(secrets.drop(ref)).toBe(true);
      expect(() => secrets.get(ref)).toThrow(/bitwarden/);
      expect(fs.readFileSync(path.join(home, "args"), "utf8")).not.toContain("abcdefghijklmnop");
    } finally {
      process.env.HOME = before;
    }
  }, 30000); // macOS looks at a new program before it first runs
});

// A keychain of its own: the login keychain is never touched.
describe.skipIf(process.platform !== "darwin")("codes in the keychain", () => {
  const root = path.join(import.meta.dirname, ".tmp", "keychain");
  const chain = path.join(root, "test.keychain-db");
  const saved = { ...process.env };
  let accounts;
  let secrets;
  const auth = () => fs.readFileSync(path.join(root, "config", "auth.json"), "utf8");

  beforeEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    execFileSync("/usr/bin/security", ["create-keychain", "-p", "test", chain]);
    execFileSync("/usr/bin/security", ["unlock-keychain", "-p", "test", chain]);
    process.env.MAILBOX_INTERNAL_TEST_MODE = "1";
    process.env.MAILBOX_CONFIG_DIR = path.join(root, "config");
    process.env.MAIL_USE_KEYCHAIN_PATH = chain;
    accounts = require("../src/services/accounts.js");
    secrets = require("../src/services/secrets.js");
  });
  afterEach(() => {
    execFileSync("/usr/bin/security", ["delete-keychain", chain]);
    process.env = { ...saved };
  });

  it("auth.json only says where it is; replacing and removing leave nothing behind", () => {
    const save = (password, opts) => accounts.saveAccount({ email: "me@example.com", provider: "gmail", password }, opts);
    const odd = 'pä ss"\\$x';
    expect(save(odd)).toMatchObject({ success: true, stored: "keychain" });
    expect(auth()).not.toContain("pä");
    expect(JSON.parse(auth()).accounts.me_gmail.password).toBeUndefined();
    const first = JSON.parse(auth()).accounts.me_gmail.password_ref;
    expect(accounts.getAccountByIdOrEmail("me@example.com").account.password).toBe(odd);
    expect(accounts.getAllAccountsResolved().accounts[0].password).toBe(odd);

    expect(save("abcdefghijklmnop", { force: true })).toMatchObject({ success: true, replaced: true });
    const second = JSON.parse(auth()).accounts.me_gmail.password_ref;
    expect(accounts.getAccountByIdOrEmail("me@example.com").account.password).toBe("abcdefghijklmnop");
    expect(() => secrets.get(first)).toThrow(/keychain/);

    expect(accounts.removeAccount("me@example.com")).toEqual({ success: true, account: { id: "me_gmail", email: "me@example.com" } });
    expect(JSON.parse(auth())).toMatchObject({ accounts: {}, default_account: "" });
    expect(() => secrets.get(second)).toThrow(/keychain/);
  });

  it("a keychain that takes nothing: refused when asked for, else auth.json as before", () => {
    process.env.MAIL_USE_KEYCHAIN_PATH = path.join(root, "nowhere", "x.keychain-db");
    const input = { email: "me@example.com", provider: "gmail", password: "abcdefghijklmnop" };
    expect(accounts.saveAccount(input, { store: "keychain" })).toMatchObject({ success: false, error_code: "secret_store_failed" });
    expect(fs.existsSync(path.join(root, "config", "auth.json"))).toBe(false);
    expect(accounts.saveAccount(input)).toMatchObject({ success: true, stored: "file" });
  });

  it("an account with its password in auth.json goes on working", () => {
    fs.mkdirSync(path.join(root, "config"), { recursive: true });
    fs.writeFileSync(path.join(root, "config", "auth.json"), JSON.stringify({ version: 1, accounts: { old: { email: "old@example.com", password: "plain", provider: "gmail" } } }));
    expect(accounts.getAccountByIdOrEmail("old").account.password).toBe("plain");
    expect(auth()).toContain("plain");
  });
});
