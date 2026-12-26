'use strict';
/*
 * 实网测试天气链路（Mac 上用）：node test/live-weather.js [城市名]
 * 用 Scriptable 风格的 Request 垫片，走与手机完全相同的 fetchWeather() 代码路径。
 * 需要和风天气凭证：QWEATHER_HOST=xxx.qweatherapi.com QWEATHER_KEY=xxxx node test/live-weather.js 上海
 */
// 和风凭证垫片：从环境变量读，读写都放在内存里
{
  const keychain = new Map();
  if (process.env.QWEATHER_HOST) keychain.set('workbench.qweather.apiHost', process.env.QWEATHER_HOST);
  if (process.env.QWEATHER_KEY) keychain.set('workbench.qweather.apiKey', process.env.QWEATHER_KEY);
  globalThis.Keychain = { contains: k => keychain.has(k), get: k => keychain.get(k), set: (k, v) => keychain.set(k, v), remove: k => keychain.delete(k) };
}
// 文件系统垫片：Kit 的位置/天气缓存通过 Scriptable 的 FileManager 读写，这里落到 /tmp
{
  const fs = require('fs'); const path = require('path'); const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-live-'));
  const fm = { documentsDirectory: () => dir, joinPath: (...p) => p.join('/'), fileExists: p => fs.existsSync(p),
    createDirectory: p => fs.mkdirSync(p, { recursive: true }), readString: p => fs.readFileSync(p, 'utf8'), writeString: (p, t) => fs.writeFileSync(p, t), modificationDate: () => new Date() };
  globalThis.FileManager = { local: () => fm };
}
globalThis.Location = { current: async () => { throw new Error('denied'); } };
globalThis.Request = class {
  constructor(url) { this.url = url; this.timeoutInterval = 10; this.headers = {}; }
  async loadJSON() {
    const r = await fetch(this.url, { headers: this.headers, signal: AbortSignal.timeout(this.timeoutInterval * 1000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
};
const kit = require('../WorkbenchKit.js');
(async () => {
  const city = process.argv[2] || '上海';
  const t0 = Date.now();
  const wx = await kit.fetchWeather(city);
  console.log(`fetchWeather(${city}) 耗时 ${Date.now() - t0}ms`);
  if (!kit.hasWeather(wx)) { console.log('结果: 不可用 —', kit.weatherHint(wx)); process.exit(1); }
  console.log('now    :', JSON.stringify(wx.now));
  console.log('hourly :', wx.hourly.map(h => `${h.hour}时 ${h.temp}° ${h.symbol} 雨${h.rain}%`).join(' | '));
  console.log('daily  :', wx.daily.map(d => `${d.date.getMonth() + 1}/${d.date.getDate()} ${d.lo}~${d.hi}° ${d.condition}`).join(' | '));
  console.log('place  :', wx.place);
  // IP 兜底（模拟 GPS 不可用）
  const ip = await kit.ipLocation().catch(e => `ERR ${e.message}`);
  console.log('ipLocation():', JSON.stringify(ip));
  globalThis.Location = undefined;
  const t1 = Date.now();
  const wx2 = await kit.fetchWeather('');
  console.log(`GPS 不可用时 fetchWeather('') 耗时 ${Date.now() - t1}ms →`, kit.hasWeather(wx2) ? `${wx2.place} ${wx2.now.temp}° ${wx2.now.condition}（byIP=${wx2.byIP}）` : `不可用：${kit.weatherHint(wx2)}`);
  // 错误原因
  const bad = await kit.fetchWeather('不存在的地方xyzq');
  console.log("fetchWeather('不存在的地方xyzq') →", kit.hasWeather(bad) ? 'ok?' : `不可用：${kit.weatherHint(bad)}`);

  // 天气缓存：第二次请求应当明显更快
  const t2 = Date.now();
  const wx3 = await kit.fetchWeather('');
  console.log(`再次 fetchWeather('') 耗时 ${Date.now() - t2}ms（应命中缓存）→`, kit.hasWeather(wx3) ? `${wx3.place} ${wx3.now.temp}°` : '不可用');

  // 定位全部失败 + 网络全部失败：应沿用上次位置与旧缓存
  const GoodRequest = globalThis.Request;
  globalThis.Request = class { async loadJSON() { throw new Error('offline'); } async loadString() { throw new Error('offline'); } };
  const wx4 = await kit.fetchWeather('');
  const wx5 = await kit.fetchWeather('上海');
  console.log('断网时 fetchWeather("上海") →', kit.hasWeather(wx5) ? `仍显示 ${wx5.place}（缓存）` : `不可用：${kit.weatherHint(wx5)} | 原始原因：${wx5.detail}`);
  globalThis.FileManager = { local: () => ({ documentsDirectory: () => '/nonexistent', joinPath: (...p) => p.join('/'), fileExists: () => false }) };
  const wx6 = await kit.fetchWeather('上海');
  console.log('断网且无缓存 →', kit.hasWeather(wx6) ? 'ok?' : `${kit.weatherHint(wx6)} | 原始原因：${wx6.detail}`);
  console.log('断网时 fetchWeather("") →', kit.hasWeather(wx4) ? `仍显示 ${wx4.place} ${wx4.now.temp}°（来自缓存） daily[0].date 是 Date: ${wx4.daily[0].date instanceof Date}` : `不可用：${kit.weatherHint(wx4)}`);
  globalThis.Request = GoodRequest;

  // 中文城市名地理编码
  for (const name of ['福州', '北京', 'Hangzhou', '不存在的地方xyz']) {
    const g = await kit.geocodeCity(name).catch(e => `ERR ${e.message}`);
    console.log(`geocode(${name}):`, JSON.stringify(g));
  }
  // 没有凭证时应当明确提示
  globalThis.Keychain = { contains: () => false, get: () => '', set() {}, remove() {} };
  const wxNoKey = await kit.fetchWeather('上海');
  console.log('没配凭证时 fetchWeather(上海) →', kit.hasWeather(wxNoKey) ? 'ok?' : `${kit.weatherHint(wxNoKey)} | ${wxNoKey.detail}`);
})().catch(e => { console.error('失败:', e); process.exit(1); });
