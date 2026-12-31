import { describe, expect, it } from "vitest";
import { execa } from "execa";
import path from "node:path";
import fs from "node:fs";

import { defaultAuth, testEnv, writeAuthJson } from "./_helpers.mjs";

function tmpRoot(name) {
  return path.join(import.meta.dirname, ".tmp", name);
}
function cliBin() {
  return path.join(import.meta.dirname, "..", "bin", "mail-use.js");
}

describe("WP-I: recent command + discoverability", () => {
  it("email recent merges across accounts (no --account-id needed)", async () => {
    const root = tmpRoot("recent");
    fs.rmSync(root, { recursive: true, force: true });
    const env = testEnv(root);
    writeAuthJson(env.MAILBOX_CONFIG_DIR, defaultAuth());

    const r = await execa("node", [cliBin(), "email", "recent", "--live", "--json"], { reject: false, env });
    expect(r.exitCode).toBe(0);
    const payload = JSON.parse(r.stdout);
    expect(payload.success).toBe(true);
    expect(payload.emails.length).toBeGreaterThan(0);
    expect(payload.command).toBe("recent");
  });

  it("email recent --since filters", async () => {
    const root = tmpRoot("recent_since");
    fs.rmSync(root, { recursive: true, force: true });
    const env = testEnv(root);
    writeAuthJson(env.MAILBOX_CONFIG_DIR, defaultAuth());

    const r = await execa("node", [cliBin(), "email", "recent", "--live", "--since", "2030-01-01", "--json"], { reject: false, env });
    expect(r.exitCode).toBe(0);
    expect(JSON.parse(r.stdout).emails.length).toBe(0);
  });

  it("email list --folder names the folder it reads, and says nothing else (#50)", async () => {
    const root = tmpRoot("list_folder");
    fs.rmSync(root, { recursive: true, force: true });
    const env = testEnv(root);
    writeAuthJson(env.MAILBOX_CONFIG_DIR, defaultAuth());
    const list = (folder) => execa(
      "node",
      [cliBin(), "email", "list", "--folder", folder, "--account-id", "mock_acc", "--json"],
      { reject: false, env }
    );

    // The mock Trash is empty and its INBOX is not.
    const trash = await list("Trash");
    expect(trash.exitCode).toBe(0);
    expect(trash.stderr).not.toMatch(/INBOX/);
    expect(JSON.parse(trash.stdout)).toMatchObject({ success: true, folder: "Trash", emails: [], total_in_folder: 0 });

    const missing = await list("Nope");
    expect(missing.exitCode).not.toBe(0);
    expect(JSON.parse(missing.stdout)).toMatchObject({ success: false });

    const all = await list("all");
    expect(all.exitCode).toBe(2);
    const refused = JSON.parse(all.stdout);
    expect(refused.success).toBe(false);
    expect(refused.emails).toBeUndefined();
    expect(refused.error).toMatch(/email search --folder all/);
  });

  it("email list over all accounts says which one failed and why", async () => {
    const root = tmpRoot("list_failed_account");
    fs.rmSync(root, { recursive: true, force: true });
    const env = testEnv(root);
    writeAuthJson(env.MAILBOX_CONFIG_DIR, defaultAuth());

    const r = await execa("node", [cliBin(), "email", "list", "--folder", "Nope", "--json"], { reject: false, env });
    const payload = JSON.parse(r.stdout);
    expect(payload.success).toBe(false);
    expect(payload.error).toMatch(/Nope/);
    expect(payload.failed_accounts).toMatchObject([{ account_id: "mock_acc" }]);
  });
});
