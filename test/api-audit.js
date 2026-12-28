'use strict';
/*
 * API 审计（Mac 上用）：node test/api-audit.js
 *
 * 目的：把「脚本实际怎么用 Scriptable API」和「官方文档里每个类的属性/方法清单」逐项比对，
 * 一次性找出：把属性当方法调、把方法当属性赋值、用了文档里不存在的成员。
 *
 * 做法两步：
 *   1) 抓取 https://scriptable.app/docs/reference/<page>，解析每个类的 属性 / 实例方法 / 静态方法 / 构造函数
 *   2) 用「只记录、不假设形状」的 Proxy 模拟环境，把各脚本在全部组件尺寸下跑一遍，记录每一次成员访问
 *      （实例属性按文档先置默认值 0，这样脚本里的 typeof 判断走的是和真机一致的分支）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

// ───────── 与 Scriptable 一致的 JavaScript 环境 ─────────
// Scriptable 跑在裸的 JavaScriptCore 上，没有浏览器/Node 的这些全局函数（真机上报错：Can't find variable: setTimeout）。
// 2026-12-25 的教训：Mac 上自带 setTimeout，把「请求发出前就被定时器代码打断」的 bug 掩盖了好几轮。
// 所以这里把它们全部删掉，脚本一用就会在本地测试里报错；测试框架自己要用的话，用下面捕获的原生引用。
const nativeSetTimeout = globalThis.setTimeout;
const nativeClearTimeout = globalThis.clearTimeout;
const nativeFetch = globalThis.fetch;
// （queueMicrotask 不在这里删：Mac 上 Node 的网络库内部要用它，改由静态扫描禁止脚本使用）
for (const k of ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'fetch', 'XMLHttpRequest', 'WebSocket', 'window', 'document']) {
  Object.defineProperty(globalThis, k, { value: undefined, configurable: true, writable: true });
}

// 测试工具自己联网用这个（Node 的 https 模块），不要用全局 fetch —— 它内部依赖被保护机制删掉的定时器
function httpsGetText(url, redirects = 4) {
  return new Promise((resolve, reject) => {
    require('https').get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(httpsGetText(new URL(res.headers.location, url).href, redirects - 1));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => { data += c; });
      res.on('end', () => (res.statusCode === 200 ? resolve(data) : reject(new Error(`HTTP ${res.statusCode} for ${url}`))));
    }).on('error', reject);
  });
}

// Scriptable 的定时器（文档：schedule(间隔, 是否重复, 回调) 返回 Timer 对象，不是 Promise）
globalThis.Timer = class Timer {
  constructor() { this.timeInterval = 0; this.repeats = false; }
  invalidate() { this._t && nativeClearTimeout(this._t); }
  schedule(cb) { this._t = nativeSetTimeout(cb, this.timeInterval); return this; }
  static schedule(interval, repeats, cb) { const t = new Timer(); t.timeInterval = interval; t.repeats = repeats; return t.schedule(cb); }
};


const ROOT = path.join(__dirname, '..');
const CACHE = path.join(os.tmpdir(), 'scriptable-ref-cache');

const PAGE_OF = {
  ListWidget: 'listwidget', 'ListWidget#': 'listwidget', WidgetStack: 'widgetstack', 'WidgetStack#': 'widgetstack',
  WidgetText: 'widgettext', 'WidgetText#': 'widgettext', WidgetImage: 'widgetimage', 'WidgetImage#': 'widgetimage',
  WidgetSpacer: 'widgetspacer', WidgetDate: 'widgetdate', SFSymbol: 'sfsymbol', Font: 'font',
  Color: 'color', 'Color#': 'color', Size: 'size', 'Size#': 'size', Device: 'device', Location: 'location',
  FileManager: 'filemanager', 'FileManager#': 'filemanager', Alert: 'alert', 'Alert#': 'alert',
  Notification: 'notification', 'Notification#': 'notification', Request: 'request', 'Request#': 'request',
  CallbackURL: 'callbackurl', 'CallbackURL#': 'callbackurl', Pasteboard: 'pasteboard', Safari: 'safari',
  Script: 'script', args: 'args', config: 'config', Keychain: 'keychain',
};
const PAGES = [...new Set(Object.values(PAGE_OF))];

// ───────── 1. 文档解析 ─────────
function htmlToText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/pre|\/section|\/dd|\/dt)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .split('\n').map(l => l.trim()).filter(Boolean);
}
function parseMembers(lines) {
  const props = new Set(), methods = new Set(), statics = new Set(), ctors = new Set();
  for (const l of lines) {
    let m;
    if ((m = /^static ([A-Za-z]+)\(/.exec(l))) statics.add(m[1]);
    else if ((m = /^new ([A-Za-z]+)\(/.exec(l))) ctors.add(m[1]);
    else if ((m = /^([a-z][A-Za-z]*)\([^)]*\)(?::\s*\S.*)?$/.exec(l))) methods.add(m[1]);
    else if ((m = /^([a-z][A-Za-z]*): ([A-Za-z<\[{"].*)$/.exec(l))) props.add(m[1]);
  }
  return { props, methods, statics, ctors };
}
async function loadDocs() {
  fs.mkdirSync(CACHE, { recursive: true });
  const docs = {};
  for (const p of PAGES) {
    const f = path.join(CACHE, `${p}.txt`);
    let lines;
    if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 7 * 86400000) {
      lines = fs.readFileSync(f, 'utf8').split('\n');
    } else {
      lines = htmlToText(await httpsGetText(`https://scriptable.app/docs/reference/${p}`));
      fs.writeFileSync(f, lines.join('\n'));
    }
    docs[p] = parseMembers(lines);
  }
  return docs;
}

// ───────── 2. 记录型模拟环境 ─────────
const DOCS = {}; // page → { props, methods, statics, ctors }（loadDocs 后填充）
const usage = new Map(); // kind|member → { kind, member, call, get, set }
const INTERNAL = new Set(['then', 'catch', 'finally', 'toJSON', 'constructor', 'inspect', 'valueOf', 'toString', 'length', 'prototype', 'name']);
function rec(kind, member, access) {
  const k = `${kind}|${member}`;
  const e = usage.get(k) || { kind, member, call: 0, get: 0, set: 0 };
  e[access]++;
  usage.set(k, e);
}
/** 按文档给实例的属性设默认值（0），让脚本的 typeof 判断走和真机一致的分支 */
function withDocDefaults(kind, inst) {
  const d = DOCS[PAGE_OF[kind]];
  if (d) for (const prop of d.props) if (!(prop in inst)) inst[prop] = 0;
  return inst;
}
function wrap(kind, target) {
  return new Proxy(target, {
    get(t, k) {
      if (typeof k === 'symbol') return t[k];
      rec(kind, k, 'get');
      const v = t[k];
      if (typeof v === 'function') return (...a) => { rec(kind, k, 'call'); return v.apply(t, a); };
      if (v === undefined) return () => { rec(kind, k, 'call'); }; // 不假设形状：未知成员也照常记录（稍后与文档比对）
      return v;
    },
    set(t, k, v) { if (typeof k !== 'symbol') rec(kind, k, 'set'); t[k] = v; return true; },
  });
}
function wrapClass(kind, Cls) {
  return new Proxy(Cls, {
    construct(t, a) {
      rec(kind, kind, 'call'); // 构造：记为 kind.kind()
      return wrap(`${kind}#`, withDocDefaults(kind, new t(...a)));
    },
    get(t, k) {
      if (typeof k === 'symbol') return t[k];
      rec(kind, k, 'get');
      const v = t[k];
      if (typeof v === 'function') return (...a) => { rec(kind, k, 'call'); return v.apply(t, a); };
      return v;
    },
  });
}

