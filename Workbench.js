'use strict';
/*
 * Workbench.js —— 个人工作台小组件
 * ------------------------------------------------------------------
 * 一屏汇集：天气（当前 / 小时 / 三天）· 农历与节日 · GLM Coding Plan 额度 · DeepSeek 余额 · ChatGPT Plus
 * 自动适配 小 / 中 / 大 组件，以及 iOS 16+ 锁屏组件。
 *
 * 小组件参数（添加小组件时在「参数」里填写，可留空）：
 *   北京 或 city=北京   → 固定天气城市（留空 = 设备定位，再退到 IP 定位）
 * 在 Scriptable 应用内直接运行：弹出菜单，按尺寸预览组件。
 *
 * 依赖同目录下的 WorkbenchKit.js（importModule）。
 */

// 共享模块在 main() 里引入：这样引入失败时也能在应用内弹出提示，而不是静默退出
let kit = null;
let CONFIG, F, CALENDAR_URL;

// config.runsInWidget / runsInApp 在 Scriptable 里是布尔属性（兼容写成方法的情况）
function inWidget() {
  try {
    if (typeof config === 'undefined') return false;
    return typeof config.runsInWidget === 'function' ? !!config.runsInWidget() : !!config.runsInWidget;
  } catch (e) { return false; }
}
function inApp() {
  try {
    if (typeof config === 'undefined') return false;
    return typeof config.runsInApp === 'function' ? !!config.runsInApp() : !!config.runsInApp;
  } catch (e) { return false; }
}
/** 应用内（非小组件）运行时把错误弹出来；小组件里只能渲染成文字 */
function reportError(err, title) {
  const message = String((err && err.message) || err);
  const full = String((err && err.stack) || message);
  // 栈帧精简成「函数名:行号」，方便在弹窗里一眼看到
  const frames = full.split('\n').slice(1, 7)
    .map(l => l.replace(/@\S*\/(\S+):(\d+):\d+\s*$/, '@ $1:$2').trim()).filter(Boolean);
  if (!inWidget()) {
    try {
      if (typeof Pasteboard !== 'undefined') Pasteboard.copyString(full);
      const a = new Alert();
      a.title = title || 'Workbench 出错了';
      a.message = `${message}\n\n${frames.join('\n')}\n\n（完整信息已拷贝到剪贴板，可直接粘贴发给我）`;
      a.addAction('好');
      a.presentAlert();
      return;
    } catch (e) { /* fall through */ }
  }
  try {
    const w = new ListWidget();
    w.addText(`⚠️ ${title || '工作台出错了'}`).font = Font.boldSystemFont(14);
    w.addText(message).font = Font.systemFont(11);
    Script.setWidget(w);
  } catch (e) { /* ignore */ }
}

// ───────────── 参数与尺寸 ─────────────

/** 组件参数：`北京` 或 `city=北京` */
function parseParam(raw) {
  const p = { city: '' };
  const s = String(raw || '').trim();
  if (!s) return p;
  for (const part of s.split(/[;,，；]+/)) {
    const kv = part.trim();
    if (!kv) continue;
    const eq = kv.split('=');
    if (eq.length >= 2) {
      if (/^(city|城市)$/i.test(eq[0].trim())) p.city = eq.slice(1).join('=').trim();
    } else if (!p.city) {
      p.city = kv;
    }
  }
  return p;
}

/** config.widgetFamily 是字符串：small / medium / large / extraLarge / accessoryInline / accessoryCircular / accessoryRectangular */
function widgetFamily() {
  try {
    if (!inWidget()) return 'medium';
    const fam = String(config.widgetFamily || 'medium');
    if (fam === 'small') return 'small';
    if (fam === 'large' || fam.startsWith('extraLarge')) return 'large';
    if (fam === 'accessoryInline') return 'inline';
    if (fam === 'accessoryCircular') return 'circular';
    if (fam === 'accessoryRectangular') return 'rect';
  } catch (e) { /* ignore */ }
  return 'medium';
}

// ───────────── 数据汇总 ─────────────

