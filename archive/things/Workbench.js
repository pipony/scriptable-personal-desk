'use strict';
/*
 * Workbench.js —— 个人工作台小组件
 * ------------------------------------------------------------------
 * 一屏汇集：Things 待办（经快捷指令同步）· 天气 · 农历与节日 · 电量与充电提醒
 * 自动适配 小 / 中 / 大 组件，以及 iOS 16+ 锁屏组件。
 *
 * 小组件参数（添加小组件时在「参数」里填写，可留空）：
 *   北京            → 固定天气城市
 *   city=北京; todos=6
 * 在 Scriptable 应用内直接运行：弹出菜单，可一键同步 Things 或按尺寸预览组件。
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

function parseParam(raw) {
  const p = { city: '', maxTodos: null };
  const s = String(raw || '').trim();
  if (!s) return p;
  for (const part of s.split(/[;,，；]+/)) {
    const kv = part.trim();
    if (!kv) continue;
    const eq = kv.split('=');
    if (eq.length >= 2) {
      const k = eq[0].trim();
      const v = eq.slice(1).join('=').trim();
      if (/^(city|城市)$/i.test(k)) p.city = v;
      else if (/^(todos?|待办)$/i.test(k)) p.maxTodos = parseInt(v, 10) || null;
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
  const [wx, things] = await Promise.all([kit.fetchWeather(param.city), Promise.resolve(kit.loadThings())]);
  const todos = kit.classifyTodos(things.todos, now);
  const syncedAt = things.syncedAt;
  const stale = !syncedAt || now - syncedAt > CONFIG.staleHours * 3600000;
  const maxKey = { small: 'small', medium: 'medium', large: 'large' }[fam] || 'medium';
  const todayTerm = kit.todayTerm(now);
  const nextTerm = kit.nextTerm(now);
  return {
    fam, now, wx, todos, syncedAt, stale, neverSynced: !syncedAt,
    maxTodos: param.maxTodos || CONFIG.maxTodos[maxKey],
    events: kit.upcomingEvents(now, 4, ['lunar', 'solar']),
    term: todayTerm
      ? { name: todayTerm.name, days: 0, isToday: true }
      : nextTerm ? { name: nextTerm.name, days: nextTerm.days, isToday: false } : null,
    thingsUrl: kit.thingsListUrl(),
    syncUrl: kit.shortcutURL(CONFIG.thingsShortcut),
    battery: kit.batteryStatus(),
    lunar: kit.lunarFullText(now),
  };
}

// ───────────── 公共小块 ─────────────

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

function weatherMain(parent, d, T) {
  if (!kit.hasWeather(d.wx)) {
    kit.addText(parent, `天气不可用 · ${kit.weatherHint(d.wx)}`, { font: F.regular(12), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
    return;
  }
  // [图标] [温度 / 高低温]，整体靠右
  const w = d.wx.now;
  const c = kit.tempColor(w.temp, T);
  const r = kit.row(parent, { spacing: 8 });
  kit.addSymbol(r, w.symbol, { size: 32, color: c });
  const col = kit.column(r, { spacing: 0 });
  kit.addText(col, `${w.temp}°`, { font: F.semibold(24), color: c, lineLimit: 1 });
  const hi = d.wx.daily[0];
  kit.addText(col, hi ? `${hi.lo}° / ${hi.hi}°` : w.condition, { font: F.regular(11), color: T.secondary });
}

function batteryFooter(parent, d, T, withBar) {
  const b = d.battery;
  if (!b) return;
  const c = new Color(b.colorHex);
  kit.addSymbol(parent, b.symbol, { size: 14, color: c });
  if (withBar) kit.batteryBar(parent, b, T, 64);
  kit.addText(parent, `${b.pct}%`, { font: F.semibold(11), color: T.text });
  if (b.advice !== `${b.pct}%`) {
    kit.addText(parent, b.advice, { font: F.regular(10), color: new Color(b.colorHex), lineLimit: 1, minScale: 0.8 });
  }
}

// ───────────── 各尺寸布局 ─────────────

function buildSmall(w, d, T) {
  w.setPadding(12, 14, 12, 14);
  const head = kit.row(w, { spacing: 6 });
  const dc = kit.column(head, { spacing: 0 });
  kit.addText(dc, `${d.now.getMonth() + 1}月${d.now.getDate()}日 ${kit.WEEKDAYS[d.now.getDay()]}`, { font: F.bold(14), color: T.text, url: CALENDAR_URL, lineLimit: 1, minScale: 0.9 });
  kit.addText(dc, kit.lunarText(d.now), { font: F.regular(10), color: T.secondary, lineLimit: 1, minScale: 0.8 });
  head.addSpacer();
  weatherMini(head, d, T, 15);

  w.addSpacer(6);
  kit.renderTodos(w, d, T, { max: d.maxTodos, titleSize: 12, itemSize: 12, itemSpacing: 2, titleGap: 3, showDeadline: false });

  w.addSpacer();
  const foot = kit.row(w, { spacing: 5 });
  kit.renderBattery(foot, d.battery, T, { size: 11, symbolSize: 12, colorize: true });
  foot.addSpacer();
  const e = d.events[0];
  if (e) kit.addText(foot, `${e.name} ${e.days === 0 ? '今天' : e.days + '天'}`, { font: F.semibold(11), color: e.days <= 3 ? T.accent : T.secondary, lineLimit: 1, minScale: 0.8 });
}

function buildMedium(w, d, T) {
  w.setPadding(12, 15, 12, 15);
  // 两列高度不同，必须顶对齐（横向 stack 默认垂直居中，会把矮的一列挤到中间）
  const root = kit.row(w, { spacing: 0, vAlign: 'top' });

  // 左列：日期 + 待办
  const left = kit.column(root, { spacing: 0 });
  const head = kit.row(left, { spacing: 6 });
  const dc = kit.column(head, { spacing: 0 });
  kit.addText(dc, `${d.now.getMonth() + 1}月${d.now.getDate()}日 ${kit.WEEKDAYS[d.now.getDay()]}`, { font: F.bold(15), color: T.text, url: CALENDAR_URL, lineLimit: 1 });
  kit.addText(dc, kit.lunarText(d.now), { font: F.regular(11), color: T.secondary, lineLimit: 1, minScale: 0.8 });
  left.addSpacer(5);
  kit.renderTodos(left, d, T, { max: d.maxTodos, titleSize: 13, itemSize: 13, itemSpacing: 3, titleGap: 3, showAdd: true, showSync: true });

  // 右列：天气 / 电量 / 节日（固定宽度，避免被长标题挤压）
  root.addSpacer(8);
  const right = kit.column(root, { spacing: 2 });
  right.size = new Size(108, 0); // 固定宽度（高度 0 = 自适应）。节日行里有弹性占位，不固定宽度会把右列撑开、挤窄左列
  if (kit.hasWeather(d.wx)) {
    const wr = kit.row(right, { spacing: 5 });
    const w = d.wx.now;
    kit.addSymbol(wr, w.symbol, { size: 20, color: kit.tempColor(w.temp, T) });
    kit.addText(wr, `${w.temp}°`, { font: F.semibold(20), color: kit.tempColor(w.temp, T), lineLimit: 1 });
    if (d.wx.place) kit.addText(right, d.wx.place, { font: F.regular(10), color: T.tertiary, lineLimit: 1 });
    const hi = d.wx.daily[0];
    kit.addText(right, hi ? `${hi.lo}° ~ ${hi.hi}° · ${w.condition}` : w.condition, { font: F.regular(11), color: T.secondary, lineLimit: 1, minScale: 0.8 });
  } else {
    kit.addText(right, '天气不可用', { font: F.regular(11), color: T.tertiary });
    kit.addText(right, kit.weatherHint(d.wx), { font: F.regular(10), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
  }
  right.addSpacer();
  kit.renderBattery(right, d.battery, T, { size: 12, symbolSize: 13, advice: true });
  kit.renderFestivals(right, d, T, { size: 11, count: 2, title: null, showTerm: true });
}

function buildLarge(w, d, T) {
  w.setPadding(14, 16, 12, 16);

  // 1. 头部：大号日期 | 农历·节气 | 天气
  const head = kit.row(w, { spacing: 0 });
  const dc = kit.column(head, { spacing: 0 });
  kit.addText(dc, `${d.now.getMonth() + 1}月 ${kit.WEEKDAYS[d.now.getDay()]}`, { font: F.medium(13), color: T.secondary, url: CALENDAR_URL });
  kit.addText(dc, String(d.now.getDate()), { font: F.bold(34), color: T.text, url: CALENDAR_URL, lineLimit: 1 });
  head.addSpacer(10);
  const mid = kit.column(head, { spacing: 2 });
  mid.setPadding(3, 0, 0, 0);
  kit.addText(mid, d.lunar, { font: F.medium(13), color: T.text });
  if (kit.hasWeather(d.wx)) {
    const wn = d.wx.now;
    const extra = wn.rainChance >= 30 ? ` · 降雨 ${wn.rainChance}%` : '';
    const place = d.wx.place ? `${d.wx.place} · ` : '';
    kit.addText(mid, `${place}${wn.condition} · 体感 ${wn.feelsLike}°${extra}`, { font: F.regular(11), color: T.secondary, lineLimit: 1, minScale: 0.8 });
  } else {
    kit.addText(mid, `天气不可用 · ${kit.weatherHint(d.wx)}`, { font: F.regular(11), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
  }
  if (d.term) kit.addText(mid, d.term.isToday ? `今天是${d.term.name}` : `下一节气 ${d.term.name} · ${kit.relativeDaysText(d.term.days)}`, { font: F.regular(11), color: T.tertiary });
  head.addSpacer();
  weatherMain(head, d, T); // 内部处理不可用的情况

  // 2. 待办
  w.addSpacer(8);
  kit.renderTodos(w, d, T, { max: d.maxTodos, titleSize: 13, itemSize: 13, itemSpacing: 4, titleGap: 5, showAdd: true, showSync: true, syncText: true });

  // 3. 底部：小时天气 | 节日倒计时
  w.addSpacer();
  const bottom = kit.row(w, { spacing: 0, vAlign: 'top' });
  // 可用宽度约 297pt：小时天气 5 列（约 160）+ 间隔 12 + 节日 116
  kit.renderHourly(bottom, d, T, { count: 5, spacing: 8 });
  bottom.addSpacer(12);
  const fr = kit.column(bottom, { spacing: 3 });
  fr.size = new Size(116, 0);
  kit.renderFestivals(fr, d, T, { size: 12, count: 3, title: '节日倒计时', showTerm: false });

  // 4. 页脚：电量进度 + 更新时间
  w.addSpacer(6);
  const foot = kit.row(w, { spacing: 6 });
  batteryFooter(foot, d, T, true);
  foot.addSpacer();
  kit.addText(foot, `${kit.pad2(d.now.getHours())}:${kit.pad2(d.now.getMinutes())} 更新`, { font: F.regular(10), color: T.tertiary });
}

function buildLockScreen(w, d, T) {
  if (d.fam === 'inline') {
    const n = d.todos.today.length + d.todos.evening.length;
    const temp = kit.hasWeather(d.wx) ? `${d.wx.now.temp}° ${d.wx.now.condition}` : '';
    kit.addText(w, `${kit.lunarText(d.now)} · ${temp}${n ? ` · 待办 ${n}` : ''}`.replace(/ · $/, ''), { font: F.regular(14), color: T.text });
  } else if (d.fam === 'circular') {
    kit.addText(w, String(d.now.getDate()), { font: F.bold(22), color: T.text, align: 'center', lineLimit: 1 });
    const n = d.todos.today.length + d.todos.evening.length;
    kit.addText(w, n ? `${n} 项` : kit.WEEKDAYS[d.now.getDay()], { font: F.semibold(10), color: n ? T.accent : T.secondary, align: 'center', lineLimit: 1 });
  } else {
    kit.addText(w, `${d.now.getMonth() + 1}月${d.now.getDate()}日 ${kit.WEEKDAYS[d.now.getDay()]} · ${kit.lunarText(d.now)}`, { font: F.semibold(12), color: T.text, lineLimit: 1, minScale: 0.8 });
    const r1 = kit.row(w, { spacing: 5 });
    if (kit.hasWeather(d.wx)) {
      const wn = d.wx.now;
      kit.addSymbol(r1, wn.symbol, { size: 14, color: kit.tempColor(wn.temp, T) });
      const hi = d.wx.daily[0];
      kit.addText(r1, `${wn.temp}° ${hi ? `${hi.lo}°~${hi.hi}° ` : ''}${wn.condition}`, { font: F.regular(12), color: T.secondary, lineLimit: 1, minScale: 0.8 });
    }
    const n = d.todos.today.length + d.todos.evening.length + d.todos.overdue.length;
    const r2 = kit.row(w, { spacing: 5 });
    kit.addSymbol(r2, 'checklist', { size: 12, color: T.accent });
    kit.addText(r2, n ? `待办 ${n} 项${d.todos.overdue.length ? `（逾期 ${d.todos.overdue.length}）` : ''}` : '暂无待办', { font: F.regular(12), color: d.todos.overdue.length ? T.red : T.text, lineLimit: 1, minScale: 0.8 });
  }
  w.url = d.thingsUrl;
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
    const synced = kit.syncedText(kit.loadThings().syncedAt, new Date()) || '尚未同步';
    const a = new Alert();
    a.title = '个人工作台';
    a.message = `Things 待办：${synced}\n快捷指令：「${CONFIG.thingsShortcut}」\n\n选择要预览的组件尺寸：`;
    a.addAction('同步 Things 待办');
    a.addAction('预览 · 中尺寸');
    a.addAction('预览 · 小尺寸');
    a.addAction('预览 · 大尺寸');
    a.addCancelAction('取消');
    const i = await a.presentSheet();
    if (i === 0) { await kit.openShortcut(CONFIG.thingsShortcut); return; }
    if (i === 1) fam = 'medium';
    else if (i === 2) fam = 'small';
    else if (i === 3) fam = 'large';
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
  if (fam === 'small') w.url = d.thingsUrl;
  w.refreshAfterDate = new Date(Date.now() + (fam === 'inline' || fam === 'circular' || fam === 'rect' ? 60 : 30) * 60000);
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