class Element {
  addText(s) { return el('WidgetText', { text: s }); }
  addStack() { return el('WidgetStack', {}); }
  addImage() { return el('WidgetImage', {}); }
  addSpacer() { return el('WidgetSpacer', {}); }
  addDate() { return el('WidgetDate', {}); }
  setPadding() {}
  layoutHorizontally() {} layoutVertically() {} topAlignContent() {} centerAlignContent() {} bottomAlignContent() {}
  centerAlignText() {} leftAlignText() {} rightAlignText() {}
  async presentSmall() {} async presentMedium() {} async presentLarge() {}
}
const el = (kind, extra) => wrap(kind, withDocDefaults(kind, Object.assign(new Element(), extra)));
const WX = {
  latitude: 31.2, longitude: 121.4, timezone: 'Asia/Shanghai',
  current: { time: '2026-12-23T07:00', temperature_2m: 8.4, apparent_temperature: 6.2, relative_humidity_2m: 55, precipitation_probability: 65, weather_code: 2 },
  hourly: { time: ['2026-12-23T07:00', '2026-12-23T08:00'], temperature_2m: [7, 8], precipitation_probability: [10, 20], weather_code: [2, 3] },
  daily: { time: ['2026-12-23', '2026-12-24'], temperature_2m_max: [11, 9], temperature_2m_min: [3, 2], weather_code: [2, 61] },
};
const files = new Map();
const keychain = new Map();
let GLM_MODE = 'pro';
const GLM_FIXTURES = { // 返回样例取自开源项目 CodexBar 的测试夹具
  pro: () => ({ code: 200, msg: 'success', success: true, data: { planName: 'Pro', limits: [
    { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 25, nextResetTime: Date.now() + 133 * 60000 },
    { type: 'TOKENS_LIMIT', unit: 6, number: 1, percentage: 9, nextResetTime: Date.now() + 3 * 86400000 },
    { type: 'TIME_LIMIT', unit: 5, number: 1, usage: 1000, currentValue: 224, remaining: 776, percentage: 22, usageDetails: [] },
  ] } }),
  lite: () => ({ code: 200, msg: 'success', success: true, data: { level: 'lite', limits: [
    { type: 'CREDIT_LIMIT', unit: 3, number: 5, usage: 2000, currentValue: 100, remaining: 1900, percentage: 5, nextResetTime: Date.now() + 40 * 60000 },
    { type: 'CREDIT_LIMIT', unit: 6, number: 1, usage: 10000, currentValue: 1000, remaining: 9000, percentage: 10, nextResetTime: Date.now() + 86400000 },
  ] } }),
};
const QW_CURRENT = { metadata: { tag: 't' }, validTime: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  condition: { text: '少云', code: '102' }, temperature: { value: 31.71, unit: '°C' }, feelsLike: { value: 33.64, unit: '°C' },
  humidity: 0.69, wind: { direction: { degree: 226, compass: 'sw' }, speed: { value: 4.74, unit: 'm/s' }, scale: 3 },
  precipitation: { amount: { value: 0, unit: 'mm' }, type: 'none' }, pressure: { value: 1001.5, unit: 'hPa' }, cloudCover: 0.05, uvIndex: 3 };