async function gather(fam, param) {
  const now = new Date();
  const [wx, quota, deepseek, plus] = await Promise.all([
    kit.fetchWeather(param.city), kit.fetchGlmQuota(), kit.fetchDeepseekBalance(),
    fam === 'medium' || fam === 'large' ? kit.fetchPlusQuota(now) : null,
  ]);
  const todayTerm = kit.todayTerm(now);
  const nextTerm = kit.nextTerm(now);
  // 昨天的高低温随天气一起返回（每日预报接口的 past_days），不用另外请求
  const yesterday = (wx && wx.yesterday) || null;
  return {
    fam, now, wx, quota, deepseek, plus, yesterday,
    events: kit.upcomingEvents(now, 5, ['lunar', 'solar']),
    term: todayTerm
      ? { name: todayTerm.name, days: 0, isToday: true }
      : nextTerm ? { name: nextTerm.name, days: nextTerm.days, isToday: false } : null,
    lunar: kit.lunarFullText(now),
  };
}

// ───────────── 公共小块 ─────────────

/** 日期 + 农历（点击打开日历）。返回这一行，便于在右侧继续放内容 */
function dateHead(parent, d, T, o = {}) {
  const head = kit.row(parent, { spacing: 6 });
  const dc = kit.column(head, { spacing: 0 });
  kit.addText(dc, `${d.now.getMonth() + 1}月${d.now.getDate()}日 ${kit.WEEKDAYS[d.now.getDay()]}`, { font: F.bold(o.size || 14), color: T.text, url: CALENDAR_URL, lineLimit: 1, minScale: 0.9 });
  kit.addText(dc, kit.lunarText(d.now), { font: F.regular(o.sub || 10), color: T.secondary, lineLimit: 1, minScale: 0.8 });
  return head;
}

/** 头部一角的小天气：图标 + 温度 */
function weatherMini(parent, d, T, size) {
  if (!kit.hasWeather(d.wx)) {
    kit.addSymbol(parent, 'cloud', { size, color: T.tertiary });
    kit.addText(parent, '—°', { font: F.semibold(size), color: T.tertiary, lineLimit: 1 });
    return;
  }
  const w = d.wx.now;
  const c = kit.tempColor(w.temp, T);
  kit.addSymbol(parent, w.symbol, { size, color: c });
  kit.addText(parent, `${w.temp}°`, { font: F.semibold(size), color: c, lineLimit: 1 });
}

/** 「{条件} · 体感 {x}° · 降水 {y}%」 */
function conditionLine(d) {
  const w = d.wx.now;
  return `${w.condition} · 体感 ${w.feelsLike}°${w.rainChance >= 30 ? ` · 降水 ${w.rainChance}%` : ''}`;
}

/** 「明天 {低}~{高}° {条件}」；没有明天数据时返回空串 */
function tomorrowLine(d) {
  const t = d.wx.daily[1];
  return t ? `明天 ${t.lo}°~${t.hi}° ${t.condition}` : '';
}

/** 「最高温 +3° · 最低温 -2°」；没有对比数据、或旧版 WorkbenchKit 里没有这个函数时返回空串 */
function vsYesterdayLine(d) {
  try {
    if (!kit.hasWeather(d.wx) || !d.wx.daily || !d.wx.daily[0]) return '';
    if (typeof kit.bothVsYesterday !== 'function') return '';
    const cmp = kit.bothVsYesterday(d.wx.daily[0], d.yesterday);
    const line = cmp ? cmp.text : '';
    // DEBUG（临时）：在页脚显示算对比用到的数据，确认后删掉
    if (!line) {
      const dbg = `今${d.wx.daily[0].hi}/${d.wx.daily[0].lo}° 昨${d.yesterday ? (d.yesterday.hi != null ? d.yesterday.hi : '无') + '/' + (d.yesterday.lo != null ? d.yesterday.lo : '无') : '无'}`;
      return dbg;
    }
    return line;
  } catch (e) { return ''; }
}

