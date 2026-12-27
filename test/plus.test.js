'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { snapshot } = require('../mac/chatgpt-usage.cjs');
const { parsePlusQuota } = require('../WorkbenchKit.js');
const now = new Date('2026-12-28T00:00:00Z');
const ms = now.getTime();
const five = { usedPercent: 100, windowDurationMins: 300, resetsAt: ms / 1000 + 60 };
const week = { usedPercent: 0, windowDurationMins: 10080, resetsAt: ms / 1000 + 86400 };
const bucket = { limitId: 'codex', planType: 'plus', primary: week, secondary: five, credits: { balance: 123 } };
const data = snapshot({ rateLimitsByLimitId: { codex: bucket }, accountId: 'private' }, ms);

test('按时长识别窗口，秒转毫秒，快照只写百分比和时间', () => {
  assert.deepEqual(data, { updatedAt: ms, five: { used: 100, resetAt: ms + 60000 }, week: { used: 0, resetAt: ms + 86400000 } });
  assert.deepEqual(snapshot({ rateLimits: bucket }, ms), data);
  const q = parsePlusQuota(data, now);
  assert.equal(q.five.used, 100);
  assert.equal(q.week.used, 0);
  assert.equal(q.week.resetAt.getTime(), ms + 86400000);
  assert.equal(q.stale, false);
});

test('不同套餐、其他额度以及无效窗口不冒充 Plus 额度', () => {
  for (const change of [{ planType: 'free' }, { limitId: 'other' },
    { primary: { ...five, usedPercent: -1 }, secondary: { ...week, windowDurationMins: 60 } }]) {
    assert.throws(() => snapshot({ rateLimits: { ...bucket, ...change } }));
  }
  assert.equal(parsePlusQuota({ ...data, five: { used: 101 }, week: { used: null } }, now), null);
  assert.equal(parsePlusQuota({ ...data, updatedAt: ms + 600000 }, now), null);
});

test('重置后只隐藏已过期窗口，旧数据标记缓存，24 小时后整体失效', () => {
  assert.equal(parsePlusQuota(data, new Date(ms + 60000)).five, undefined);
  const q = parsePlusQuota(data, new Date(ms + 45 * 60000));
  assert.equal(q.stale, true);
  assert.equal(q.week.used, 0);
  assert.equal(parsePlusQuota({ ...data, week: { used: 3 } }, new Date(ms + 86400000)), null);
});

function render(family, mode) {
  const out = execFileSync(process.execPath, [require.resolve('./mock-run'), 'Workbench', family], {
    encoding: 'utf8', env: { ...process.env, LIVE: '', PLUS: mode },
  });
  assert.doesNotMatch(out, /工作台出错了|Pasteboard/);
  assert.match(out, /元素总数/);
  return out;
}

test('中、大组件底部显示共享剩余，支持过期、损坏和缺失，其他尺寸不显示', () => {
  const medium = render('medium', 'ok');
  assert.match(medium, /DeepSeek[\s\S]+ChatGPT Plus · Codex[\s\S]+余75%[\s\S]+余60%/);
  assert.match(render('large', 'stale'), /共享额度.+缓存[\s\S]+余75%[\s\S]+重置[\s\S]+余60%[\s\S]+重置/);
  const reset = render('large', 'reset');
  assert.doesNotMatch(reset, /余75%/);
  assert.match(reset, /待同步[\s\S]+余60%/);
  for (const mode of ['bad', 'missing']) assert.match(render('medium', mode), /共享额度待同步/);
  for (const f of ['small', 'inline', 'circular', 'rect']) assert.doesNotMatch(render(f, 'ok'), /ChatGPT Plus/);
});
