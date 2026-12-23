import { expect, it } from "vitest";
import { execa } from "execa";
import path from "node:path";
import fs from "node:fs";

import { defaultAuth, testEnv, writeAuthJson } from "./_helpers.mjs";

const BIN = path.join(import.meta.dirname, "..", "bin", "mail-use.js");
const GID = "mock_acc:INBOX:101";

it.each([
  ["send", ["--to", "p@example.com", "--subject", "Hi", "--body", "x", "--account-id", "mock_acc"]],
  ["reply", [GID, "--body", "x"]],
  ["forward", [GID, "--to", "p@example.com"]],
])("email %s returns the Message-ID once sent, not in a preview", async (command, args) => {
  const root = path.join(import.meta.dirname, ".tmp", `message_id_${command}`);
  fs.rmSync(root, { recursive: true, force: true });
  const env = { ...testEnv(root), MAILBOX_TEST_MODE: "1" };
  writeAuthJson(env.MAILBOX_CONFIG_DIR, defaultAuth());
  const run = async (...extra) => JSON.parse((await execa("node", [BIN, "email", command, ...args, ...extra, "--json"], { reject: false, env })).stdout);

  expect(await run("--confirm")).toMatchObject({ success: true, message_id: "<mock-sent@example.com>" });
  const preview = await run();
  expect(preview.dry_run).toBe(true);
  expect(preview.message_id).toBeUndefined();
});
