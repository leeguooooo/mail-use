import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { _unsubscribeFields } = require("../src/services/email/body.js");
const { _safeParse } = require("../src/services/email/message_source.js");
const { _postOneClick, _publicLookup, _parseMailto, _isPrivate, _wayOut, unsubscribe } = require("../src/services/email/unsubscribe.js");

const { getMailbox, resetMockState } = require("../src/testing/mock_store.js");

const fields = async (headers, body = "Hi", type = "text/plain") =>
  _unsubscribeFields(await _safeParse(Buffer.from([...headers, `Content-Type: ${type}; charset=utf-8`, "", body].join("\n"))));
const POST = "List-Unsubscribe-Post: List-Unsubscribe=One-Click";

describe("what show says about leaving a list", () => {
  it("one_click needs the second header and https", async () => {
    expect((await fields(["List-Unsubscribe: <https://example.com/u>, <mailto:u@example.com>", POST])).list_unsubscribe)
      .toEqual({ mailto: "mailto:u@example.com", http: "https://example.com/u", one_click: true });
    expect((await fields(["List-Unsubscribe: <https://example.com/u>"])).list_unsubscribe.one_click).toBe(false);
    expect((await fields(["List-Unsubscribe: <http://example.com/u>", POST])).list_unsubscribe.one_click).toBe(false);
  });

  it("without the header, links in the body are named", async () => {
    const html = '<a href="https://example.com/shop">Shop</a><a class="x" href="https://example.com/u?a=1&amp;b=2">退订</a><a href="javascript:x">unsubscribe</a>';
    expect(await fields([], html, "text/html")).toEqual({ list_unsubscribe: null, unsubscribe_links: ["https://example.com/u?a=1&b=2"] });
    expect((await fields([], "News\nUnsubscribe: https://example.com/out")).unsubscribe_links).toEqual(["https://example.com/out"]);
    expect(await fields([], "See https://example.com/news")).toEqual({ list_unsubscribe: null });
  });

  it("a body full of open links takes no time", () => {
    const t = Date.now();
    _unsubscribeFields({ headers: new Map(), html: "<a ".repeat(500_000) });
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

describe("the way out", () => {
  it("prefers one click, then a mail, then a page", () => {
    const h = { http: "https://example.com/u", mailto: "mailto:u@example.com?subject=stop%20it" };
    expect(_wayOut({ list_unsubscribe: { ...h, one_click: true } }).method).toBe("one_click");
    expect(_wayOut({ list_unsubscribe: h })).toMatchObject({ method: "mail", target: "u@example.com", mail: { subject: "stop it" } });
    expect(_wayOut({ list_unsubscribe: { http: h.http } }).method).toBe("web");
    expect(_wayOut({ unsubscribe_links: ["https://example.com/x"] })).toMatchObject({ method: "web", from_body: true });
    expect(_wayOut({ list_unsubscribe: null }).method).toBe("none");
  });

  it("a mailto names one address and adds no header", () => {
    expect(_parseMailto("mailto:u@example.com?cc=boss@example.com&subject=a%0D%0ABcc:%20x@example.com"))
      .toEqual({ to: "u@example.com", subject: "a Bcc: x@example.com", body: "" });
    for (const bad of ["mailto:a@example.com,b@example.com", "mailto:a@example.com%0D%0AX: y", "mailto:%zz", "https://example.com"]) expect(_parseMailto(bad)).toBeNull();
  });
});

describe("the preview", () => {
  const KEYS = ["MAILBOX_INTERNAL_TEST_MODE", "MAILBOX_CONFIG_DIR", "MAILBOX_DATA_DIR"];
  const saved = {};
  let root;
  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k];
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mu-unsub-core-"));
    process.env.MAILBOX_INTERNAL_TEST_MODE = "1";
    process.env.MAILBOX_CONFIG_DIR = root;
    process.env.MAILBOX_DATA_DIR = root;
    fs.writeFileSync(path.join(root, "auth.json"), JSON.stringify({ version: 1, accounts: { mock_acc: { email: "mock@example.com", password: "mock", provider: "mock" } }, default_account: "mock_acc" }));
    resetMockState();
  });
  afterEach(() => {
    resetMockState();
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const preview = async (header) => {
    getMailbox("mock_acc", "INBOX").messages[0].listUnsubscribe = header;
    return (await unsubscribe({ refs: [{ id: "101", folder: "INBOX" }], account_id: "mock_acc" })).results[0];
  };

  it("shows the whole mail that would go out from the user's account", async () => {
    expect(await preview("<mailto:u@example.com?subject=stop&body=I%20agree%0Ato%20pay>"))
      .toMatchObject({ status: "would", target: "u@example.com", mail_subject: "stop", mail_body: "I agree\nto pay" });
    expect(await preview("<mailto:u@example.com>")).not.toHaveProperty("mail_body");
  });
});

describe("where a request may go", () => {
  let mode;
  beforeEach(() => { mode = process.env.MAILBOX_INTERNAL_TEST_MODE; delete process.env.MAILBOX_INTERNAL_TEST_MODE; });
  afterEach(() => { if (mode === undefined) delete process.env.MAILBOX_INTERNAL_TEST_MODE; else process.env.MAILBOX_INTERNAL_TEST_MODE = mode; });

  it("knows private addresses, also written as IPv6", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.169.254", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) expect([ip, _isPrivate(ip)]).toEqual([ip, true]);
    for (const ip of ["93.184.215.14", "2606:4700::1111", "198.18.0.5"]) expect([ip, _isPrivate(ip)]).toEqual([ip, false]);
  });

  it("refuses this computer, the local network, plain http and other ports", async () => {
    let hits = 0;
    const server = http.createServer((_, res) => { hits += 1; res.end(); });
    await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
    for (const url of [`http://127.0.0.1:${server.address().port}/`, "https://127.0.0.1/", "https://[::1]/", "https://2130706433/", "https://192.168.1.1/", "https://example.com:8443/"]) {
      expect(await _postOneClick(url)).toEqual({ ok: false, error: "not a public https address" });
    }
    expect((await _postOneClick("https://localhost/")).error).toBe("not a public address");
    expect(hits).toBe(0);
    await new Promise((r) => { server.close(r); });
  });

  it("a name that leads to a private address is refused when connecting", async () => {
    const err = await new Promise((r) => { _publicLookup("localhost", {}, r); });
    expect(err.message).toBe("not a public address");
  });

  it("a redirect is not followed and does not count as done", async () => {
    const https = require("node:https");
    const spy = vi.spyOn(https, "request").mockImplementation((_url, _options, answered) => ({ on() {}, end(body) { expect(body).toBe("List-Unsubscribe=One-Click"); answered({ statusCode: 302, on() {}, destroy() {} }); } }));
    expect(await _postOneClick("https://example.com/u")).toMatchObject({ ok: false, status: 302 });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
