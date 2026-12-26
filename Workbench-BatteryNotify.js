'use strict';
/*
 * Workbench-BatteryNotify.js —— 充电提醒
 * ------------------------------------------------------------------
 * 规则（在 WorkbenchKit.js 的 CONFIG 中修改）：
 *   · 未充电 且 电量 ≤ lowBattery（默认 20%）      → 「该充电了」
 *   · 充电中 且 电量 ≥ unplugAt（默认 80%）          → 「可以拔掉充电器了」
 *   · 充电中 且 电量 ≥ 98%（notifyFull = true 时）   → 「已充满」
 * 只在状态“跨越阈值”时提醒一次，不会反复轰炸（状态记录在 workbench/battery-state.json）。
 *
 * 用法：在「快捷指令」App 里创建自动化（建议两种各建一个，关闭“运行前询问”）：
 *   自动化 → 充电器 → 已连接 / 未连接 → 运行本脚本
 *   自动化 → 电量 → 低于 25%                 → 运行本脚本
 * 在 Scriptable 中直接运行本脚本可查看当前状态并发送测试通知。
 */

// 引入共享模块（兼容带/不带 .js 后缀两种写法）
let kit;
try { kit = importModule('WorkbenchKit'); } catch (e) { kit = importModule('WorkbenchKit.js'); }
const { CONFIG } = kit;
// config.runsInApp 是布尔属性（兼容写成方法的情况）
const inApp = () => { try { return typeof config.runsInApp === 'function' ? !!config.runsInApp() : !!config.runsInApp; } catch (e) { return false; } };

function decide(b, prev) {
  const msgs = [];
  const wasLow = prev && !prev.charging && prev.level <= CONFIG.lowBattery;
  if (!b.charging && b.level <= CONFIG.lowBattery && !wasLow) msgs.push(`🔋 电量 ${b.pct}%，该充电了`);
  const wasHigh = prev && prev.charging && prev.level >= CONFIG.unplugAt;
  if (b.charging && b.level >= CONFIG.unplugAt && !wasHigh) msgs.push(`⚡ 已充到 ${b.pct}%，可以拔掉充电器了`);
  const wasFull = prev && prev.charging && prev.level >= 0.98;
  if (CONFIG.notifyFull && b.charging && b.level >= 0.98 && !wasFull) msgs.push(`✅ 已充满 ${b.pct}%`);
  return msgs;
}

function notify(body) {
  // Scriptable 的通知类叫 Notification（不是 Notify）
  const n = new Notification();
  n.title = '充电提醒';
  n.body = body;
  try { n.sound = 'default'; } catch (e) { /* ignore */ }
  n.schedule();
}

(async () => {
  const b = kit.batteryStatus();
  const prevRaw = kit.readJSON('battery-state.json');
  const prev = prevRaw && typeof prevRaw.level === 'number' ? prevRaw : null;
  if (b) kit.writeJSON('battery-state.json', { level: b.level, charging: b.charging, at: b.at });

  const msgs = b ? decide(b, prev) : [];

  if (inApp()) {
    const a = new Alert();
    a.title = msgs.length ? `本次会提醒 ${msgs.length} 条` : '充电提醒 · 当前状态';
    a.message = (b
      ? `${b.pct}% · ${b.charging ? '充电中' : '使用电池'}\n${b.advice}\n\n`
      : '无法读取电量。\n\n')
      + `规则：电量 ≤ ${Math.round(CONFIG.lowBattery * 100)}% 提醒充电；充电到 ${Math.round(CONFIG.unplugAt * 100)}% 提醒拔电源。\n`
      + (msgs.length ? `\n${msgs.join('\n')}` : '\n本次无需提醒。');
    a.addAction('发送测试通知');
    a.addAction(msgs.length ? '发送并关闭' : '关闭');
    const i = await a.presentAlert();
    if (i === 0) notify('🔔 这是一条测试通知');
    if (msgs.length) msgs.forEach(notify);
  } else {
    msgs.forEach(notify);
  }
  Script.complete();
})().catch(err => {
  if (inApp()) {
    const a = new Alert();
    a.title = '充电提醒脚本出错';
    a.message = String((err && err.message) || err);
    a.addAction('好');
    a.presentAlert();
  }
});
