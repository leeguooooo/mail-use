import assert from 'node:assert/strict';
import test from 'node:test';
import { find } from './check-webhooks.mjs';

// Put together here, so that this file passes the check itself.
const uuid = ['0a1b2c3d', '1111', '4222', '8333', '444455556666'].join('-');
const usable = {
  'Lark / Feishu': 'https://open.feishu.cn/open-apis/bot/v2/hook/' + uuid,
  WeCom: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=' + uuid,
  DingTalk: 'https://oapi.dingtalk.com/robot/send?access_token=' + 'ab12'.repeat(16),
  Slack: 'https://hooks.slack.com/services/' + ['T0AB12CD3', 'B0AB12CD3', 'aB3'.repeat(8)].join('/'),
  Discord: 'https://discord.com/api/webhooks/' + '1'.repeat(18) + '/' + 'aB3_'.repeat(17),
};

test('finds a usable address and says where', () => {
  for (const [kind, url] of Object.entries(usable)) assert.deepEqual(find(`first\nHOOK="${url}"`), [{ line: 2, kind }]);
  assert.equal(find(usable.Slack.replace('slack.com', 'slack-gov.com')).length, 1);
  assert.equal(find(usable.Discord.replace('/api/', '/api/v10/')).length, 1);
});

test('leaves placeholders alone', () => {
  for (const url of [
    'https://open.larksuite.com/open-apis/bot/v2/hook/YOUR_WEBHOOK_TOKEN',
    'https://open.larksuite.com/open-apis/bot/v2/hook/xxx',
    'https://open.larksuite.com/open-apis/bot/v2/hook...',
    'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=YOUR_WECHAT_KEY',
    'https://oapi.dingtalk.com/robot/send?access_token=YOUR_DINGTALK_TOKEN',
    'https://hooks.slack.com/services/YOUR/SLACK/WEBHOOK',
  ]) assert.deepEqual(find(url), []);
});
