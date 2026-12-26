'use strict';
/*
 * Workbench-ThingsSync.js —— 把快捷指令送来的 Things 待办写入本地缓存
 * ------------------------------------------------------------------
 * 本脚本由快捷指令「Workbench 同步 Things」中的「运行 Scriptable 脚本」动作调用，
 * 不需要手动运行。快捷指令把待办文本放进「参数」（推荐）或「输入」，每行一项：
 *
 *   标题 ¦ 2026-12-23 ¦ 2026-12-31 ¦ false ¦ 项目名
 *         （开始日期）  （截止日期，可省）  （是否晚间，可省）  （可省）
 *
 * 写入成功后，Workbench 小组件会在下次刷新时显示最新待办。
 */

// 引入共享模块（兼容带/不带 .js 后缀两种写法）
let kit;
try { kit = importModule('WorkbenchKit'); } catch (e) { kit = importModule('WorkbenchKit.js'); }
// config.runsInApp 是布尔属性（兼容写成方法的情况）
const inApp = () => { try { return typeof config.runsInApp === 'function' ? !!config.runsInApp() : !!config.runsInApp; } catch (e) { return false; } };

(async () => {
  // 快捷指令「运行 Scriptable 脚本」的两种传参方式：
  //   「参数」→ args.shortcutParameter（旧版本也可能是 args.widgetParameter）
  //   「输入」→ args.plainTexts
  // 优先取「参数」。
  const rawParam = args.shortcutParameter != null && args.shortcutParameter !== '' ? args.shortcutParameter : args.widgetParameter;
  const fromParam = rawParam ? String(rawParam) : '';
  const fromInput = Array.isArray(args.plainTexts) ? args.plainTexts.map(String).join('\n') : '';
  const text = fromParam || fromInput;

  // 在应用内手动运行且没有任何输入：不动缓存，只说明用法（避免把空列表写成“已同步 0 项”）
  if (inApp() && !text) {
    const cur = kit.loadThings();
    const a = new Alert();
    a.title = 'Workbench-ThingsSync';
    a.message = (cur.syncedAt
      ? `当前缓存：${cur.todos.length} 项待办（${kit.syncedText(cur.syncedAt, new Date())}）。`
      : '尚未同步过。')
      + `\n\n本脚本由快捷指令「${kit.CONFIG.thingsShortcut}」调用，用来接收 Things 待办。`
      + '\n手动运行不会改动缓存。需要同步时请运行 Workbench，选「同步 Things 待办」。';
    a.addAction('好');
    if (cur.syncedAt) a.addAction('清除缓存');
    const i = await a.presentAlert();
    if (cur.syncedAt && i === 1) {
      kit.clearThings();
      const b = new Alert();
      b.title = '已清除缓存';
      b.message = '小组件会重新提示同步 Things。';
      b.addAction('好');
      await b.presentAlert();
    }
    Script.complete();
    return;
  }

  const todos = kit.parseThingsLines(text);
  const ok = kit.saveThings(todos);

  if (inApp()) {
    const a = new Alert();
    a.title = ok ? `已缓存 ${todos.length} 项待办` : '写入缓存失败';
    a.message = todos.length ? todos.slice(0, 8).map(t => `• ${t.title}`).join('\n') : '（快捷指令没有传来任何待办）';
    a.addAction('好');
    await a.presentAlert();
  }
  Script.complete();
})().catch(err => {
  if (inApp()) {
    const a = new Alert();
    a.title = '同步失败';
    a.message = String((err && err.message) || err);
    a.addAction('好');
    a.presentAlert();
  }
});
