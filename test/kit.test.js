'use strict';
/*
 * 本地测试（只在 Mac 上用，无需放进 Scriptable）：
 *   node test/kit.test.js [HKO表格目录]
 * 用香港天文台（HKO）2024–2028 年公历-农历对照表逐日校验农历、节气与农历节日。
 * 表格下载：https://www.hko.gov.hk/en/gts/time/calendar/text/files/T2026e.txt （改年份即可）
 * 不提供目录时只跑不依赖 HKO 数据的用例。
 */
const fs = require('fs');
const path = require('path');
const kit = require(path.join(__dirname, '..', 'WorkbenchKit.js'));

let pass = 0, fail = 0;
function check(label, actual, expected) {
  const ok = actual === expected;
  if (ok) pass++; else fail++;
  if (!ok) console.log(`  ✗ ${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
const ymd = d => `${d.getFullYear()}-${kit.pad2(d.getMonth() + 1)}-${kit.pad2(d.getDate())}`;

// ───── 1. 农历基本用例（与系统日历一致） ─────
console.log('[农历]');
const L = s => kit.lunarOf(new Date(`${s}T12:00:00`));
let l = L('2025-01-29');
check('2025-01-29 月', l.month, 1); check('2025-01-29 日', l.day, 1); check('干支', l.ganZhi, '乙巳'); check('生肖', l.zodiac, '蛇');
l = L('2026-02-17'); check('2026-02-17 春节', `${l.month}-${l.day}`, '1-1'); check('丙午', l.ganZhi, '丙午');
l = L('2025-07-25'); check('2025-07-25 闰六月', `${l.leap}-${l.month}-${l.day}`, 'true-6-1');
check('lunarText 2026-12-23', kit.lunarText(new Date(2026, 11, 23, 9)), '冬月十五');
check('lunarText 2025-01-29', kit.lunarText(new Date(2025, 0, 29, 9)), '正月初一');
check('lunarFullText 2025-01-29', kit.lunarFullText(new Date(2025, 0, 29, 9)), '正月初一 · 乙巳蛇年');
l = L('2027-02-06'); check('2027-02-06 春节（ICU 临界年份）', `${l.month}-${l.day}`, '1-1'); check('2027 丁未羊年', `${l.ganZhi}${l.zodiac}`, '丁未羊');
l = L('2033-12-22'); check('2033 闰冬月', `${l.leap}-${l.month}`, 'true-11');

// ───── 2. 与 HKO 对照表逐日比对 ─────
const dir = process.argv[2];
if (dir && fs.existsSync(dir)) {
  console.log('[HKO 逐日比对]');
  const lunarByDay = {}; // 'YYYY-MM-DD' → { month, day, leap }
  for (let y = 2024; y <= 2033; y++) {
    const f = path.join(dir, `T${y}e.txt`);
    if (!fs.existsSync(f)) { if (y <= 2028) console.log('  缺少', f); continue; }
    let month = 0, day = 0, seenMonths = new Set(), leap = false;
    for (const ln of fs.readFileSync(f, 'utf8').split('\n')) {
      const cols = ln.split(/\s{2,}/);
      const m = cols[0] && cols[0].match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
      if (!m || cols.length < 2) continue;
      const c = cols[1].trim();
      const mm = c.match(/^(\d+)(?:st|nd|rd|th) Lunar Month$/);
      if (mm) {
        const num = +mm[1];
        leap = num !== 1 && seenMonths.has(num); // 同一月份再次出现 = 闰月
        month = num; day = 1; seenMonths.add(num);
        if (num === 1) seenMonths = new Set([1]);
        lunarByDay[`${m[1]}-${kit.pad2(+m[2])}-${kit.pad2(+m[3])}`] = { month, day, leap };
      } else if (/^\d+$/.test(c) && month) {
        day = +c;
        lunarByDay[`${m[1]}-${kit.pad2(+m[2])}-${kit.pad2(+m[3])}`] = { month, day, leap };
      }
    }
  }
  let bad = 0, total = 0;
  for (const [key, hko] of Object.entries(lunarByDay)) {
    const [y, mo, d] = key.split('-').map(Number);
    const r = kit.lunarOf(new Date(y, mo - 1, d, 12));
    total++;
    if (r.month !== hko.month || r.day !== hko.day || r.leap !== hko.leap) {
      bad++; if (bad <= 10) console.log(`  ✗ ${key} HKO ${hko.leap ? '闰' : ''}${hko.month}月${hko.day}日  vs  ${r.leap ? '闰' : ''}${r.month}月${r.day}日`);
    }
  }
  console.log(`  农历逐日：${total - bad}/${total} 一致`);
  if (bad) fail++; else pass++;

  // 农历节日：从 HKO 逐日数据推导，与 eventsOfYear 比对
  const want = { '春节': [1, 1], '元宵节': [1, 15], '端午节': [5, 5], '七夕节': [7, 7], '中秋节': [8, 15], '重阳节': [9, 9], '腊八节': [12, 8] };
  let fbad = 0, ftotal = 0;
  for (let y = 2024; y <= 2032; y++) {
    const evs = kit.eventsOfYear(y).filter(e => e.kind === 'lunar');
    for (const [name, [mo, dy]] of Object.entries(want)) {
      const hits = Object.entries(lunarByDay).filter(([k, v]) => k.startsWith(`${y}-`) && !v.leap && v.month === mo && v.day === dy).map(([k]) => k);
      if (!hits.length) continue;
      const mine = evs.filter(e => e.name === name).map(e => ymd(e.date));
      ftotal++;
      if (mine.length !== 1 || mine[0] !== hits[0]) { fbad++; console.log(`  ✗ ${y} ${name}: HKO ${hits[0]} vs ${mine.join(',')}`); }
    }
    if (y >= 2025) { // 除夕 = 当年春节的前一天（按公历年归属）
      const spring = Object.entries(lunarByDay).find(([k, v]) => k.startsWith(`${y}-`) && !v.leap && v.month === 1 && v.day === 1);
      if (spring) {
        const [ny, nm, nd] = spring[0].split('-').map(Number);
        const expect = new Date(ny, nm - 1, nd - 1, 12);
        const mine = evs.filter(e => e.name === '除夕').map(e => ymd(e.date));
        ftotal++;
        if (mine.length !== 1 || mine[0] !== ymd(expect)) { fbad++; console.log(`  ✗ ${y}年列表 除夕: 期望 ${ymd(expect)} vs ${mine.join(',')}`); }
      }
    }
  }
  console.log(`  农历节日：${ftotal - fbad}/${ftotal} 一致`);
  if (fbad) fail++; else pass++;
} else {
  console.log('[HKO 逐日比对] 跳过（未提供目录）');
}

// ───── 3. 节气 ─────
console.log('[节气]');
const t2026 = kit.solarTerms(2026);
check('2026 立春', ymd(t2026[2].date), '2026-02-04');
check('2026 雨水(临近午夜)', ymd(t2026[3].date), '2026-02-18');
check('2026 冬至', ymd(t2026[23].date), '2026-12-22');
check('2025 冬至', ymd(kit.solarTerms(2025)[23].date), '2025-12-21');
check('节气数', t2026.length, 24);
check('2026 立春时刻', typeof t2026[2].time, 'string');

// ───── 4. 节日排期 ─────
console.log('[节日]');
const now = new Date(2026, 11, 23, 9);
const up = kit.upcomingEvents(now, 4, ['lunar', 'solar']).map(e => `${e.name}@${ymd(e.date)}+${e.days}`);
check('2026-12-23 起最近节日', up.join(' | '), '平安夜@2026-12-24+1 | 圣诞节@2026-12-25+2 | 元旦@2027-01-01+9 | 腊八节@2027-01-15+23');
const nt = kit.nextTerm(now);
check('2026-12-23 下一节气', `${nt.name}@${ymd(nt.date)}+${nt.days}`, '小寒@2027-01-05+13');
const tt = kit.todayTerm(new Date(2026, 11, 22, 9));
check('2026-12-22 今日节气', tt && tt.name, '冬至');
const md = kit.eventsOfYear(2026).find(e => e.name === '母亲节');
check('2026 母亲节', ymd(md.date), '2026-05-10');

// ───── 5. 天气与渲染辅助（纯函数部分） ─────
console.log('[天气辅助]');
check('tempColor 冷=蓝 / 热=橙 / 中=正文', [kit.tempColor(2, { blue: 'B', orange: 'O', text: 'T' }), kit.tempColor(31, { blue: 'B', orange: 'O', text: 'T' }), kit.tempColor(15, { blue: 'B', orange: 'O', text: 'T' })].join(''), 'BOT');
check('hasWeather(null)', kit.hasWeather(null), false);
check('hasWeather({error})', kit.hasWeather({ error: 'network' }), false);
check('weatherHint(network)', kit.weatherHint({ error: 'network' }), '联网失败，请检查网络权限');
check('默认城市已写死', kit.CONFIG.city, '台江区');
check('weatherHint(可用)', kit.weatherHint({ now: { temp: 1 } }), null);
check('weatherHint(没配 Key)', kit.weatherHint({ error: 'config' }), '还没设置和风天气 Key');
// 和风天气现象代码 → 图标
check('qwxSymbol 晴/雨/雪/夜', [kit.qwxSymbol('100'), kit.qwxSymbol('305'), kit.qwxSymbol('400'), kit.qwxSymbol('150')].join(' '), 'sun.max cloud.drizzle cloud.snow moon.stars');
check('qwxSymbol 未知代码兜底', kit.qwxSymbol('999'), 'cloud');
// 和风凭证：读写钥匙串（setQweatherCreds 会规范化 host）
{
  const fake = new Map();
  const oldKeychain = globalThis.Keychain;
  globalThis.Keychain = { contains: k => fake.has(k), get: k => fake.get(k), set: (k, v) => fake.set(k, v), remove: k => fake.delete(k) };
  check('默认没有凭证', JSON.stringify(kit.qweatherCreds()), '{"host":"","key":""}');
  kit.setQweatherCreds('https://abc.qweatherapi.com/', ' KEY-1 ');
  check('保存凭证（去掉协议和斜杠）', JSON.stringify(kit.qweatherCreds()), '{"host":"abc.qweatherapi.com","key":"KEY-1"}');
  kit.setQweatherCreds('', '');
  check('清除凭证', JSON.stringify(kit.qweatherCreds()), '{"host":"","key":""}');
  globalThis.Keychain = oldKeychain;
}
check('不再导出 Things 相关函数', ['parseThingsLines', 'classifyTodos', 'renderTodos', 'saveThings'].some(k => k in kit), false);

// ───── 6. GLM Coding Plan 额度（返回样例取自开源项目 CodexBar 的测试夹具） ─────
console.log('[GLM 额度]');
{
  const now = new Date(2026, 11, 25, 6, 30);
  const ms = h => now.getTime() + h * 3600000;
  const pro = { code: 200, msg: 'success', success: true, data: { planName: 'Pro', limits: [
    { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 25, nextResetTime: ms(2) + 13 * 60000 },
    { type: 'TOKENS_LIMIT', unit: 6, number: 1, percentage: 9, nextResetTime: ms(72) },
    { type: 'TIME_LIMIT', unit: 5, number: 1, usage: 1000, currentValue: 224, remaining: 776, percentage: 22, usageDetails: [] } ] } };
  let q = kit.parseGlmQuota(pro, now);
  check('Pro 5小时 已用', q.five.used, 25); check('Pro 周 已用', q.week.used, 9);
  check('Pro 套餐名', q.plan, 'Pro'); check('Pro 5小时 重置文字', kit.resetText(q.five.resetAt, now), '2 小时 13 分后 · 08:43');
  check('Pro 周 重置文字', kit.resetText(q.week.resetAt, now), '3 天后 · 12月28日 06:30');
  const lite = { code: 200, data: { level: 'lite', limits: [
    { type: 'CREDIT_LIMIT', unit: 3, number: 5, usage: 2000, currentValue: 100, remaining: 1900, percentage: 5, nextResetTime: ms(2) - 80 * 60000 },
    { type: 'CREDIT_LIMIT', unit: 6, number: 1, usage: 10000, currentValue: 1000, remaining: 9000, percentage: 10, nextResetTime: ms(24) } ] } };
  q = kit.parseGlmQuota(lite, now);
  check('Lite 5小时 用计数计算', Math.round(q.five.used * 10) / 10, 5); check('Lite 周 用计数计算', q.week.used, 10);
  check('Lite 套餐名取 level', q.plan, 'lite'); check('Lite 5小时 重置文字', kit.resetText(q.five.resetAt, now), '40 分钟后 · 07:10');
  // 接口不认这个 Key
  q = kit.parseGlmQuota({ code: 401, msg: 'invalid token' }, now);
  check('鉴权失败 → format + 详情', `${q.error} | ${q.detail}`, 'format | 接口没有返回额度数据（code=401：invalid token）');
  q = kit.parseGlmQuota({ code: 200, data: { limits: [] } }, now);
  check('空 limits → format', q.error, 'format');
  // 5 小时窗口的重置时间不可能在 10 小时后
  q = kit.parseGlmQuota({ data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 10, nextResetTime: ms(10) }] } }, now);
  check('离谱的重置时间被丢弃', q.five.resetAt, null);
  // 重置文字的边界
  const t = h => kit.resetText(new Date(now.getTime() + h * 3600000), now);
  check('刚好 5 小时', t(5), '5 小时后 · 11:30'); check('26 小时（明天）', t(26), '1 天 2 小时后 · 明天 08:30');
  const late = new Date(2026, 11, 25, 23, 50);
  check('跨午夜的 37 分钟', kit.resetText(new Date(late.getTime() + 37 * 60000), late), '37 分钟后 · 明天 00:27');
  check('没有重置时间', kit.resetText(null, now), '');
  // 用量配色
  const T = { green: 'G', orange: 'O', red: 'R' };
  check('配色 绿/橙/红', [kit.usageColor(49, T), kit.usageColor(50, T), kit.usageColor(80, T)].join(''), 'GOR');
}

// ───── 7. DeepSeek 余额解析 ─────
console.log('[DeepSeek 余额]');
{
  const b = kit.parseDeepseekBalance({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] });
  check('解析 CNY 余额', `${b.currency} ${b.total} 赠金${b.granted} 充值${b.toppedUp}`, 'CNY 110 赠金10 充值100');
  const usd = kit.parseDeepseekBalance({ balance_infos: [{ currency: 'USD', total_balance: '5.5' }, { currency: 'CNY', total_balance: '12.3' }] });
  check('多币种优先 CNY', `${usd.currency} ${usd.total}`, 'CNY 12.3');
  check('空返回 → format', kit.parseDeepseekBalance({ balance_infos: [] }).error, 'format');
  check('余额不是数字 → format', kit.parseDeepseekBalance({ balance_infos: [{ currency: 'CNY', total_balance: 'abc' }] }).error, 'format');
  check('moneyText CNY/USD', kit.moneyText(110, 'CNY') + ' ' + kit.moneyText(5.5, 'USD'), '¥110.00 $5.50');
  const fake = new Map();
  const oldKeychain = globalThis.Keychain;
  globalThis.Keychain = { contains: k => fake.has(k), get: k => fake.get(k), set: (k, v) => fake.set(k, v), remove: k => fake.delete(k) };
  check('DeepSeek Key 默认没有', JSON.stringify([kit.deepseekApiKey(), kit.glmApiKey()]), '["",""]');
  kit.setDeepseekApiKey(' sk-ds-1 ');
  check('保存 DeepSeek Key', kit.deepseekApiKey(), 'sk-ds-1');
  kit.setDeepseekApiKey('');
  check('删除 DeepSeek Key', kit.deepseekApiKey(), '');
  globalThis.Keychain = oldKeychain;
}

// ───── 8. 今天 vs 昨天温度 ─────
console.log('[今天 vs 昨天]');
{
  check('更热', JSON.stringify(kit.todayVsYesterday(25.4, { hi: 22 })), '{"diff":3,"text":"比昨天热 3°"}');
  check('更冷', kit.todayVsYesterday(18, { hi: 23 }).text, '比昨天冷 5°');
  check('差不多', kit.todayVsYesterday(22, { hi: 22 }).text, '和昨天差不多');
  check('没有昨天数据', kit.todayVsYesterday(22, null), null);
  check('今天温度缺失', kit.todayVsYesterday(NaN, { hi: 22 }), null);
  // 本地「昨天最高温」记录（文件缓存）
  const oldFm = globalThis.FileManager;
  const files = new Map();
  globalThis.FileManager = { local: () => ({ documentsDirectory: () => '/docs', joinPath: (...p) => p.join('/'), fileExists: p => files.has(p),
    createDirectory() {}, readString: p => files.get(p), writeString: (p, t) => files.set(p, t), modificationDate: () => new Date() }) };
  const today = new Date(2026, 11, 26, 9);
  kit.recordDayHi(11.4, today, 4.2);
  kit.recordDayHi(9.6, new Date(2026, 11, 25, 9), 3.1);
  check('记下今天的高低温', files.get('/docs/workbench/day-hi.json'), '{"2026-12-25":{"hi":10,"lo":3},"2026-12-26":{"hi":11,"lo":4}}');
  check('读回昨天最高温', kit.savedYesterdayHi(today), 10);
  check('读回昨天最低温', kit.savedYesterdayLo(today), 3);
  check('没有昨天记录 → null', kit.savedYesterdayHi(new Date(2026, 11, 24, 9)), null);
  // 高低温一起比
  check('两者都比', JSON.stringify(kit.bothVsYesterday({ hi: 11, lo: 4 }, { hi: 10, lo: 3 })), '{"hi":{"diff":1,"text":"最高温 +1°"},"lo":{"diff":1,"text":"最低温 +1°"},"text":"最高温 +1° · 最低温 +1°"}');
  check('最更高最更低', kit.bothVsYesterday({ hi: 12, lo: 2 }, { hi: 10, lo: 3 }).text, '最高温 +2° · 最低温 -1°');
  check('只有最高温', kit.bothVsYesterday({ hi: 12 }, { hi: 10, lo: null }).text, '最高温 +2°');
  check('两边都没有', kit.bothVsYesterday({ hi: null, lo: null }, { hi: null, lo: null }), null);
  globalThis.FileManager = oldFm;
}

console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