const QW_HIST = { metadata: { tag: 't' }, hours: Array.from({ length: 24 }, (_, i) => ({
  forecastTime: new Date(Date.now() - 86400000 + i * 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z'), temperature: { value: 20 + (i % 5), unit: '°C' } })) };
const QW_HOURLY = { metadata: { tag: 't' }, hours: Array.from({ length: 8 }, (_, i) => ({
  forecastTime: new Date(Date.now() + (i + 1) * 3600000 - 60000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  condition: { text: '阴', code: '104' }, temperature: { value: 31.12, unit: '°C' }, feelsLike: { value: 34.31, unit: '°C' },
  humidity: 0.76, precipitation: { amount: { value: 0.1, unit: 'mm' }, probability: 0.31, type: 'rain' } })) };
const QW_DAILY = { metadata: { tag: 't' }, days: Array.from({ length: 3 }, (_, i) => ({
  forecastStartTime: new Date(new Date(new Date().setHours(0, 0, 0, 0)).getTime() + i * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  temperatureMax: { value: 29.94, unit: '°C' }, temperatureMin: { value: 20.93, unit: '°C' },
  daytime: { condition: { text: '小雨', code: '305' } }, nighttime: { condition: { text: '晴间多云', code: '103' } } })) };
let alertAnswers = [0]; // 每次弹窗依次“点”第几个按钮
let battery = { level: 0.82, charging: false };
const reportedErrors = []; // 脚本自己捕获并上报的错误（弹窗内容）

class ListWidget extends Element {}
class Color { constructor(hex) { this.hex = hex; } }
class Size { constructor(w, h) { this.w = w; this.h = h; } }
class Alert extends Element {
  constructor() { super(); this.fields = []; }
  addAction() {} addCancelAction() {}
  addTextField(placeholder, text) { this.fields.push(text || ''); return { placeholder }; }
  // 模拟用户输入：文本框原本为空时，当作用户粘贴了一个新 Key
  textFieldValue(i) { const v = this.fields[i]; return v && v.trim() ? v.trim() : (this._ds ? 'DS-TEST-KEY' : 'NEW-KEY-123'); }
  async presentSheet() { return alertAnswers.length > 1 ? alertAnswers.shift() : alertAnswers[0]; }
  async presentAlert() { return alertAnswers.length > 1 ? alertAnswers.shift() : alertAnswers[0]; }
}
class Notification extends Element { async schedule() {} }
class Request extends Element {
  async loadJSON() {
    if (this.url.includes('deepseek.com/user/balance')) {
      const auth = (this.headers && this.headers.Authorization) || '';
      if (!auth) throw new Error('缺少 Authorization');
      if (auth.indexOf('DS-TEST-KEY') < 0) throw new Error('HTTP 401');
      return { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] };
    }
    if (this.url.includes('quota/limit')) { // GLM 额度接口：校验鉴权头，按场景返回
      const auth = (this.headers && this.headers.Authorization) || '';
      if (!auth) throw new Error('缺少 Authorization');
      if (GLM_MODE === 'error') throw new Error('HTTP 401');
      if (GLM_MODE === 'empty') return { code: 200, msg: 'success', data: { limits: [] } };
      return GLM_FIXTURES[GLM_MODE === 'lite' ? 'lite' : 'pro']();
    }
    if (this.url.includes('/geo/v2/city/lookup')) {
      if (this.url.includes('xyzq')) throw new Error('HTTP 400');
      return { code: '200', location: [{ name: '上海', id: '101020100', lat: '31.23', lon: '121.47', adm2: '上海', adm1: '上海市', country: '中国' }] };
    }
    if (this.url.includes('/weather/v1/')) {
      const k = (this.headers && this.headers['X-QW-Api-Key']) || '';
      if (!k) throw new Error('HTTP 401');
      if (this.url.includes('/weather/v1/current/')) return QW_CURRENT;
      if (this.url.includes('/weather/v1/hourly/')) return QW_HOURLY;
      if (this.url.includes('/weather/v1/daily/')) return QW_DAILY;
      if (this.url.includes('/weather/v1/historical/hourly/')) return QW_HIST;
    }
    if (this.url.includes('ipwho')) return { success: true, latitude: 31.2, longitude: 121.4, city: '上海' };
    if (this.url.includes('ip.sb') || this.url.includes('ipbase')) return { latitude: 31.2, longitude: 121.4, city: 'Shanghai' };
    return WX;
  }
  async loadString() { return '当前 IP：1.2.3.4  来自于：中国 上海 上海  移动'; }
}
class CallbackURL extends Element { addParameter() {} async open() { return true; } }

function install({ family, text, glm, answers }) {
  GLM_MODE = glm || 'pro';
  keychain.clear();
  keychain.set('workbench.qweather.apiHost', 'test-api.qweatherapi.com');
  keychain.set('workbench.qweather.apiKey', 'QW-TEST-KEY');
  keychain.set('workbench.deepseek.apiKey', 'DS-TEST-KEY');
  if (GLM_MODE !== 'nokey') keychain.set('workbench.glm.apiKey', 'TEST-KEY-456');
  alertAnswers = answers || [0];
  files.clear();
  const famArg = { inline: 'accessoryInline', circular: 'accessoryCircular', rect: 'accessoryRectangular' }[family];
  Object.assign(globalThis, {
    ListWidget: wrapClass('ListWidget', ListWidget),
    Font: wrap('Font', { systemFont: s => ({ f: `sys${s}` }), lightSystemFont: s => ({ f: `light${s}` }), mediumSystemFont: s => ({ f: `medium${s}` }), semiboldSystemFont: s => ({ f: `semibold${s}` }), boldSystemFont: s => ({ f: `bold${s}` }) }),
    Color: wrapClass('Color', Color),
    Size: wrapClass('Size', Size),
    SFSymbol: wrap('SFSymbol', { named: n => el('SFSymbol', { image: { symbol: n }, applyFont() {} }) }),
    Device: wrap('Device', { batteryLevel: () => battery.level, isCharging: () => battery.charging, isUsingDarkAppearance: () => false }),
    Location: wrap('Location', { current: async () => ({ latitude: 31.2, longitude: 121.4 }) }),
    FileManager: wrap('FileManager', {
      iCloud: () => wrap('FileManager#', {
        documentsDirectory: () => '/icloud', joinPath: (...p) => p.join('/'), fileExists: () => true,
        async downloadFileFromiCloud() {},
        readString: () => JSON.stringify({ updatedAt: Date.now(), five: { used: 25, resetAt: Date.now() + 60000 }, week: { used: 40 } }),
      }),
      local: () => wrap('FileManager#', {
        documentsDirectory: () => '/docs', joinPath: (...p) => p.join('/'), fileExists: p => files.has(p),
        createDirectory() {}, readString: p => files.get(p), writeString: (p, s) => files.set(p, s), modificationDate: () => new Date(),
      }),
    }),
    Alert: wrapClass('Alert', Alert),
    Notification: wrapClass('Notification', Notification),
    Request: wrapClass('Request', Request),
    CallbackURL: wrapClass('CallbackURL', CallbackURL),
    Keychain: wrap('Keychain', { contains: k => keychain.has(k), get: k => keychain.get(k), set: (k, v) => { keychain.set(k, v); }, remove: k => { keychain.delete(k); } }),
    Pasteboard: wrap('Pasteboard', { copyString(text) { reportedErrors.push(String(text).split('\n').slice(0, 4).join(' | ')); } }),
    Safari: wrap('Safari', { openInApp: async () => true }),
    Script: wrap('Script', { setWidget() {}, complete() {} }),
    config: wrap('config', { runsInWidget: family !== 'app', runsInApp: family === 'app', widgetFamily: family === 'app' ? null : (famArg || family) }),
    args: wrap('args', { shortcutParameter: text || null, widgetParameter: text || '', plainTexts: [] }),
    importModule: name => require(path.join(ROOT, `${String(name).replace(/\.js$/, '')}.js`)),
  });
}

const sleep = ms => new Promise(r => nativeSetTimeout(r, ms));
async function run(script, opts) {
  install(opts);
  const file = path.join(ROOT, `${script}.js`);
  delete require.cache[require.resolve(file)];
  require(file);
  await sleep(150);
}

// ───────── 3. 执行 + 比对 ─────────
(async () => {
  Object.assign(DOCS, await loadDocs());
  console.log(`已解析 ${Object.keys(DOCS).length} 个文档页`);

  const scenarios = [];
  for (const fam of ['small', 'medium', 'large', 'inline', 'circular', 'rect']) scenarios.push(['Workbench', { family: fam, text: 'city=上海' }]);
  scenarios.push(['Workbench', { family: 'large' }]);
  // GLM 额度：没设 Key / 请求失败 / 点数套餐
  scenarios.push(['Workbench', { family: 'medium', glm: 'nokey' }]);
  scenarios.push(['Workbench', { family: 'large', glm: 'error' }]);
  scenarios.push(['Workbench', { family: 'small', glm: 'lite' }]);
  scenarios.push(['Workbench', { family: 'medium', glm: 'empty' }]);
  // 应用内：设置 Key（保存并测试）/ 删除 Key
  scenarios.push(['Workbench', { family: 'app', answers: [4, 0, 0] }]);
  scenarios.push(['Workbench', { family: 'app', answers: [4, 2, 0] }]);
  scenarios.push(['Workbench', { family: 'app', answers: [4, 1] }]);
  // DeepSeek Key：保存并测试 / 删除 / 取消
  scenarios.push(['Workbench', { family: 'app', answers: [5, 0, 0] }]);
  scenarios.push(['Workbench', { family: 'app', answers: [5, 2, 0] }]);
  scenarios.push(['Workbench', { family: 'app', answers: [5, 1] }]);
  // 和风凭证：保存并测试 / 清除
  scenarios.push(['Workbench', { family: 'app', answers: [3, 0, 0] }]);
  scenarios.push(['Workbench', { family: 'app', answers: [3, 2, 0] }]);
  scenarios.push(['Workbench', { family: 'app', answers: [3, 1] }]);
  for (const i of [1, 2, 3]) scenarios.push(['Workbench', { family: 'app', alertIndex: i }]);
  scenarios.push(['Workbench', { family: 'app', alertIndex: 6 }]); // 选「取消」
  scenarios.push(['Workbench-BatteryNotify', { family: 'app', alertIndex: 0 }]);
  battery = { level: 0.15, charging: false }; scenarios.push(['Workbench-BatteryNotify', { family: 'shortcuts' }]);
  battery = { level: 0.85, charging: true }; scenarios.push(['Workbench-BatteryNotify', { family: 'shortcuts' }]);

  let crashed = 0;
  process.on('unhandledRejection', e => { crashed++; console.log(`✗ 未处理的 Promise 异常: ${e && e.message}`); });
  for (const [script, opts] of scenarios) {
    reportedErrors.length = 0;
    try { await run(script, opts); } catch (e) { crashed++; console.log(`✗ 运行崩溃 ${script} ${JSON.stringify(opts)}: ${e.message}`); }
    for (const msg of reportedErrors) { crashed++; console.log(`✗ 脚本内部报错 ${script} ${JSON.stringify(opts)}: ${msg}`); }
  }

  const violations = [];
  // 静态扫描：Scriptable 里不存在的全局函数（注释行除外）
  const FORBIDDEN = /\b(setTimeout|setInterval|clearTimeout|clearInterval|queueMicrotask|fetch|XMLHttpRequest|WebSocket)\s*\(|\b(window|document)\./;
  for (const file of fs.readdirSync(ROOT).filter(f => f.endsWith('.js'))) {
    fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
      if (FORBIDDEN.test(code)) violations.push(`${file}:${i + 1} 用了 Scriptable 没有的全局函数：${code.trim().slice(0, 70)}`);
    });
  }
  const seen = new Set();
  const STATIC_ONLY = new Set(['config', 'args', 'Script', 'Device', 'Location', 'Pasteboard', 'Safari']);
  for (const u of usage.values()) {
    const page = PAGE_OF[u.kind];
    const d = page && DOCS[page];
    if (!d) { violations.push(`未知类型 ${u.kind}`); continue; }
    const isInst = u.kind.endsWith('#');
    const ctorCall = u.member === u.kind.replace(/#$/, '');
    const member = '__member__';
    seen.add(`${u.kind}.${u.member}`);
    if (ctorCall) {
      if (u.call > 0 && !d.ctors.has(u.member)) violations.push(`new ${u.member}() — 文档里没有这个构造函数`);
      continue;
    }
    const m = u.member;
    const known = d.props.has(m) || d.methods.has(m) || d.statics.has(m);
    if (u.get > 0 && !known && !INTERNAL.has(m)) violations.push(`${u.kind}.${m} 读取 — 文档中没有这个成员`);
    if (u.set > 0 && !d.props.has(m)) violations.push(`${u.kind}.${m} 被赋值(${u.set}次) — 文档里${known ? '它是方法，不是属性' : '没有这个成员'}`);
    if (u.call > 0) {
      const okCall = isInst ? d.methods.has(m) : d.statics.has(m) || d.methods.has(m);
      if (!okCall) violations.push(`${u.kind}.${m}() 被调用(${u.call}次) — 文档里${d.props.has(m) ? '它是属性，不是方法' : known ? '它不是方法' : '没有这个成员'}`);
    }
  }
  console.log(`共执行 ${scenarios.length} 个场景，访问了 ${seen.size} 个不同的 API 成员，运行崩溃 ${crashed} 次\n`);
  if (violations.length) {
    console.log(`发现 ${violations.length} 处与文档不符：`);
    for (const v of violations) console.log('  ✗ ' + v);
  } else {
    console.log('✓ 全部用法与官方文档一致');
  }
  const byKind = {};
  for (const k of seen) { const [kind, member] = k.split('.'); (byKind[kind] = byKind[kind] || []).push(member); }
  console.log('\n用到的 API 明细：');
  for (const k of Object.keys(byKind).sort()) console.log(`  ${k.padEnd(16)} ${byKind[k].sort().join(', ')}`);
  process.exit(violations.length || crashed ? 1 : 0);
})().catch(e => { console.error('审计脚本自身出错：', e); process.exit(2); });
