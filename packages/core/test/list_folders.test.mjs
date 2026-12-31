import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const email = require("../src/services/email.js");
const { getMailbox, resetMockState } = require("../src/testing/mock_store.js");

beforeEach(() => {
  const root = path.join(import.meta.dirname, ".tmp", "list_folders");
  fs.rmSync(root, { recursive: true, force: true });
  process.env.MAILBOX_INTERNAL_TEST_MODE = "1";
  process.env.MAILBOX_CONFIG_DIR = path.join(root, "config");
  process.env.MAILBOX_DATA_DIR = path.join(root, "data");
  fs.mkdirSync(process.env.MAILBOX_CONFIG_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(process.env.MAILBOX_CONFIG_DIR, "auth.json"),
    JSON.stringify({
      version: 1,
      accounts: { mock_acc: { email: "mock@example.com", password: "mock", provider: "mock" } },
      default_account: "mock_acc",
    }) + "\n",
    "utf8"
  );
  resetMockState();
});

describe("listFolders", () => {
  it("reports real counts, LIST flags and the special-use role", async () => {
    getMailbox("mock_acc", "INBOX").flags = ["\\HasNoChildren"];
    const r = await email.listFolders({ account_id: "mock_acc" });
    expect(r.success).toBe(true);
    const by = Object.fromEntries(r.folders.map((f) => [f.path, f]));
    expect(by.INBOX).toMatchObject({ message_count: 3, attributes: "\\HasNoChildren", special_use: "" });
    expect(by.Trash).toMatchObject({ message_count: getMailbox("mock_acc", "Trash").messages.length, special_use: "\\Trash" });
  });

  it("uses null, not 0, for a container folder", async () => {
    getMailbox("mock_acc", "Trash").flags = ["\\Noselect"];
    const r = await email.listFolders({ account_id: "mock_acc" });
    expect(r.folders.find((f) => f.path === "Trash").message_count).toBe(null);
  });
});
