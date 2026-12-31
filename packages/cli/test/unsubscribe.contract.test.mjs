import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { execa } from "execa";
import { afterAll, describe, expect, it } from "vitest";

import { defaultAuth, testEnv, writeAuthJson } from "./_helpers.mjs";

const bin = path.join(import.meta.dirname, "..", "bin", "mail-use.js");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mu-unsub-"));
const env = testEnv(root);
writeAuthJson(env.MAILBOX_CONFIG_DIR, defaultAuth());
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const run = async (...args) => { const r = await execa("node", [bin, "email", ...args, "--json"], { reject: false, env }); return { code: r.exitCode, out: JSON.parse(r.stdout) }; };

describe("email unsubscribe", () => {
  it("only says what it would do until --confirm", async () => {
    const seen = await run("unsubscribe", "mock_acc:INBOX:101", "mock_acc:INBOX:102");
    expect(seen.code).toBe(0);
    expect(seen.out).toMatchObject({ success: true, dry_run: true, confirmation_required: true });
    expect(seen.out.results.map((r) => [r.id, r.method, r.target, r.status])).toEqual([["101", "mail", "unsubscribe@example.com", "would"], ["102", "none", "", "none"]]);
    const done = await run("unsubscribe", "mock_acc:INBOX:101", "--confirm");
    expect(done.out).toMatchObject({ success: true, dry_run: false, results: [{ id: "101", status: "done" }] });
    expect(done.out).not.toHaveProperty("confirmation_required");
  });

  it("a mail that is not there is an error", async () => {
    const r = await run("unsubscribe", "mock_acc:INBOX:999", "--confirm");
    expect(r.code).not.toBe(0);
    expect(r.out).toMatchObject({ success: false, error_code: "email_not_found", results: [] });
  });
});

describe("email senders", () => {
  it("counts each sender with its newest mail", async () => {
    const r = await run("senders", "--account-id", "mock_acc");
    expect(r.out).toMatchObject({ success: true, total_senders: 3, total_messages: 3, folder: "INBOX" });
    expect(r.out.senders.find((x) => x.address === "news@example.com")).toMatchObject({ count: 1, unread: 1, latest_gid: "mock_acc:INBOX:102" });
    expect((await run("senders", "--unread-only", "--limit", "1")).out).toMatchObject({ total_messages: 1, senders: [{ address: "news@example.com" }] });
  });
});
