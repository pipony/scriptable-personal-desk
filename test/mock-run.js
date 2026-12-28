'use strict';
/*
 * Scriptable API 模拟环境（只在 Mac 上用），形状与官方文档一致（已按真机诊断报告校正）：
 *   node test/mock-run.js <脚本名(不含.js)> [small|medium|large|inline|circular|rect|app] [参数]
 * 例：node test/mock-run.js Workbench large "city=北京"
 *   LIVE=1          真实请求接口（默认返回内置样例，离线可跑）
 *   ALERT_IDX=1     模拟弹窗选择的按钮序号（ALERT_QUEUE=3,0,0 可依次指定多次弹窗的选择）
 *   GLM=pro|lite|nokey|error|empty   GLM 额度接口的场景（默认 pro；nokey = 没设置 API Key）
 *   PLUS=missing|stale|reset|bad|real   Plus 同步场景（real 只读本机 iCloud 快照）
 */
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

const root = path.join(__dirname, '..');
const scriptName = process.argv[2] || 'Workbench';
const family = process.argv[3] || 'medium';
const param = process.argv[4] || '';

// ───────── 模拟对象（严格按 scriptable.app/docs/reference） ─────────
let idc = 0;
const log = [];
class El {
  constructor(kind, extra) { this.kind = kind; this.id = ++idc; Object.assign(this, extra); this.children = []; this.props = {}; this.spacing = 0; }
  addText(s) { const t = new El('text', { text: String(s) }); this.children.push(t); return t; }
  addStack() { const s = new El('stack', { layout: 'h' }); this.children.push(s); return s; }
  addImage(img) {
    if (!img || typeof img !== 'object' || !('symbol' in img)) throw new Error(`addImage 需要Image（如 SFSymbol.image），收到 ${typeof img}`);
    const e = new El('image', { symbol: img.symbol }); this.children.push(e); return e;
  }
  addSpacer(n) { const s = new El('spacer', { length: n == null ? 'flex' : n }); this.children.push(s); return s; }
  addProgress() { const s = new El('progress'); this.children.push(s); return s; }
  layoutHorizontally() { this.layout = 'h'; }
  layoutVertically() { this.layout = 'v'; }
  centerAlignContent() { this.props.valign = 'center'; }
  topAlignContent() { this.props.valign = 'top'; }
  bottomAlignContent() { this.props.valign = 'bottom'; }
  setPadding(t, l, b, r) { this.props.padding = [t, l, b, r]; }
  centerAlignText() { this.props.align = 'center'; }
  leftAlignText() { this.props.align = 'left'; }
  rightAlignText() { this.props.align = 'right'; }
  // 官方文档里这两个是属性（不是方法）；默认值与文档一致
  get lineLimit() { return this.props.lineLimit || 0; } set lineLimit(n) { this.props.lineLimit = n; }
  get minimumScaleFactor() { return this.props.minScale || 1; } set minimumScaleFactor(f) { this.props.minScale = f; }
  async presentSmall() { log.push('[预览 presentSmall]'); }
  async presentMedium() { log.push('[预览 presentMedium]'); }
  async presentLarge() { log.push('[预览 presentLarge]'); }
}
globalThis.ListWidget = El;
const fontFn = label => s => `${label}(${s})`;
globalThis.Font = {
  systemFont: fontFn('sys'), regularSystemFont: fontFn('sys'), lightSystemFont: fontFn('light'), mediumSystemFont: fontFn('medium'),
  semiboldSystemFont: fontFn('semibold'), boldSystemFont: fontFn('bold'), heavySystemFont: fontFn('heavy'), blackSystemFont: fontFn('black'),
  italicSystemFont: fontFn('italic'),
};
globalThis.Color = class {
  constructor(hex, alpha) { this.hex = hex; this.alpha = alpha; }
  static white() { return new Color('#fff'); } static black() { return new Color('#000'); } static gray() { return new Color('#888'); }
  static red() { return new Color('#FF0000'); } static green() { return new Color('#00FF00'); } static blue() { return new Color('#0000FF'); } static orange() { return new Color('#FF9F0A'); } static yellow() { return new Color('#FFFF00'); }
  static dynamic(l, d) { return l; } static clear() { return new Color('#0000'); }
};
globalThis.Size = class { constructor(w, h) { this.w = w; this.h = h; } };
globalThis.SFSymbol = {
  named(n) { if (!/^[a-z0-9.]+$/i.test(n || '')) return null; return { name: n, applyFont() {}, image: { symbol: n, size: new Size(16, 16) } }; },
};
globalThis.Device = {
  batteryLevel: () => +(process.env.BATTERY || 0.82), isCharging: () => process.env.CHARGING === '1',
  isFullyCharged: () => false, isUsingDarkAppearance: () => !!process.env.DARK, isPhone: () => true, isPad: () => false,
};
globalThis.Location = { current: async () => ({ latitude: 31.2, longitude: 121.4, altitude: 10, horizontalAccuracy: 30 }) };
// Scriptable 风格 Request：默认离线样例，LIVE=1 时真实请求
const ISO = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const QW_START = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
const SAMPLE = {
  current: { validTime: ISO(Date.now()), condition: { text: '多云', code: '101' },
    temperature: { value: 8.4, unit: '°C' }, feelsLike: { value: 6.2, unit: '°C' }, humidity: 0.55, cloudCover: 0.4 },
  hourly: { hours: Array.from({ length: 8 }, (_, i) => ({
    forecastTime: ISO(QW_START + (7 + i) * 3600000),
    condition: { text: ['小雨', '多云', '阴', '多云', '晴', '晴', '晴间多云', '晴'][i], code: ['305', '101', '104', '101', '100', '100', '102', '100'][i] },
    temperature: { value: [6, 7, 8, 9, 10, 11, 12, 13][i], unit: '°C' },
    precipitation: { amount: { value: 0.2, unit: 'mm' }, probability: [0.1, 0.2, 0.3, 0.4, 0.5, 0, 0, 0][i], type: 'rain' } })) },
  daily: { days: [
    { forecastStartTime: ISO(QW_START), temperatureMax: { value: 11.2, unit: '°C' }, temperatureMin: { value: 3.1, unit: '°C' },
      daytime: { condition: { text: '多云', code: '101' } }, nighttime: { condition: { text: '小雨', code: '305' } } },
    { forecastStartTime: ISO(QW_START + 86400000), temperatureMax: { value: 9, unit: '°C' }, temperatureMin: { value: 2, unit: '°C' },
      daytime: { condition: { text: '小雨', code: '305' } }, nighttime: { condition: { text: '晴', code: '100' } } },
    { forecastStartTime: ISO(QW_START + 2 * 86400000), temperatureMax: { value: 12, unit: '°C' }, temperatureMin: { value: 4, unit: '°C' },
      daytime: { condition: { text: '晴', code: '100' } }, nighttime: { condition: { text: '晴', code: '100' } } },
  ] },
};
// 每日预报从今天开始返回（今天 11° / 明天 / 后天）
globalThis.Request = class {
  constructor(url) { this.url = url; this.timeoutInterval = 60; }
  async loadJSON() {
    if (process.env.LIVE) return JSON.parse(await httpsGetText(this.url));
    if (this.url.includes('deepseek.com/user/balance')) {
      if (process.env.DS === 'error') throw new Error('HTTP 401');
      if (process.env.DS === 'empty') return { is_available: true, balance_infos: [] };
      return { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: process.env.DS_AMOUNT || '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] };
    }
    if (this.url.includes('quota/limit')) {
      if (GLM_MODE === 'error') throw new Error('HTTP 401');
      if (GLM_MODE === 'empty') return { code: 200, msg: 'success', data: { limits: [] } };
      return GLM_FIXTURES[GLM_MODE === 'lite' ? 'lite' : 'pro']();
    }
    if (this.url.includes('/geo/v2/city/lookup')) {
      if (this.url.includes('xyzq')) throw new Error('HTTP 400');
      return { code: '200', location: [{ name: '上海', id: '101020100', lat: '31.2', lon: '121.4', adm2: '上海', adm1: '上海市', country: '中国' }] };
    }
    if (this.url.includes('/weather/v1/')) {
      const k = (this.headers && this.headers['X-QW-Api-Key']) || '';
      if (!k) throw new Error('HTTP 401');
      if (this.url.includes('/weather/v1/current/')) return SAMPLE.current;
      if (this.url.includes('/weather/v1/hourly/')) return SAMPLE.hourly;
      if (this.url.includes('/weather/v1/daily/')) return SAMPLE.daily;
      if (this.url.includes('/weather/v1/daily/')) return SAMPLE.daily;
    }
    if (this.url.includes('ipwho')) return { success: true, latitude: 31.2, longitude: 121.4, city: '上海' };
    if (this.url.includes('ip.sb') || this.url.includes('ipbase')) return { latitude: 31.2, longitude: 121.4, city: 'Shanghai' };
    return SAMPLE;
  }
  async loadString() { return '当前 IP：1.2.3.4  来自于：中国 上海 上海  移动'; }
  set headers(h) { // 记录脚本设置的请求头（额度接口要带 Authorization）
    this._headers = h;
    if ((this.url.includes('quota/limit') || this.url.includes('deepseek.com/user/balance')) && !(h && h.Authorization)) throw new Error('缺少 Authorization');
  }
  get headers() { return this._headers; }
};
const files = new Map();
const plusPath = '/mock/icloud/workbench/chatgpt-plus.json';
const plusMode = process.env.PLUS;
const nowMs = Date.now();
if (plusMode !== 'missing') {
  const sample = {
    updatedAt: nowMs - (plusMode === 'stale' ? 3600000 : 60000),
    five: { used: 25, resetAt: nowMs + (plusMode === 'reset' ? -1 : 7200000) },
    week: { used: 40, resetAt: nowMs + 4 * 86400000 },
  };
  const realPath = path.join(require('os').homedir(), 'Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents/workbench/chatgpt-plus.json');
  files.set(plusPath, plusMode === 'real' ? require('fs').readFileSync(realPath, 'utf8') : plusMode === 'bad' ? '{' : JSON.stringify(sample));
}
globalThis.FileManager = {
  local: () => ({
    documentsDirectory: () => '/mock/docs',
    joinPath: (...p) => p.join('/'),
    fileExists: p => files.has(p),
    createDirectory() {},
    readString: p => files.get(p),
    writeString: (p, s) => files.set(p, s),
    modificationDate: () => new Date(),
  }),
  iCloud: () => ({
    documentsDirectory: () => '/mock/icloud', joinPath: (...p) => p.join('/'), fileExists: p => files.has(p),
    async downloadFileFromiCloud() {}, readString: p => files.get(p),
  }),
};
const famArg = { inline: 'accessoryInline', circular: 'accessoryCircular', rect: 'accessoryRectangular' }[family];
globalThis.config = {
  runsInWidget: family !== 'app',
  runsInApp: family === 'app',
  widgetFamily: family === 'app' ? null : (famArg || family),
};
globalThis.Script = { setWidget(w) { globalThis.__widget = w; }, complete() { globalThis.__completed = true; } };
globalThis.Alert = class {
  constructor() { this.actions = []; this.fields = []; }
  addAction(a) { this.actions.push(a); }
  addCancelAction(a) { this.actions.push(a); }
  addTextField(placeholder, text) { this.fields.push(text || ''); return { placeholder }; }
  // 模拟用户输入：文本框里原本是空的，就当作用户粘贴进来了一个新 Key
  textFieldValue(i) { const v = this.fields[i]; const out = v ? v.trim() : ''; log.push(`[Alert 文本框 ${i}] → ${out ? '(沿用已保存的 Key)' : '(用户粘贴了新 Key NEW-KEY-123)'}`); return out || 'NEW-KEY-123'; }

  async next() { return alertQueue.length > 1 ? alertQueue.shift() : alertQueue[0]; }
  async presentSheet() { const i = await this.next(); log.push(`[Alert sheet] ${this.title} | ${String(this.message).replace(/\n/g, ' / ')} → 选第 ${i} 项（${this.actions.join(' / ')}）`); return i; }
  async presentAlert() { const i = await this.next(); log.push(`[Alert] ${this.title} | ${String(this.message).replace(/\n/g, ' / ')} → 选第 ${i} 项`); return i; }
};
// GLM 额度接口与钥匙串（GLM=pro|lite|nokey|error|empty 选择场景）
const keychain = new Map();
const GLM_N = Date.now();
const GLM_FIXTURES = { // 返回样例取自开源项目 CodexBar 的测试夹具
  pro: () => ({ code: 200, msg: 'success', success: true, data: { planName: 'Pro', limits: [
    { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 25, nextResetTime: GLM_N + 133 * 60000 },
    { type: 'TOKENS_LIMIT', unit: 6, number: 1, percentage: 9, nextResetTime: GLM_N + 3 * 86400000 },
    { type: 'TIME_LIMIT', unit: 5, number: 1, usage: 1000, currentValue: 224, remaining: 776, percentage: 22, usageDetails: [] },
  ] } }),
  lite: () => ({ code: 200, msg: 'success', success: true, data: { level: 'lite', limits: [
    { type: 'CREDIT_LIMIT', unit: 3, number: 5, usage: 2000, currentValue: 100, remaining: 1900, percentage: 5, nextResetTime: GLM_N + 40 * 60000 },
    { type: 'CREDIT_LIMIT', unit: 6, number: 1, usage: 10000, currentValue: 1000, remaining: 9000, percentage: 10, nextResetTime: GLM_N + 86400000 },
  ] } }),
};
const GLM_MODE = process.env.GLM || 'pro';
if (GLM_MODE !== 'nokey') keychain.set('workbench.glm.apiKey', 'TEST-KEY-456');
keychain.set('workbench.qweather.apiHost', 'mock.qweatherapi.com');
keychain.set('workbench.qweather.apiKey', 'QW-MOCK-KEY');
if (process.env.DS !== 'nokey') keychain.set('workbench.deepseek.apiKey', 'DS-MOCK-KEY');
// 本地「昨天最高温」记录（今日 11° vs 昨天 8° → 比昨天热 3°）；TH=0 模拟没有昨天记录
if (process.env.TH !== '0') {
  const yd = new Date(); yd.setDate(yd.getDate() - 1);
  files.set('/mock/docs/workbench/day-hi.json', JSON.stringify({ [`${yd.getFullYear()}-${String(yd.getMonth() + 1).padStart(2, '0')}-${String(yd.getDate()).padStart(2, '0')}`]: 8 }));
}
globalThis.Keychain = { contains: k => keychain.has(k), get: k => keychain.get(k), set: (k, v) => { keychain.set(k, v); }, remove: k => { keychain.delete(k); } };
let alertQueue = (process.env.ALERT_QUEUE || process.env.ALERT_IDX || '0').split(',').map(x => +x);
globalThis.Notification = class { schedule() { log.push(`[Notification] ${this.title} — ${this.body}`); } };
globalThis.Pasteboard = { copyString: s => log.push(`[Pasteboard] ${String(s).split('\n')[0]}`) };
globalThis.CallbackURL = class { constructor(u) { this.u = u; this.q = []; } addParameter(k, v) { this.q.push([k, v]); } async open() { log.push(`[CallbackURL] ${this.u}?${this.q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`); return true; } };
globalThis.Safari = { openInApp: async u => { log.push(`[Safari] ${u}`); return true; }, open: async u => { log.push(`[Safari.open] ${u}`); return true; } };
// 小组件参数在 args.widgetParameter（不在 config 上）
globalThis.args = { shortcutParameter: process.env.TEXT || null, widgetParameter: param || null, plainTexts: [] };
globalThis.importModule = name => require(path.join(root, `${name.replace(/\.js$/, '')}.js`));

// ───────── 运行与输出 ─────────
function dump(el, depth = 0) {
  const pad = '  '.repeat(depth);
  let s = '';
  for (const c of el.children) {
    const p = Object.entries(c.props || {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ');
    const extra = [];
    if (c.font) extra.push(c.font);
    if (c.textColor) extra.push(c.textColor.hex);
    if (c.url) extra.push(`url=${c.url}`);
    if (c.kind === 'stack') extra.push(c.layout);
    if (c.spacing) extra.push(`spacing=${c.spacing}`);
    if (c.size) extra.push(`${c.size.w}x${c.size.h}`);
    if (c.imageSize) extra.push(`${c.imageSize.w}pt`);
    if (c.tintColor) extra.push(c.tintColor.hex);
    if (c.backgroundColor) extra.push(`bg=${c.backgroundColor.hex}`);
    if (c.cornerRadius) extra.push(`r=${c.cornerRadius}`);
    if (c.length != null) extra.push(typeof c.length === 'number' ? `sp(${c.length})` : 'sp(flex)');
    const label = c.kind === 'text' ? JSON.stringify(c.text) : c.kind === 'image' ? `img(${c.symbol})` : c.kind;
    s += `${pad}${label} ${extra.join(' ')} ${p}\n`;
    if (c.children) s += dump(c, depth + 1);
  }
  return s;
}
(async () => {
  process.on('unhandledRejection', e => { console.error('✗ 未捕获异常：', e); process.exit(1); });
  require(path.join(root, `${scriptName}.js`));
  await new Promise(r => nativeSetTimeout(r, process.env.LIVE ? 5000 : 400));
  for (const l of log) console.log(l);
  if (globalThis.__widget) {
    const w = globalThis.__widget;
    console.log(`\n═══ ${scriptName} · ${family} · 参数="${param}" ═══`);
    console.log(`padding=${JSON.stringify(w.props.padding)} url=${w.url || '-'} refresh=${w.refreshAfterDate ? w.refreshAfterDate.toTimeString().slice(0, 5) : '-'} bg=${w.backgroundColor ? w.backgroundColor.hex : '-'}`);
    process.stdout.write(dump(w));
    console.log(`元素总数：${idc}`);
  }
  console.log('\n✓ 运行完成', globalThis.__completed ? '(Script.complete 已调用)' : '');
})();
