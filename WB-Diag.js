'use strict';
/*
 * WB-Diag.js —— 环境诊断（排查用，可随时删除）
 * 在 Scriptable 应用内运行：弹出环境报告，并自动拷贝到剪贴板。运行最多约 15 秒（含天气实测）。
 */

const lines = [];
const show = v => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
const t = (label, fn) => {
  try { lines.push(`${label}: ${show(fn())}`); }
  catch (e) { lines.push(`${label}: ❌ ${(e && e.message) || e}`); }
};
const ta = async (label, fn) => {
  try { lines.push(`${label}: ${show(await fn())}`); }
  catch (e) { lines.push(`${label}: ❌ ${(e && e.message) || e}`); }
};

t('运行环境里的全局函数（Scriptable 没有 setTimeout）', () => ['setTimeout', 'setInterval', 'Timer', 'fetch', 'URL', 'console', 'Intl']
  .map(k => `${k}=${typeof globalThis[k]}`).join(' '));
t('runsInApp / runsInWidget / widgetFamily', () => `${!!config.runsInApp} / ${!!config.runsInWidget} / ${config.widgetFamily}`);
t('深色模式 Device.isUsingDarkAppearance', () => Device.isUsingDarkAppearance());
t('电量', () => `${Math.round(Device.batteryLevel() * 100)}% charging=${Device.isCharging()}`);

let kit = null;
t('importModule("WorkbenchKit")', () => { kit = importModule('WorkbenchKit'); return `成功，导出 ${Object.keys(kit).length} 项`; });
if (kit) {
  t('今日农历 / 近期事件', () => `${kit.lunarFullText(new Date())} · ` + kit.upcomingEvents(new Date(), 3, ['lunar', 'solar', 'term']).map(e => `${e.name}(${e.days}天后)`).join(' '));
}

// 以下逐项验证组件 API 的真实形状（按官方文档）
t('SFSymbol.image → addImage', () => { const w = new ListWidget(); const img = w.addImage(SFSymbol.named('circle.fill').image); img.tintColor = Color.red(); img.imageSize = new Size(8, 8); return 'ok'; });
t('stack.layoutVertically / centerAlignContent / backgroundColor / size / cornerRadius', () => {
  const w = new ListWidget(); const s = w.addStack(); s.layoutVertically(); s.centerAlignContent(); s.backgroundColor = Color.gray();
  s.size = new Size(60, 0); s.cornerRadius = 3; return 'ok';
});
t('WidgetText.lineLimit / minimumScaleFactor 的类型', () => { const el = new ListWidget().addText('x'); return `${typeof el.lineLimit} / ${typeof el.minimumScaleFactor}`; });
t('Font.semiboldSystemFont / mediumSystemFont / lightSystemFont', () => `${typeof Font.semiboldSystemFont} / ${typeof Font.mediumSystemFont} / ${typeof Font.lightSystemFont}`);
t('WidgetText.url / WidgetStack.url', () => { const w = new ListWidget(); const el = w.addText('x'); el.url = 'https://example.com'; const s = w.addStack(); s.url = 'https://example.com'; return `${el.url} / ${s.url}`; });
t('SF Symbols', () => ['cloud.sun', 'cloud', 'cloud.rain', 'cloud.heavyrain', 'cloud.bolt.rain', 'cloud.drizzle', 'cloud.snow', 'sun.max', 'gift', 'party.popper',
  'battery.75', 'bolt.batteryblock.fill', 'checkmark.circle']
  .map(n => `${n}=${SFSymbol.named(n) ? 'ok' : 'null'}`).join(' '));
t('typeof Notification / Pasteboard / Request', () => `${typeof Notification} / ${typeof Pasteboard.copyString} / ${typeof Request}`);
t('args.widgetParameter（小组件参数）', () => show(args.widgetParameter));
t('本地缓存 workbench/battery-state.json', () => { const fm = FileManager.local(); return fm.fileExists(fm.joinPath(fm.joinPath(fm.documentsDirectory(), 'workbench'), 'battery-state.json')); });

// 实测：用假数据把各渲染块跑一遍（能抓到属性名写错之类的问题）
if (kit) {
  t('渲染块实测(renderHourly/renderDaily/renderFestivals/renderBattery/batteryBar)', () => {
    const T = kit.theme();
    const now = new Date();
    const d = {
      now, events: kit.upcomingEvents(now, 4, ['lunar', 'solar']),
      term: kit.nextTerm(now) ? { name: 'x', days: 3, isToday: false } : null,
      battery: kit.batteryStatus(),
      wx: {
        now: { temp: 8, condition: '多云', symbol: 'cloud.sun', feelsLike: 6, rainChance: 10, humidity: 50 },
        hourly: [{ hour: '14', temp: 9, symbol: 'cloud.sun', rain: 10 }, { hour: '15', temp: 9, symbol: 'cloud.rain', rain: 60 }],
        daily: [{ date: now, hi: 11, lo: 3, symbol: 'cloud.sun', condition: '多云' }],
      },
    };
    const w = new ListWidget();
    kit.renderHourly(w, d, T, { count: 2, rain: true });
    kit.renderDaily(w, d, T, { count: 1 });
    kit.renderFestivals(w, d, T, { count: 2 });
    kit.renderBattery(w, d.battery, T, { advice: 'long' });
    if (d.battery) kit.batteryBar(w, d.battery, T, 60);
    return 'ok';
  });
}

