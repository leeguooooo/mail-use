#!/usr/bin/env node
// Fails when a tracked file holds a webhook address that looks usable. Anybody who has such an address
// can post to the chat behind it. The address itself is never printed. Examples: end them in YOUR_WEBHOOK_TOKEN.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const UUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const KINDS = [
  ['Lark / Feishu', new RegExp(`open-apis/bot/(?:v2/)?hook/(?:${UUID}|[0-9a-z]{32})`, 'i')],
  ['WeCom', new RegExp(`webhook/send\\?key=${UUID}`, 'i')],
  ['DingTalk', /robot\/send\?access_token=[0-9a-f]{64}/i],
  ['Slack', /hooks\.slack(?:-gov)?\.com\/(?:services|workflows)\/T[0-9A-Z]{6,}\/[0-9A-Z]{6,}\/[0-9A-Za-z/]{16,}/],
  ['Discord', /discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{15,}\/[\w-]{40,}/],
];

export const find = (text) =>
  text.split('\n').flatMap((line, i) => KINDS.filter(([, re]) => re.test(line)).map(([kind]) => ({ line: i + 1, kind })));

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  let bad = 0;
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue; // deleted in the working tree, or a link to a directory
    }
    for (const { line, kind } of find(text)) {
      bad += 1;
      console.error(`${file}:${line}: a ${kind} webhook address. Use a placeholder.`);
    }
  }
  if (bad) process.exit(1);
  console.log(`No webhook addresses in ${files.length} files.`);
}
