'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { snapshot, writeSnapshot } = require('../mac/chatgpt-usage.cjs');
const { parsePlusQuota, fetchPlusQuota } = require('../WorkbenchKit.js');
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

test('同步不同长度的额度时保留文件标识，短内容覆盖后仍能完整解析', t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'workbench-plus-'));
  const file = path.join(dir, 'chatgpt-plus.json');
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(dir); });
  writeSnapshot(file, data);
  const id = fs.statSync(file).ino;
  for (const next of [{ updatedAt: ms, week: data.week }, data]) {
    writeSnapshot(file, next);
    assert.equal(fs.statSync(file).ino, id);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), next);
  }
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

test('iCloud 暂时不可读时保留最近有效数据，恢复后优先使用较新的版本', async t => {
  const files = new Map();
  let cloud = JSON.stringify(data);
  let download = async () => {};
  let onTimeout;
  global.Timer = { schedule(ms, repeat, callback) {
    assert.equal(ms, 3000);
    onTimeout = callback;
    return { invalidate() {} };
  } };
  const base = { documentsDirectory: () => '/docs', joinPath: (...parts) => parts.join('/') };
  global.FileManager = {
    local: () => ({ ...base, fileExists: p => files.has(p), createDirectory() {},
      readString: p => files.get(p), writeString: (p, s) => files.set(p, s) }),
    iCloud: () => ({ ...base, fileExists: () => cloud !== null,
      readString: () => cloud, downloadFileFromiCloud: download }),
  };
  t.after(() => { delete global.FileManager; delete global.Timer; });
  download = async () => { throw Error('offline'); };
  const first = await fetchPlusQuota(now);
  assert.equal(first.week.used, 0);
  assert.equal(first.stale, true);
  cloud = null;
  const missing = await fetchPlusQuota(new Date(ms + 61000));
  assert.equal(missing.stale, true);
  assert.equal(missing.five, undefined);
  assert.equal(missing.week.used, 0);
  download = () => new Promise(() => {});
  const pending = fetchPlusQuota(now);
  onTimeout();
  assert.equal((await pending).week.used, 0);
  download = async () => {};
  cloud = '{';
  assert.equal((await fetchPlusQuota(now)).five.used, 100);
  cloud = JSON.stringify({ ...data, updatedAt: ms - 1000, five: { used: 50 } });
  assert.equal((await fetchPlusQuota(now)).five.used, 100);
  cloud = JSON.stringify({ ...data, updatedAt: ms + 1000, five: { used: 30 } });
  const latest = await fetchPlusQuota(new Date(ms + 2000));
  assert.equal(latest.five.used, 30);
  assert.equal(latest.stale, false);
  cloud = null;
  const expired = await fetchPlusQuota(new Date(ms + 86400000 + 2000));
  assert.equal(expired.updatedAt, undefined);
  assert.equal(expired.error, 'iCloud 未见文件');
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
  assert.match(render('medium', 'bad'), /文件格式异常/);
  assert.match(render('medium', 'missing'), /iCloud 未见文件/);
  for (const f of ['small', 'inline', 'circular', 'rect']) assert.doesNotMatch(render(f, 'ok'), /ChatGPT Plus/);
});