/**
 * 天气不可用时的说明。
 * full=false（空间小的尺寸）：标题 + 一句原因（优先显示系统返回的原始错误）
 * full=true：标题 + 提示 + 原始错误（最多两行）
 */
function weatherUnavailable(parent, d, T, size, full) {
  const detail = (d.wx && d.wx.detail) || '';
  const hint = kit.weatherHint(d.wx);
  kit.addText(parent, '天气不可用', { font: F.regular(size), color: T.tertiary });
  if (full) {
    kit.addText(parent, hint, { font: F.regular(size - 1), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
    if (detail) kit.addText(parent, detail, { font: F.regular(size - 2), color: T.tertiary, lineLimit: 2, minScale: 0.8 });
  } else {
    kit.addText(parent, detail || hint, { font: F.regular(size - 1), color: T.tertiary, lineLimit: 2, minScale: 0.8 });
  }
}

/** 最近一个节日的一行文字 */
function festivalText(parent, d, T, size) {
  const e = d.events[0];
  if (!e) return;
  kit.addSymbol(parent, e.kind === 'lunar' ? 'gift' : 'party.popper', { size: size, color: T.accent });
  kit.addText(parent, `${e.name} ${e.days === 0 ? '今天' : e.days + '天'}`, { font: F.semibold(size), color: e.days <= 3 ? T.accent : T.secondary, lineLimit: 1, minScale: 0.8 });
}

// ───────────── 各尺寸布局 ─────────────

/** 小尺寸：日期·当前温度 / 两行天气 / GLM 额度 / 节日 */
function buildSmall(w, d, T) {
  w.setPadding(10, 14, 10, 14);
  const head = dateHead(w, d, T);
  head.addSpacer();
  weatherMini(head, d, T, 16);

  w.addSpacer(6);
  const lines = kit.column(w, { spacing: 3 });
  if (kit.hasWeather(d.wx)) {
    const hi = d.wx.daily[0];
    kit.addText(lines, hi ? `最高 ${hi.hi}° · 最低 ${hi.lo}°` : d.wx.now.condition, { font: F.medium(10), color: T.text });
    kit.addText(lines, conditionLine(d), { font: F.regular(10), color: T.secondary, lineLimit: 1, minScale: 0.85 });
  } else {
    weatherUnavailable(lines, d, T, 10, false);
  }
  kit.fillColumn(lines); // 这几行是纯文字，不撑满宽度的话整块会被居中

  w.addSpacer(6);
  kit.renderQuota(w, d, T, { size: 11, barWidth: 36 });

  w.addSpacer();
  const foot = kit.row(w, { spacing: 5 });
  festivalText(foot, d, T, 11);
}

/** 中尺寸：左列 日期 + 今日天气；右列 GLM 额度 / DeepSeek 余额 + 节日 */
function buildMedium(w, d, T) {
  w.setPadding(8, 15, 8, 15);
  // 两列高度不同，必须顶对齐（横向 stack 默认垂直居中，会把矮的一列挤到中间）
  const root = kit.row(w, { spacing: 0, vAlign: 'top' });

  const left = kit.column(root, { spacing: 0 });
  // 日期行末尾放弹性占位：让左列吃掉右列以外的全部宽度（否则整块内容会缩在中间）
  kit.fillWidth(dateHead(left, d, T, { size: 15, sub: 11 }));
  left.addSpacer(4);
  if (kit.hasWeather(d.wx)) {
    const wn = d.wx.now;
    const c = kit.tempColor(wn.temp, T);
    const hero = kit.row(left, { spacing: 8 });
    kit.addSymbol(hero, wn.symbol, { size: 36, color: c });
    const col = kit.column(hero, { spacing: 0 });
    kit.addText(col, `${wn.temp}°`, { font: F.semibold(28), color: c, lineLimit: 1 });
    const hi = d.wx.daily[0];
    const range = hi ? `${hi.lo}° ~ ${hi.hi}°` : wn.condition;
    kit.addText(col, d.wx.place ? `${d.wx.place} · ${range}` : range, { font: F.regular(12), color: T.secondary, lineLimit: 1, minScale: 0.85 });
    left.addSpacer(3);
    kit.addText(left, conditionLine(d), { font: F.regular(11), color: T.secondary, lineLimit: 1, minScale: 0.85 });
    const tm = tomorrowLine(d);
    if (tm) kit.addText(left, tm, { font: F.regular(11), color: T.secondary, lineLimit: 1, minScale: 0.85 });
    const cmp = vsYesterdayLine(d);
    if (cmp) kit.addText(left, cmp, { font: F.medium(11), color: T.accent, lineLimit: 1, minScale: 0.85 });
  } else {
    weatherUnavailable(left, d, T, 13, true);
  }

  root.addSpacer(8);
  const right = kit.column(root, { spacing: 1 });
  right.size = new Size(108, 0); // 固定宽度（高度 0 = 自适应）。里面的行有弹性占位，不固定宽度会把右列撑开
  kit.renderQuota(right, d, T, { size: 11, title: true, compact: true });
  kit.renderDeepseekBalance(right, d, T, { size: 11, compact: true });
  right.addSpacer();
  kit.renderFestivals(right, d, T, { size: 11, count: 2, title: null, showTerm: true });
  kit.renderPlusQuota(w, d, T);
}

/** 大尺寸：头部 / 小时天气 / 三天预报 + 节日 / GLM + DeepSeek / ChatGPT Plus */
function buildLarge(w, d, T) {
  w.setPadding(14, 16, 12, 16);

  // 1. 头部：大号日期 | 农历·节气·天气概述 | 当前天气
  const head = kit.row(w, { spacing: 0 });
  const dc = kit.column(head, { spacing: 0 });
  kit.addText(dc, `${d.now.getMonth() + 1}月 ${kit.WEEKDAYS[d.now.getDay()]}`, { font: F.medium(13), color: T.secondary, url: CALENDAR_URL });
  kit.addText(dc, String(d.now.getDate()), { font: F.bold(34), color: T.text, url: CALENDAR_URL, lineLimit: 1 });
  head.addSpacer(10);
  const mid = kit.column(head, { spacing: 2 });
  mid.setPadding(4, 0, 0, 0);
  kit.addText(mid, d.lunar, { font: F.medium(13), color: T.text });
  if (kit.hasWeather(d.wx)) {
    const place = d.wx.place ? `${d.wx.place} · ` : '';
    kit.addText(mid, `${place}${conditionLine(d)}`, { font: F.regular(11), color: T.secondary, lineLimit: 1, minScale: 0.8 });
    const cmp = vsYesterdayLine(d);
    if (cmp) kit.addText(mid, cmp, { font: F.medium(11), color: T.accent, lineLimit: 1, minScale: 0.8 });
  } else {
    kit.addText(mid, `天气不可用 · ${kit.weatherHint(d.wx)}`, { font: F.regular(11), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
  }
  if (d.term) kit.addText(mid, d.term.isToday ? `今天是${d.term.name}` : `下一节气 ${d.term.name} · ${kit.relativeDaysText(d.term.days)}`, { font: F.regular(11), color: T.tertiary });
  head.addSpacer();
  weatherMain(head, d, T);

  // 2. 小时天气（6 列 × 38 + 5 个间隔 × 10 = 278，可用宽度约 297）
  w.addSpacer(5);
  kit.renderHourly(w, d, T, { count: 6, spacing: 10, colWidth: 38, rain: true, compact: true });

  // 3. 三天预报 | 节日倒计时
  w.addSpacer(5);
  const bottom = kit.row(w, { spacing: 0, vAlign: 'top' });
  kit.renderDaily(bottom, d, T, { count: 3, size: 12 });
  bottom.addSpacer(12);
  const fr = kit.column(bottom, { spacing: 3 });
  fr.size = new Size(116, 0);
  kit.renderFestivals(fr, d, T, { size: 12, count: 4, title: '节日倒计时', showTerm: false });

  // 4. GLM 额度：两行，重置时间靠右；下面一行 DeepSeek 余额
  w.addSpacer(5);
  kit.renderQuota(w, d, T, { size: 12, wide: true, compact: true });
  kit.renderDeepseekBalance(w, d, T, { size: 12, wide: true, compact: true });

  // 5. Plus 紧接在 DeepSeek 下方，避免弹性间距把两行分开
  kit.renderPlusQuota(w, d, T, { wide: true });
}

/** 头部右侧的当前天气：图标 + 温度 + 高低温 */
function weatherMain(parent, d, T) {
  if (!kit.hasWeather(d.wx)) {
    kit.addText(parent, '—°', { font: F.semibold(24), color: T.tertiary, lineLimit: 1 });
    return;
  }
  const w = d.wx.now;
  const c = kit.tempColor(w.temp, T);
  const r = kit.row(parent, { spacing: 8 });
  kit.addSymbol(r, w.symbol, { size: 32, color: c });
  const col = kit.column(r, { spacing: 0 });
  kit.addText(col, `${w.temp}°`, { font: F.semibold(24), color: c, lineLimit: 1 });
  const hi = d.wx.daily[0];
  kit.addText(col, hi ? `${hi.lo}° / ${hi.hi}°` : w.condition, { font: F.regular(11), color: T.secondary });
}

/** 锁屏组件：单行 / 圆形 / 矩形 */
function buildLockScreen(w, d, T) {
  const hasWx = kit.hasWeather(d.wx);
  if (d.fam === 'inline') {
    const temp = hasWx ? ` · ${d.wx.now.temp}° ${d.wx.now.condition}` : '';
    const e = d.events[0];
    const fest = e && e.days === 0 ? ` · ${e.name}` : '';
    kit.addText(w, `${kit.lunarText(d.now)}${temp}${fest}`, { font: F.regular(14), color: T.text });
  } else if (d.fam === 'circular') {
    kit.addText(w, hasWx ? `${d.wx.now.temp}°` : String(d.now.getDate()), { font: F.bold(hasWx ? 20 : 22), color: hasWx ? kit.tempColor(d.wx.now.temp, T) : T.text, align: 'center', lineLimit: 1 });
    kit.addText(w, hasWx ? kit.WEEKDAYS[d.now.getDay()] : kit.lunarText(d.now), { font: F.semibold(10), color: T.secondary, align: 'center', lineLimit: 1 });
  } else {
    kit.addText(w, `${d.now.getMonth() + 1}月${d.now.getDate()}日 ${kit.WEEKDAYS[d.now.getDay()]} · ${kit.lunarText(d.now)}`, { font: F.semibold(12), color: T.text, lineLimit: 1, minScale: 0.8 });
    const r1 = kit.row(w, { spacing: 5 });
    if (hasWx) {
      const wn = d.wx.now;
      const hi = d.wx.daily[0];
      kit.addSymbol(r1, wn.symbol, { size: 14, color: kit.tempColor(wn.temp, T) });
      kit.addText(r1, `${wn.temp}° ${hi ? `${hi.lo}°~${hi.hi}° ` : ''}${wn.condition}`, { font: F.regular(12), color: T.secondary, lineLimit: 1, minScale: 0.8 });
    } else {
      kit.addText(r1, `天气不可用 · ${kit.weatherHint(d.wx)}`, { font: F.regular(12), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
    }
    kit.fillWidth(r1); // 锁屏矩形组件里也靠左对齐
    const r2 = kit.row(w, { spacing: 5 });
    festivalText(r2, d, T, 12);
    kit.fillWidth(r2);
  }
  w.url = CALENDAR_URL;
}

// ───────────── 和风天气凭证设置（只在应用内） ─────────────

async function setupQweather() {
  const cur = kit.qweatherCreds();
  const a = new Alert();
  a.title = '和风天气凭证';
  a.message = '在 console.qweather.com 创建项目并添加凭据后：\n· API Host：控制台「设置」页，形如 abcxyz.qweatherapi.com\n· API Key：控制台「项目管理」里创建\n\n只保存在本机系统钥匙串，不会写入文件。';
  a.addTextField('API Host（如 abcxyz.qweatherapi.com）', cur.host);
  a.addTextField('API Key', cur.key);
  a.addAction('保存并测试');
  a.addCancelAction('取消');
  if (cur.host || cur.key) a.addAction('清除已保存的凭证');
  const i = await a.presentAlert();
  if (i === 1) return; // 取消
  const b = new Alert();
  b.addAction('好');
  if (i === 2) { // 清除
    kit.setQweatherCreds('', '');
    b.title = '已清除';
    b.message = '小组件会显示「还没设置和风天气 Key」。';
    await b.presentAlert();
    return;
  }
  const host = a.textFieldValue(0);
  const key = a.textFieldValue(1);
  if (!host || !host.trim() || !key || !key.trim()) {
    b.title = '没有填完';
    b.message = '请把 API Host 和 API Key 都填上后再点「保存并测试」。';
    await b.presentAlert();
    return;
  }
  kit.setQweatherCreds(host, key);
  const wx = await kit.fetchWeather('');
  b.title = kit.hasWeather(wx) ? '已保存，天气获取成功' : '已保存，但没取到天气';
  b.message = kit.hasWeather(wx)
    ? `${wx.place || '定位'} ${wx.now.temp}° ${wx.now.condition}，小时 ${wx.hourly.length} 条，逐日 ${wx.daily.length} 条`
    : `原因：${wx.detail || wx.error}`;
  await b.presentAlert();
}

// ───────────── DeepSeek API Key 设置（只在应用内） ─────────────

async function setupDeepseekKey() {
  const old = kit.deepseekApiKey();
  const a = new Alert();
  a.title = 'DeepSeek API Key';
  a.message = '粘贴 DeepSeek 开放平台的 API Key（platform.deepseek.com → API keys）。\n\n只保存在本机的系统钥匙串里，不会写入文件，也不会发往 DeepSeek 以外的任何地方。';
  a.addTextField('API Key', old);
  a.addAction('保存并测试');
  a.addCancelAction('取消');
  if (old) a.addAction('删除已保存的 Key');
  const i = await a.presentAlert();
  if (i === 1) return; // 取消
  const b = new Alert();
  b.addAction('好');
  if (i === 2) { // 删除
    kit.setDeepseekApiKey('');
    b.title = '已删除';
    b.message = '小组件上会显示「未设置 Key」。';
    await b.presentAlert();
    return;
  }
  const key = a.textFieldValue(0);
  if (!key || !key.trim()) {
    b.title = '没有输入';
    b.message = '请粘贴 API Key 后再点「保存并测试」。';
    await b.presentAlert();
    return;
  }
  kit.setDeepseekApiKey(key);
  const bal = await kit.fetchDeepseekBalance({ apiKey: key.trim(), noCache: true });
  b.title = bal.error ? '已保存，但没取到余额' : '已保存，余额获取成功';
  b.message = bal.error
    ? `原因：${bal.detail || bal.error}`
    : `DeepSeek 余额 ${kit.moneyText(bal.total, bal.currency)}${bal.granted ? `（含赠金 ${kit.moneyText(bal.granted, bal.currency)}）` : ''}`;
  await b.presentAlert();
}

// ───────────── GLM API Key 设置（只在应用内） ─────────────

async function setupGlmKey() {
  const old = kit.glmApiKey();
  const a = new Alert();
  a.title = 'GLM Coding Plan API Key';
  a.message = '粘贴智谱开放平台的 API Key（bigmodel.cn → 右上角头像 → API Keys）。\n\n只保存在本机的系统钥匙串里，不会写入文件，也不会发往智谱以外的任何地方。';
  a.addTextField('API Key', old);
  a.addAction('保存并测试');
  a.addCancelAction('取消');
  if (old) a.addAction('删除已保存的 Key');
  // 文本框不支持 sheet 弹出方式，这里必须用 presentAlert
  const i = await a.presentAlert();
  if (i === 1) return; // 取消
  const b = new Alert();
  b.addAction('好');
  if (i === 2) { // 删除
    kit.setGlmApiKey('');
    b.title = '已删除';
    b.message = '小组件上会显示「未设置 Key」。';
    await b.presentAlert();
    return;
  }
  const key = a.textFieldValue(0);
  if (!key || !key.trim()) {
    b.title = '没有输入';
    b.message = '请粘贴 API Key 后再点「保存并测试」。';
    await b.presentAlert();
    return;
  }
  kit.setGlmApiKey(key);
  const q = await kit.fetchGlmQuota({ apiKey: key.trim(), noCache: true });
  b.title = q.error ? '已保存，但没取到额度' : '已保存，额度获取成功';
  b.message = q.error
    ? `原因：${q.detail || q.error}`
    : `${q.plan ? q.plan + ' · ' : ''}5 小时已用 ${Math.round(q.five.used)}%（${kit.resetText(q.five.resetAt, new Date())}）${q.week ? `，本周已用 ${Math.round(q.week.used)}%` : ''}`;
  await b.presentAlert();
}

// ───────────── 主流程 ─────────────

async function main() {
  try {
    kit = importModule('WorkbenchKit');
  } catch (e) {
    try { kit = importModule('WorkbenchKit.js'); }
    catch (e2) { reportError(`无法引入 WorkbenchKit：${(e2 && e2.message) || e2}\n请确认 WorkbenchKit.js 与本脚本在同一目录（Scriptable 的 iCloud 目录）。`, '缺少 WorkbenchKit'); return; }
  }
  ({ CONFIG, F, CALENDAR_URL } = kit);

  let fam = widgetFamily();
  const param = parseParam(args.widgetParameter);

  if (inApp()) {
    const a = new Alert();
    a.title = '个人工作台';
    a.message = '选择要预览的组件尺寸：';
    a.addAction('预览 · 中尺寸');
    a.addAction('预览 · 小尺寸');
    a.addAction('预览 · 大尺寸');
    const qw = kit.qweatherCreds();
    a.addAction(qw.host && qw.key ? '更换和风天气凭证' : '设置和风天气凭证');
    a.addAction(kit.glmApiKey() ? '更换 GLM API Key' : '设置 GLM API Key');
    a.addAction(kit.deepseekApiKey() ? '更换 DeepSeek API Key' : '设置 DeepSeek API Key');
    a.addCancelAction('取消');
    const i = await a.presentSheet();
    if (i === 0) fam = 'medium';
    else if (i === 1) fam = 'small';
    else if (i === 2) fam = 'large';
    else if (i === 3) { await setupQweather(); fam = 'medium'; } // 设置完顺手预览中尺寸
    else if (i === 4) { await setupGlmKey(); fam = 'medium'; }
    else if (i === 5) { await setupDeepseekKey(); fam = 'medium'; }
    else return;
  }

  const d = await gather(fam, param);
  const T = kit.theme();
  const w = new ListWidget();
  if (CONFIG.background) w.backgroundColor = new Color(CONFIG.background);

  switch (fam) {
    case 'small': buildSmall(w, d, T); break;
    case 'large': buildLarge(w, d, T); break;
    case 'inline': case 'circular': case 'rect': buildLockScreen(w, d, T); break;
    default: buildMedium(w, d, T);
  }
  // 小尺寸与锁屏组件只有一个点按目标：打开日历
  if (fam !== 'medium' && fam !== 'large') w.url = CALENDAR_URL;
  let refreshMinutes = fam === 'inline' || fam === 'circular' || fam === 'rect' ? 60 : 30;
  if (d.plus && (d.plus.error || d.plus.stale)) refreshMinutes = 15;
  w.refreshAfterDate = new Date(Date.now() + refreshMinutes * 60000);
  Script.setWidget(w);

  // 应用内运行：直接弹出真实尺寸的预览（presentXxx 返回的 Promise 在预览关闭后结束）
  if (inApp()) {
    try {
      if (fam === 'small') await w.presentSmall();
      else if (fam === 'large') await w.presentLarge();
      else await w.presentMedium();
    } catch (e) { /* 旧版本不支持预览时忽略 */ }
  }
}

main().catch(err => reportError(err));