(async () => {
  // ── 网络直连测试：直接显示系统返回的原始错误，用来判断是不是「App 没有网络权限」 ──
  await ta('联网检测（苹果官网测试页）', async () => {
    try {
      const r = new Request('https://www.apple.com/library/test/success.html');
      r.timeoutInterval = 15;
      const txt = await r.loadString();
      return txt.indexOf('Success') >= 0 ? 'ok，设备可以上网' : `返回内容异常：${txt.slice(0, 40)}`;
    } catch (e) { return `❌ ${(e && e.message) || e}`; }
  });
  await ta('和风天气接口直连（福州坐标）', async () => {
    const c = kit.qweatherCreds();
    if (!c.host || !c.key) return '❌ 还没设置和风凭证（Workbench 菜单 → 设置和风天气凭证）';
    try {
      const r = new Request(`https://${c.host}/weather/v1/current/26.07/119.30?lang=zh`);
      r.timeoutInterval = 15;
      r.headers = { 'X-QW-Api-Key': c.key };
      const j = await r.loadJSON();
      return j && j.temperature ? `ok，当前 ${Math.round(j.temperature.value)}° ${j.condition && j.condition.text ? j.condition.text : ''}` : `返回内容异常：${JSON.stringify(j).slice(0, 60)}`;
    } catch (e) { return `❌ ${(e && e.message) || e}`; }
  });
  await ta('和风城市搜索（福州）', async () => {
    try { const g = await kit.geocodeCityLive('福州'); return g ? `ok ${g.latitude.toFixed(2)},${g.longitude.toFixed(2)} ${g.name}` : '没有查到结果'; }
    catch (e) { return `❌ ${(e && e.message) || e}`; }
  });
  await ta('IP 定位', async () => { const c = await kit.ipLocation(); return c ? `ok ${c.name} ${c.latitude.toFixed(2)},${c.longitude.toFixed(2)}` : '失败'; });
  await ta('设备定位 Location.current()', async () => {
    try {
      const c = await Location.current(); // 首次会弹授权窗口，等到你回应为止
      return c && typeof c.latitude === 'number' ? `ok ${c.latitude.toFixed(2)},${c.longitude.toFixed(2)}` : '没有返回坐标';
    } catch (e) { return `❌ ${(e && e.message) || e}`; }
  });
  // ── 钥匙串与 GLM 额度 ──
  t('钥匙串读写（Keychain）', () => {
    if (typeof Keychain === 'undefined') return '❌ 没有 Keychain';
    const k = 'workbench.diag.test';
    Keychain.set(k, 'ok');
    const v = Keychain.get(k);
    Keychain.remove(k);
    return v === 'ok' && !Keychain.contains(k) ? 'ok' : `异常：读回「${v}」`;
  });
  if (kit) {
    await ta(`GLM 额度（${kit.glmApiKey() ? '已设置 API Key' : '还没设置 API Key'}）`, async () => {
      const q = await kit.fetchGlmQuota({ noCache: true });
      if (!q.error) return `${q.plan ? q.plan + ' · ' : ''}5 小时已用 ${Math.round(q.five.used)}%（${kit.resetText(q.five.resetAt, new Date())}）${q.week ? `，本周已用 ${Math.round(q.week.used)}%` : ''}`;
      return `不可用：${q.error === 'nokey' ? '在 Workbench 菜单里选「设置 GLM API Key」' : (q.detail || q.error)}`;
    });
    await ta(`天气实测（默认城市：${kit.CONFIG.city || '定位'}）`, async () => {
      const wx = await kit.fetchWeather('');
      return kit.hasWeather(wx)
        ? `${wx.place || '定位'} ${wx.now.temp}° ${wx.now.condition}，小时 ${wx.hourly.length} 条，逐日 ${wx.daily.length} 条${wx.byIP ? '（IP 定位）' : ''}`
        : `不可用：${kit.weatherHint(wx)} | ${wx.detail || ''}`;
    });
    await ta('天气实测（城市 上海）', async () => {
      const wx = await kit.fetchWeather('上海');
      return kit.hasWeather(wx) ? `${wx.place} ${wx.now.temp}° ${wx.now.condition}` : `不可用：${kit.weatherHint(wx)} | ${wx.detail || ''}`;
    });
  }
  const report = lines.join('\n');
  let copied = false;
  try { Pasteboard.copyString(report); copied = true; } catch (e) { /* ignore */ }
  const a = new Alert();
  a.title = 'Workbench 诊断报告';
  a.message = report + (copied ? '\n\n（报告已拷贝到剪贴板，直接粘贴发给我）' : '');
  a.addAction('好');
  await a.presentAlert();
})();
