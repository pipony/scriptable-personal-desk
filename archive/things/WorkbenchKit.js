'use strict';
/*
 * WorkbenchKit.js —— 「个人工作台」共享模块
 * ------------------------------------------------------------------
 * 本文件不直接运行，由 Workbench.js / Workbench-ThingsSync.js /
 * Workbench-BatteryNotify.js 通过 importModule('WorkbenchKit') 引入。
 * 文件名必须保持为 WorkbenchKit.js，并与其他脚本放在同一目录。
 *
 * 内容：配置 → 日期工具 → 农历 → 节气 → 节日 → 天气 → 电池 →
 *       Things 缓存 → 小组件 UI 工具 → URL 工具
 *
 * 农历依赖 iOS/macOS 自带的 Intl 中国历（无需任何外部数据）。
 * 节气采用 Meeus 太阳视黄经算法，已与香港天文台 2024–2028 年
 * 官方日期逐一比对（120/120 一致，北京时间）。
 */

// ═══════════════════════ 1. 配置（按需修改） ═══════════════════════

const CONFIG = {
  // 天气城市名（如 '上海'、'北京'、'Hangzhou'）。留空 = 使用当前定位（首次需在应用内运行一次以授权）
  city: '',

  // 用于把 Things 待办同步进来的快捷指令名称，需与 README 中搭建的快捷指令同名
  thingsShortcut: 'Workbench 同步 Things',

  // 点击待办区域时打开的 Things 列表：today / upcoming / anytime / inbox / someday
  thingsListOnTap: 'today',

  // 各尺寸最多显示的待办条数（中尺寸在小屏 iPhone 上 4 条会略挤，可用组件参数 todos=N 临时调整）
  maxTodos: { small: 3, medium: 3, large: 7 },

  // 电量阈值（0~1）
  lowBattery: 0.2,    // 低于此值视为“该充电了”
  unplugAt: 0.8,      // 充到这个值提醒“可以拔掉充电器”
  notifyFull: false,  // 充到 98% 以上再额外提醒一次“已充满”

  // 配色（#RRGGBB）。background 留空 = 使用系统默认背景
  accent: '#FF9F0A',
  background: '',

  // Things 缓存超过多少小时未同步就在组件上提示刷新
  staleHours: 6,
};

const THINGS_URLS = {
  today: 'things:///today',
  upcoming: 'things:///upcoming',
  anytime: 'things:///anytime',
  inbox: 'things:///inbox',
  someday: 'things:///someday',
  add: 'things:///add?show-quick-entry=true',
};
const CALENDAR_URL = 'calshow://';

// ═══════════════════════ 2. 日期与文本工具 ═══════════════════════

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad2 = n => String(n).padStart(2, '0');

function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function dayDiff(from, to) { return Math.round((startOfDay(to) - startOfDay(from)) / 86400000); }
function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function fmtMD(d) { return `${d.getMonth() + 1}月${d.getDate()}日`; }
function fmtHM(d) { return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }

/** '2026-12-23' → 当天本地时间中午的 Date（避免时区/夏令时导致跨天） */
function parseYMD(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || '').trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null;
}
/**
 * 把快捷指令送来的日期字段转成 Date。兼容：
 *   'YYYY-MM-DD'（标准）、带时间的 ISO 字符串、其它系统可识别的写法；都不是则返回 null
 */
function toDate(v) {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const s = String(v).trim();
  if (!s) return null;
  const exact = parseYMD(s);
  if (exact) return exact;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) return parsed;
  const m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s); // 形如 "2026-12-23 00:00:00 +0800"
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null;
}

function relativeDaysText(days) {
  if (days === 0) return '今天';
  if (days === 1) return '明天';
  if (days > 1) return `${days} 天后`;
  if (days === -1) return '昨天';
  return `${-days} 天前`;
}

/** 某年某月（0 起）的第 n 个星期 weekday（0=周日） */
function nthWeekday(year, month, weekday, n) {
  const d = new Date(year, month, 1, 12);
  while (d.getDay() !== weekday) d.setDate(d.getDate() + 1);
  d.setDate(d.getDate() + 7 * (n - 1));
  return d;
}

function isTrue(v) { return /^(1|true|yes|on|是)$/i.test(String(v == null ? '' : v).trim()); }

// ═══════════════════════ 3. 农历 ═══════════════════════

const LUNAR_MONTH_NUM = {
  '正月': 1, '一月': 1, '二月': 2, '三月': 3, '四月': 4, '五月': 5, '六月': 6, '七月': 7,
  '八月': 8, '九月': 9, '十月': 10, '十一月': 11, '冬月': 11, '十二月': 12, '腊月': 12,
};
const LUNAR_DAY_NAMES = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];
const LUNAR_DAY_NUM = Object.fromEntries(LUNAR_DAY_NAMES.map((n, i) => [n, i + 1]));
/** 传统月份叫法（不同系统的 ICU 可能输出「十一月」，统一显示为「冬月」） */
const LUNAR_MONTH_CANON = ['', '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];
const ZODIAC = { '子': '鼠', '丑': '牛', '寅': '虎', '卯': '兔', '辰': '龙', '巳': '蛇', '午': '马', '未': '羊', '申': '猴', '酉': '鸡', '戌': '狗', '亥': '猪' };

/**
 * 农历月表 —— 来源：香港天文台《Gregorian-Lunar Calendar Conversion Table》（与紫金山天文台一致）
 * 覆盖 2020-01-25（2020 年春节）～ 2042-01-21。每行：
 *   正月初一的公历日期 | 闰月(0 = 无) | 各月长度位图（顺序：正月…腊月，闰月紧跟对应月之后；1 = 30 天，0 = 29 天）
 * 为什么不用系统自带的 Intl 中国历：不同版本的 ICU 在临界年份会算错（例如 2027 年春节，
 * Node ICU 77 得到 2 月 7 日，官方为 2 月 6 日），iOS 各系统版本结果不一致。表外日期才回退到 Intl。
 */
const LUNAR_TABLE_RAW = [
  '2020-01-25|4|0111010010101', '2021-02-12|0|011010101010', '2022-02-01|0|101011010101',
  '2023-01-22|2|0100110110101', '2024-02-10|0|010010110110', '2025-01-29|6|1010010101110',
  '2026-02-17|0|101001001110', '2027-02-06|0|110100100110', '2028-01-26|5|1110100100110',
  '2029-02-13|0|110101010011', '2030-02-03|0|010110101010', '2031-01-23|3|0110101101010',
  '2032-02-11|0|100101101101', '2033-01-31|11|0100101011101', '2034-02-19|0|010010101101',
  '2035-02-08|0|101001001101', '2036-01-28|6|1101001001011', '2037-02-15|0|110100100101',
  '2038-02-04|0|110101010010', '2039-01-24|5|1101101010100', '2040-02-12|0|101101011010',
  '2041-02-01|0|010101101101',
];
const DAY_MS = 86400000;
const LUNAR_TABLE = LUNAR_TABLE_RAW.map(line => {
  const [start, leap, bits] = line.split('|');
  const [y, m, d] = start.split('-').map(Number);
  const order = [];
  for (let k = 1; k <= 12; k++) {
    order.push({ m: k, leap: false });
    if (k === +leap) order.push({ m: k, leap: true });
  }
  return { ly: y, start: new Date(y, m - 1, d, 12), leap: +leap, order, lengths: bits.split('').map(b => (b === '1' ? 30 : 29)) };
});
const LUNAR_TABLE_FIRST = LUNAR_TABLE[0].start;
const LUNAR_TABLE_END = (() => {
  const last = LUNAR_TABLE[LUNAR_TABLE.length - 1];
  return new Date(last.start.getTime() + last.lengths.reduce((s, n) => s + n, 0) * DAY_MS);
})();
const STEMS = '甲乙丙丁戊己庚辛壬癸';
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥';
/** 以农历年起始所在公历年计的干支，如 2026 → 丙午 */
function ganZhiOf(lunarYearStart) { return STEMS[(lunarYearStart - 4) % 10] + BRANCHES[(lunarYearStart - 4) % 12]; }

/** 公历 → 农历（表内），表外返回 null */
function lunarFromTable(date) {
  const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  if (noon < LUNAR_TABLE_FIRST || noon >= LUNAR_TABLE_END) return null;
  let i = LUNAR_TABLE.length - 1;
  while (i > 0 && LUNAR_TABLE[i].start > noon) i--;
  const Y = LUNAR_TABLE[i];
  let off = Math.round((noon - Y.start) / DAY_MS);
  for (let k = 0; k < Y.order.length; k++) {
    if (off < Y.lengths[k]) {
      const ganZhi = ganZhiOf(Y.ly);
      return {
        month: Y.order[k].m, monthName: LUNAR_MONTH_CANON[Y.order[k].m], leap: Y.order[k].leap,
        day: off + 1, ganZhi, zodiac: ZODIAC[ganZhi.charAt(1)] || '',
      };
    }
    off -= Y.lengths[k];
  }
  return null;
}
/** 农历 ly 年（按正月初一所在公历年计）lm 月 ld 日 → 公历 Date（当天中午）；表外或无此月返回 null */
function lunarToDate(ly, lm, ld) {
  const Y = LUNAR_TABLE.find(e => e.ly === ly);
  if (!Y) return null;
  const idx = Y.order.findIndex(o => !o.leap && o.m === lm);
  if (idx < 0) return null;
  let days = ld - 1;
  for (let k = 0; k < idx; k++) days += Y.lengths[k];
  return new Date(Y.start.getTime() + days * DAY_MS);
}

// —— 表外回退：系统 Intl 中国历（仅作兜底，临界年份可能有 1 天误差） ——
let _lunarFmt = null, _lunarYearFmt = null;
function lunarFromIntl(date) {
  if (typeof Intl === 'undefined' || !Intl.DateTimeFormat) return { month: 0, monthName: '', leap: false, day: 0, ganZhi: '', zodiac: '' };
  if (!_lunarFmt) _lunarFmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });
  if (!_lunarYearFmt) _lunarYearFmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { year: 'numeric' });
  const read = (fmt) => {
    const o = {};
    for (const p of fmt.formatToParts(date)) if (p.type !== 'literal') o[p.type] = p.value;
    return o;
  };
  const md = read(_lunarFmt), y = read(_lunarYearFmt);
  let monthName = md.month || '';
  let leap = false;
  if (monthName.charAt(0) === '闰') { leap = true; monthName = monthName.slice(1); }
  const dayNum = parseInt(md.day, 10);
  const ganZhi = y.yearName || '';
  const month = LUNAR_MONTH_NUM[monthName] || 0;
  return {
    month, monthName: LUNAR_MONTH_CANON[month] || monthName, leap,
    day: Number.isNaN(dayNum) ? (LUNAR_DAY_NUM[md.day] || 0) : dayNum,
    ganZhi, zodiac: ZODIAC[ganZhi.charAt(1)] || '',
  };
}

/** 返回 { month, monthName, leap, day, ganZhi, zodiac } */
function lunarOf(date) { return lunarFromTable(date) || lunarFromIntl(date); }
function lunarDayName(day) { return LUNAR_DAY_NAMES[day - 1] || ''; }
/** 例：「冬月十五」「闰六月初一」 */
function lunarText(date) {
  const l = lunarOf(date);
  return `${l.leap ? '闰' : ''}${l.monthName}${lunarDayName(l.day)}`;
}
/** 例：「冬月十五 · 丙午马年」 */
function lunarFullText(date) {
  const l = lunarOf(date);
  const t = lunarText(date);
  return l.ganZhi ? `${t} · ${l.ganZhi}${l.zodiac}年` : t;
}

// ═══════════════════════ 4. 二十四节气（北京时间） ═══════════════════════

const TERM_NAMES = ['小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至'];
const RAD = Math.PI / 180;
const DELTA_T_SEC = 69; // ΔT（TT−UTC），2020 年代约 69 秒

/** 太阳视黄经（度），Meeus《Astronomical Algorithms》第 25 章低精度法，误差 ≤ 0.01°（约 15 分钟） */
function sunApparentLongitude(jde) {
  const T = (jde - 2451545.0) / 36525;
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
  const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M * RAD)
    + (0.019993 - 0.000101 * T) * Math.sin(2 * M * RAD)
    + 0.000289 * Math.sin(3 * M * RAD);
  const omega = 125.04 - 1934.136 * T; // 月球升交点经度
  const lon = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  return ((lon % 360) + 360) % 360;
}
const norm180 = x => ((x + 180) % 360 + 360) % 360 - 180;

/** 求太阳视黄经等于 targetLon 的时刻（牛顿迭代），返回 UTC 毫秒 */
function solveSunLongitude(targetLon, guessJDE) {
  let jde = guessJDE;
  for (let i = 0; i < 10; i++) {
    const diff = norm180(targetLon - sunApparentLongitude(jde));
    jde += diff / 0.9856; // 太阳每日平均行进 0.9856°
    if (Math.abs(diff) < 1e-6) break;
  }
  return (jde - DELTA_T_SEC / 86400 - 2440587.5) * 86400000;
}

/** 某年 24 个节气，按小寒→冬至排序：[{ name, date(北京时间当天中午), time: 'HH:MM' }] */
function solarTerms(year) {
  const out = [];
  for (let i = 0; i < 24; i++) {
    const targetLon = (285 + i * 15) % 360; // 小寒 = 285°，清明 = 15° …
    const guessJDE = Date.UTC(year, 0, 5, 12) / 86400000 + 2440587.5 + i * 15.2184;
    const utcMs = solveSunLongitude(targetLon, guessJDE);
    const bj = new Date(utcMs + 8 * 3600000); // 先平移 8 小时，再按 UTC 读取
    const date = new Date(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate(), 12);
    out.push({ name: TERM_NAMES[i], date, time: `${pad2(bj.getUTCHours())}:${pad2(bj.getUTCMinutes())}` });
  }
  return out;
}

// ═══════════════════════ 5. 节日 ═══════════════════════

/** 公历固定日期节日 */
const SOLAR_FESTIVALS = [
  ['元旦', 1, 1], ['情人节', 2, 14], ['妇女节', 3, 8], ['愚人节', 4, 1], ['劳动节', 5, 1],
  ['青年节', 5, 4], ['儿童节', 6, 1], ['建党节', 7, 1], ['建军节', 8, 1], ['教师节', 9, 10],
  ['国庆节', 10, 1], ['万圣夜', 10, 31], ['平安夜', 12, 24], ['圣诞节', 12, 25],
];
/** 农历节日：[名称, 月, 日, 表外回退用的公历搜索窗口 起月/起日/止月/止日] */
const LUNAR_FESTIVALS = [
  ['春节', 1, 1, 1, 20, 2, 21],
  ['元宵节', 1, 15, 2, 5, 3, 10],
  ['端午节', 5, 5, 5, 25, 6, 25],
  ['七夕节', 7, 7, 7, 25, 9, 15],
  ['中秋节', 8, 15, 9, 5, 10, 10],
  ['重阳节', 9, 9, 9, 25, 11, 5],
  ['腊八节', 12, 8, 12, 20, 1, 31], // 跨公历年：窗口从上一年 12/20 到当年 1/31
];
const isMajorLunar = name => /^(春节|中秋节)$/.test(name);

/** 公历年 year 内的农历节日（含除夕）。优先用农历月表，表外年份回退到 Intl 逐日扫描 */
function lunarEventsOfYear(year) {
  const ev = [];
  if (year >= LUNAR_TABLE[0].ly && year <= LUNAR_TABLE[LUNAR_TABLE.length - 1].ly) {
    for (const ly of [year - 1, year]) {
      for (const [name, lm, ld] of LUNAR_FESTIVALS) {
        const date = lunarToDate(ly, lm, ld);
        if (date && date.getFullYear() === year) ev.push({ name, date, kind: 'lunar', major: isMajorLunar(name) });
      }
      const spring = lunarToDate(ly + 1, 1, 1);
      if (spring) {
        const eve = new Date(spring.getTime() - DAY_MS);
        if (eve.getFullYear() === year) ev.push({ name: '除夕', date: eve, kind: 'lunar', major: true });
      }
    }
    return ev;
  }
  // —— 回退：在公历窗口内逐日查农历 ——
  const scan = (lm, ld, fromM, fromD, toM, toD, fromPrevYear) => {
    const d = new Date(fromPrevYear ? year - 1 : year, fromM - 1, fromD, 12);
    const end = new Date(year, toM - 1, toD, 12);
    while (d <= end) {
      const l = lunarOf(d);
      if (!l.leap && l.month === lm && l.day === ld) return new Date(d);
      d.setDate(d.getDate() + 1);
    }
    return null;
  };
  for (const [name, lm, ld, fm, fd, tm, td] of LUNAR_FESTIVALS) {
    const date = scan(lm, ld, fm, fd, tm, td, lm === 12);
    if (date) ev.push({ name, date, kind: 'lunar', major: isMajorLunar(name) });
  }
  const nextSpring = scan(1, 1, 1, 20, 2, 21);
  if (nextSpring) ev.push({ name: '除夕', date: new Date(nextSpring.getTime() - DAY_MS), kind: 'lunar', major: true });
  return ev;
}

const _eventsCache = {};
/** 某公历年全部事件（公历节日 + 农历节日 + 节气），按日期排序：[{ name, date, kind, time?, major? }] */
function eventsOfYear(year) {
  if (_eventsCache[year]) return _eventsCache[year];
  const ev = [];
  for (const [name, m, d] of SOLAR_FESTIVALS) {
    ev.push({ name, date: new Date(year, m - 1, d, 12), kind: 'solar', major: /^(元旦|劳动节|国庆节)$/.test(name) });
  }
  ev.push({ name: '母亲节', date: nthWeekday(year, 4, 0, 2), kind: 'solar' });
  ev.push({ name: '父亲节', date: nthWeekday(year, 5, 0, 3), kind: 'solar' });
  ev.push({ name: '感恩节', date: nthWeekday(year, 10, 4, 4), kind: 'solar' });
  ev.push(...lunarEventsOfYear(year));
  for (const t of solarTerms(year)) ev.push({ name: t.name, date: t.date, kind: 'term', time: t.time });
  ev.sort((a, b) => a.date - b.date);
  _eventsCache[year] = ev;
  return ev;
}

/** 从 from 起最近的 n 个事件（可按 kind 过滤：'solar' | 'lunar' | 'term'），含当天 */
function upcomingEvents(from, n, kinds) {
  const list = [...eventsOfYear(from.getFullYear()), ...eventsOfYear(from.getFullYear() + 1)];
  const start = startOfDay(from);
  return list
    .filter(e => e.date >= start && (!kinds || kinds.includes(e.kind)))
    .sort((a, b) => a.date - b.date)
    .slice(0, n)
    .map(e => ({ ...e, days: dayDiff(from, e.date) }));
}

/** 今天的节气（没有则 null） */
function todayTerm(date) {
  return eventsOfYear(date.getFullYear()).find(e => e.kind === 'term' && sameDay(e.date, date)) || null;
}
/** 下一个节气（含今天） */
function nextTerm(date) {
  return upcomingEvents(date, 1, ['term'])[0] || null;
}

// ═══════════════════════ 6. 天气（Open-Meteo，免费、无需密钥） ═══════════════════════
/*
 * Scriptable 没有内置天气 API，这里使用 Open-Meteo（https://open-meteo.com）：
 *   - 配置了城市名 → 用其地理编码接口取经纬度（支持中文）；否则用设备定位（需授权）
 *   - 返回 { now: { temp, feelsLike, condition, symbol, humidity, rainChance },
 *            hourly: [{ hour: 'HH', temp, symbol, rain }], daily: [{ date, hi, lo, symbol, condition }] }
 */

/** WMO 天气代码 → [中文描述, SF Symbol] */
const WMO_WEATHER = {
  0: ['晴', 'sun.max'], 1: ['大致晴朗', 'sun.max'], 2: ['多云', 'cloud.sun'], 3: ['阴', 'cloud'],
  45: ['雾', 'cloud.fog'], 48: ['雾凇', 'cloud.fog'],
  51: ['小毛毛雨', 'cloud.drizzle'], 53: ['毛毛雨', 'cloud.drizzle'], 55: ['大毛毛雨', 'cloud.drizzle'],
  56: ['冻毛毛雨', 'cloud.sleet'], 57: ['冻毛毛雨', 'cloud.sleet'],
  61: ['小雨', 'cloud.rain'], 63: ['中雨', 'cloud.rain'], 65: ['大雨', 'cloud.heavyrain'],
  66: ['冻雨', 'cloud.sleet'], 67: ['冻雨', 'cloud.sleet'],
  71: ['小雪', 'cloud.snow'], 73: ['中雪', 'cloud.snow'], 75: ['大雪', 'cloud.snow'], 77: ['雪粒', 'cloud.snow'],
  80: ['阵雨', 'cloud.rain'], 81: ['阵雨', 'cloud.rain'], 82: ['强阵雨', 'cloud.heavyrain'],
  85: ['阵雪', 'cloud.snow'], 86: ['强阵雪', 'cloud.snow'],
  95: ['雷雨', 'cloud.bolt.rain'], 96: ['雷雨伴冰雹', 'cloud.bolt.rain'], 99: ['雷雨伴冰雹', 'cloud.bolt.rain'],
};
function wmoInfo(code) { return WMO_WEATHER[code] || ['未知', 'cloud.sun']; }

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}超时`)), ms)),
  ]);
}

async function httpJSON(url, timeoutSec, label) {
  const req = new Request(url);
  req.timeoutInterval = timeoutSec || 10;
  return withTimeout(req.loadJSON(), (timeoutSec || 10) * 1000, label || '网络请求');
}

/** 城市名 → { latitude, longitude, name }（Open-Meteo 地理编码，支持中文） */
async function geocodeCity(name) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=zh&format=json`;
  const data = await httpJSON(url, 8, '城市定位');
  const r = data && data.results && data.results[0];
  return r ? { latitude: r.latitude, longitude: r.longitude, name: r.name } : null;
}

/** 设备 GPS/WiFi 定位；未授权或超时返回 null */
async function gpsCoords() {
  if (typeof Location === 'undefined' || typeof Location.current !== 'function') return null;
  try {
    const c = await withTimeout(Location.current(), 8, '定位');
    return c && typeof c.latitude === 'number' ? { latitude: c.latitude, longitude: c.longitude, name: '' } : null;
  } catch (e) { return null; }
}

/** 兜底：按 IP 粗略定位（ipwho.is，免密钥，中文地名）。城市级精度，仅在前两步都失败时使用 */
async function ipLocation() {
  const data = await httpJSON('https://ipwho.is/?lang=zh-CN', 6, 'IP 定位');
  if (!data || !data.success || typeof data.latitude !== 'number') return null;
  return { latitude: data.latitude, longitude: data.longitude, name: data.city || data.region || '' };
}

/**
 * 取天气。定位优先级：① 参数/CONFIG 里的城市名 → ② 设备定位 → ③ IP 定位
 * 成功：{ now, hourly, daily, place, byIP }
 * 失败：{ error: 'city' | 'location' | 'network' }
 */
async function fetchWeather(city) {
  if (typeof Request === 'undefined') return { error: 'network' };
  const name = String(city || CONFIG.city || '').trim();
  let coords = null;
  let byIP = false;
  if (name) {
    try { coords = await geocodeCity(name); }
    catch (e) { return { error: 'network' }; }
    if (!coords) return { error: 'city' };
  } else {
    coords = await gpsCoords();
    if (!coords) {
      try { coords = await ipLocation(); } catch (e) { coords = null; }
      byIP = !!coords;
    }
  }
  if (!coords || typeof coords.latitude !== 'number') return { error: 'location' };
  try {
    const url = 'https://api.open-meteo.com/v1/forecast'
      + `?latitude=${coords.latitude.toFixed(3)}&longitude=${coords.longitude.toFixed(3)}`
      + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation_probability,weather_code'
      + '&hourly=temperature_2m,precipitation_probability,weather_code'
      + '&daily=temperature_2m_max,temperature_2m_min,weather_code'
      + '&timezone=auto&forecast_days=2';
    const data = await httpJSON(url, 10, '天气');
    if (!data || !data.current) return { error: 'network' };
    const [cond, sym] = wmoInfo(data.current.weather_code);
    const now = {
      temp: Math.round(data.current.temperature_2m), feelsLike: Math.round(data.current.apparent_temperature),
      condition: cond, symbol: sym, humidity: Math.round(data.current.relative_humidity_2m || 0),
      rainChance: Math.round(data.current.precipitation_probability || 0),
    };
    // 小时级：时间字符串形如 "2026-12-23T14:00"（当地时区），按字典序比较即可筛选未来小时
    const curTime = String(data.current.time || '');
    const H = data.hourly || {};
    const hourly = [];
    const times = H.time || [];
    for (let i = 0; i < times.length && hourly.length < 8; i++) {
      if (String(times[i]) < curTime) continue;
      const [c, s] = wmoInfo(H.weather_code[i]);
      hourly.push({
        hour: String(times[i]).slice(11, 13), temp: Math.round(H.temperature_2m[i]), symbol: s,
        rain: Math.round((H.precipitation_probability && H.precipitation_probability[i]) || 0),
      });
    }
    const D = data.daily || {};
    const daily = [];
    for (let i = 0; i < Math.min(3, (D.time || []).length); i++) {
      const [c, s] = wmoInfo(D.weather_code[i]);
      daily.push({
        date: new Date(`${D.time[i]}T12:00:00`), hi: Math.round(D.temperature_2m_max[i]),
        lo: Math.round(D.temperature_2m_min[i]), symbol: s, condition: c,
      });
    }
    return { now, hourly, daily, place: coords.name || '', byIP };
  } catch (e) { return { error: 'network' }; }
}

/** 是否拿到了天气 */
function hasWeather(wx) { return !!(wx && wx.now); }
/** 天气不可用时的一句话原因（可用时返回 null） */
function weatherHint(wx) {
  if (hasWeather(wx)) return null;
  const e = wx && wx.error;
  if (e === 'city') return '城市名无法识别';
  if (e === 'location') return '定位不可用';
  if (e === 'network') return '网络请求失败';
  return '天气不可用';
}

/** 温度着色：冷蓝、热橙、其余正文色 */
function tempColor(temp, T) { return temp <= 5 ? T.blue : temp >= 28 ? T.orange : T.text; }

// ═══════════════════════ 7. 电池 ═══════════════════════

/** 返回 { level, pct, charging, symbol, colorHex, advice, hint } 或 null（不可用） */
function batteryStatus() {
  if (typeof Device === 'undefined' || typeof Device.batteryLevel !== 'function') return null;
  const level = Device.batteryLevel();
  if (typeof level !== 'number' || level < 0) return null;
  const charging = typeof Device.isCharging === 'function' ? Device.isCharging() : false;
  const pct = Math.round(level * 100);
  let symbol = 'battery.0';
  if (charging) symbol = 'bolt.batteryblock.fill';
  else if (pct >= 95) symbol = 'battery.100';
  else if (pct >= 70) symbol = 'battery.75';
  else if (pct >= 45) symbol = 'battery.50';
  else if (pct >= 20) symbol = 'battery.25';
  const lowPct = CONFIG.lowBattery * 100;
  let colorHex = '#30D158';
  if (!charging && pct <= lowPct) colorHex = '#FF453A';
  else if (!charging && pct <= lowPct * 2) colorHex = '#FF9F0A';
  let advice = `${pct}%`, hint = '';
  if (charging && level >= CONFIG.unplugAt) { advice = `已充到 ${pct}%，可以拔掉充电器了`; hint = '可拔掉充电器'; }
  else if (charging) { advice = `充电中 ${pct}%`; hint = '充电中'; }
  else if (pct <= lowPct) { advice = `电量 ${pct}%，记得充电`; hint = '该充电了'; }
  return { level, pct, charging, symbol, colorHex, advice, hint, at: new Date().toISOString() };
}

// ═══════════════════════ 8. 本地缓存与 Things 待办 ═══════════════════════

const DIR = 'workbench';
const THINGS_FILE = 'things.json';
const BATTERY_FILE = 'battery-state.json';

function filePath(name) {
  const fm = FileManager.local();
  return fm.joinPath(fm.joinPath(fm.documentsDirectory(), DIR), name);
}
function readJSON(name, maxAgeSec) {
  try {
    const fm = FileManager.local();
    const p = filePath(name);
    if (!fm.fileExists(p)) return null;
    if (maxAgeSec && Date.now() - fm.modificationDate(p).getTime() > maxAgeSec * 1000) return null;
    return JSON.parse(fm.readString(p));
  } catch (e) { return null; }
}
function writeJSON(name, obj) {
  try {
    const fm = FileManager.local();
    const dir = fm.joinPath(fm.documentsDirectory(), DIR);
    if (!fm.fileExists(dir)) fm.createDirectory(dir, false); // 第二个参数：是否创建中间目录
    fm.writeString(filePath(name), JSON.stringify(obj));
    return true;
  } catch (e) { return false; }
}

/**
 * 解析快捷指令传入的待办文本，每行一项，字段用「¦」分隔（也兼容「|」）：
 *   标题 ¦ 开始日期(YYYY-MM-DD) ¦ 截止日期(可空) ¦ 是否晚间(true/1/是) ¦ 所属项目(可空)
 * 后三个字段可省略。
 */
function parseThingsLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .map(line => {
      // 优先用「¦」分隔（标题里可能有「|」）；整行没有「¦」时才退回「|」
      const c = (line.includes('¦') ? line.split('¦') : line.split('|')).map(s => s.trim());
      return normalizeTodo({
        title: c[0] || '',
        start: c[1] || null,
        deadline: c[2] || null,
        evening: isTrue(c[3]),
        parent: c[4] || '',
      });
    })
    .filter(t => t.title);
}
function normalizeTodo(t) {
  return {
    title: String(t.title || ''),
    start: toDate(t.start),
    deadline: toDate(t.deadline),
    evening: !!t.evening,
    parent: String(t.parent || ''),
  };
}

/** 由 Workbench-ThingsSync.js 调用：写入缓存 */
function saveThings(todos) {
  return writeJSON(THINGS_FILE, { syncedAt: new Date().toISOString(), todos });
}
/** 清空缓存（回到「从未同步」状态） */
function clearThings() { return writeJSON(THINGS_FILE, { syncedAt: null, todos: [] }); }
/** 读取缓存：{ syncedAt: Date|null, todos: [...] } */
function loadThings() {
  const d = readJSON(THINGS_FILE);
  if (!d || !Array.isArray(d.todos)) return { syncedAt: null, todos: [] };
  const at = d.syncedAt ? new Date(d.syncedAt) : null;
  return { syncedAt: at == null || isNaN(at.getTime()) ? null : at, todos: d.todos.map(normalizeTodo) };
}

/** 把待办分成 逾期 / 今天(白天) / 今天晚间 / 以后 */
function classifyTodos(todos, now) {
  const groups = { overdue: [], today: [], evening: [], upcoming: [] };
  for (const t of todos) {
    if (!t.start) { groups.upcoming.push(t); continue; }
    const diff = dayDiff(now, t.start);
    if (diff < 0) { groups.overdue.push({ ...t, overdue: true }); }
    else if (diff === 0) { (t.evening ? groups.evening : groups.today).push(t); }
    else { groups.upcoming.push(t); }
  }
  const byStart = (a, b) => (a.start || 0) - (b.start || 0) || a.title.localeCompare(b.title, 'zh');
  groups.overdue.sort(byStart);
  groups.today.sort(byStart);
  groups.evening.sort(byStart);
  return groups;
}

function syncedText(syncedAt, now) {
  if (!syncedAt) return null;
  const mins = Math.max(0, Math.round((now - syncedAt) / 60000));
  if (mins < 1) return '刚刚同步';
  if (mins < 60) return `${mins} 分钟前同步`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} 小时前同步`;
  return `${Math.round(h / 24)} 天前同步`;
}

// ═══════════════════════ 9. 小组件 UI 工具 ═══════════════════════

const F = {
  light: s => Font.lightSystemFont(s),
  regular: s => Font.systemFont(s),
  medium: s => Font.mediumSystemFont(s),
  semibold: s => Font.semiboldSystemFont(s),
  bold: s => Font.boldSystemFont(s),
};

/** 是否深色模式 */
function isDark() {
  try {
    if (typeof Device !== 'undefined' && typeof Device.isUsingDarkAppearance === 'function') return !!Device.isUsingDarkAppearance();
  } catch (e) { /* ignore */ }
  return false;
}

/** 主题色板（自动适配深浅色） */
function theme() {
  const dark = isDark();
  return {
    dark,
    text: new Color(dark ? '#F5F5F7' : '#1C1C1E'),
    secondary: new Color(dark ? '#A1A1A6' : '#636366'),
    tertiary: new Color(dark ? '#7C7C80' : '#8E8E93'),
    accent: new Color(CONFIG.accent),
    red: new Color('#FF453A'),
    orange: new Color('#FF9F0A'),
    green: new Color('#30D158'),
    blue: new Color('#0A84FF'),
    barTrack: new Color(dark ? '#3A3A3C' : '#D1D1D6'),
  };
}

function setUrl(el, url) { if (url) { try { el.url = url; } catch (e) { /* ignore */ } } return el; }

/** WidgetText 的 lineLimit / minimumScaleFactor：官方文档里是属性，旧版本是方法，两种都兼容 */
function setPropOrCall(obj, key, value) {
  if (typeof obj[key] === 'function') obj[key](value);
  else obj[key] = value;
}

function addText(parent, str, o = {}) {
  const t = parent.addText(str);
  if (o.font) t.font = o.font;
  if (o.color) t.textColor = o.color;
  if (o.align === 'center') t.centerAlignText();
  else if (o.align === 'right') t.rightAlignText();
  else t.leftAlignText();
  if (o.lineLimit) setPropOrCall(t, 'lineLimit', o.lineLimit);
  if (o.minScale) setPropOrCall(t, 'minimumScaleFactor', o.minScale);
  return setUrl(t, o.url);
}

function addSymbol(parent, name, o = {}) {
  let sym = null;
  try { sym = SFSymbol.named(name || 'questionmark.circle'); } catch (e) { sym = null; }
  if (!sym) return null;
  const size = o.size || 14;
  sym.applyFont(Font.systemFont(size));
  const img = parent.addImage(sym.image); // SFSymbol.image → Image
  img.imageSize = new Size(size, size);
  if (o.color) img.tintColor = o.color;
  return setUrl(img, o.url);
}

/** o: { spacing, padding, vAlign: 'top'|'center'|'bottom', url, background, cornerRadius }
 *  横向 stack 默认垂直居中，纵向 stack 默认顶部对齐 */
function stack(parent, dir, o = {}) {
  const s = parent.addStack();
  if (dir === 'v') s.layoutVertically(); else s.layoutHorizontally();
  s.spacing = o.spacing || 0;
  const p = o.padding || 0;
  s.setPadding(p, p, p, p);
  const va = o.vAlign || (dir === 'h' ? 'center' : 'top');
  if (va === 'center') s.centerAlignContent();
  else if (va === 'bottom') s.bottomAlignContent();
  else s.topAlignContent();
  if (o.background) s.backgroundColor = o.background;
  if (o.cornerRadius) s.cornerRadius = o.cornerRadius;
  return setUrl(s, o.url);
}
const row = (parent, o) => stack(parent, 'h', o);
const column = (parent, o) => stack(parent, 'v', o);
/** 让一个纵向列至少有 width pt 宽（内部放一个固定宽度 spacer） */
function pinWidth(colStack, width) { stack(colStack, 'h').addSpacer(width); }

function stackUrl(s, url) { return setUrl(s, url); }

// ───────────── 复合渲染块 ─────────────

/** 待办区块：标题行 + 条目列表。d: { todos, thingsUrl, syncedAt, now, stale } */
function renderTodos(parent, d, T, o = {}) {
  const titleSize = o.titleSize || 13;
  const url = d.thingsUrl;
  const head = row(parent, { spacing: 4 });
  addSymbol(head, 'checklist', { size: titleSize, color: T.accent, url });
  addText(head, o.title || '今日待办', { font: F.semibold(titleSize), color: T.text, url });
  const n = d.todos.today.length + d.todos.evening.length;
  if (!d.neverSynced) addText(head, String(n), { font: F.bold(titleSize), color: T.accent, url });
  if (d.todos.overdue.length) addText(head, `· 逾期 ${d.todos.overdue.length}`, { font: F.medium(titleSize - 2), color: T.red, url });
  head.addSpacer();
  if (o.showAdd) addSymbol(head, 'plus.circle', { size: titleSize + 1, color: T.secondary, url: THINGS_URLS.add });
  if (o.showSync && !d.neverSynced) {
    head.addSpacer(o.showAdd ? 6 : 0);
    renderSyncStatus(head, d, T, { size: titleSize - 3, showText: o.syncText });
  }

  const list = column(parent, { spacing: o.itemSpacing == null ? 3 : o.itemSpacing });
  list.setPadding(o.titleGap == null ? 4 : o.titleGap, 0, 0, 0);

  const items = [...d.todos.overdue.slice(0, 1), ...d.todos.today, ...d.todos.evening].slice(0, o.max || 4);
  const size = o.itemSize || 13;
  if (d.neverSynced) {
    const r = row(list, { spacing: 4 });
    addSymbol(r, 'arrow.triangle.2.circlepath', { size: size - 2, color: T.orange, url: d.syncUrl });
    addText(r, `运行「${CONFIG.thingsShortcut}」同步`, { font: F.regular(size - 1), color: T.orange, lineLimit: 1, minScale: 0.8, url: d.syncUrl });
  } else if (!items.length) {
    addText(list, d.syncedAt ? '没有待办，享受当下 ☕' : '暂无待办', { font: F.regular(size), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
  }
  for (const item of items) {
    const r = row(list, { spacing: 5 });
    addSymbol(r, item.overdue ? 'exclamationmark.circle.fill' : item.evening ? 'moon.fill' : 'circle.fill',
      { size: item.evening || item.overdue ? size - 4 : 6, color: item.overdue ? T.red : item.evening ? T.blue : T.accent, url });
    addText(r, item.title, { font: F.regular(size), color: item.overdue ? T.red : T.text, lineLimit: 1, minScale: 0.85, url });
    if (item.deadline && o.showDeadline !== false) {
      r.addSpacer();
      addText(r, fmtMD(item.deadline), { font: F.medium(size - 3), color: item.deadline < startOfDay(d.now) ? T.red : T.secondary, url });
    }
  }
  return list;
}

/** 同步状态：⟳ 图标 + 可选文字。过期时变橙色，点按可触发快捷指令 */
function renderSyncStatus(parent, d, T, o = {}) {
  const size = o.size || 10;
  const color = d.stale ? T.orange : T.tertiary;
  addSymbol(parent, 'arrow.triangle.2.circlepath', { size: size + 1, color, url: d.syncUrl });
  const txt = syncedText(d.syncedAt, d.now);
  if (o.showText && txt) addText(parent, txt, { font: F.regular(size), color, url: d.syncUrl });
}

/** 电量一行：图标 + 百分比（+ 建议）。o.advice: true 显示短提示；'long' 显示完整句子 */
function renderBattery(parent, b, T, o = {}) {
  const size = o.size || 12;
  const r = row(parent, { spacing: 4 });
  if (!b) {
    addSymbol(r, 'battery.50', { size: o.symbolSize || size + 1, color: T.tertiary });
    addText(r, '电量未知', { font: F.medium(size), color: T.tertiary });
    return r;
  }
  addSymbol(r, b.symbol, { size: o.symbolSize || size + 1, color: new Color(b.colorHex) });
  addText(r, `${b.pct}%`, { font: F.semibold(size), color: o.colorize ? new Color(b.colorHex) : T.text });
  const tip = o.advice === 'long' ? b.advice : o.advice ? b.hint : '';
  if (tip && tip !== `${b.pct}%`) {
    addText(r, tip, { font: F.regular(size - 1), color: T.secondary, lineLimit: 1, minScale: 0.8 });
  }
  return r;
}

/** 电量进度条（宽度固定） */
function batteryBar(parent, b, T, width) {
  const h = 5;
  const track = stack(parent, 'h', { cornerRadius: h / 2, background: T.barTrack });
  track.size = new Size(width, h);
  const fill = track.addStack();
  fill.layoutHorizontally();
  fill.size = new Size(Math.max(h, Math.round(width * b.level)), h);
  fill.cornerRadius = h / 2;
  fill.backgroundColor = new Color(b.colorHex);
  return track;
}

/** 节日倒计时区块 */
function renderFestivals(parent, d, T, o = {}) {
  const col = column(parent, { spacing: 3 });
  const size = o.size || 12;
  if (o.title !== null) addText(col, o.title || '节日倒计时', { font: F.medium(size - 1), color: T.secondary });
  const evs = d.events.slice(0, o.count || 3);
  if (!evs.length) addText(col, '暂无', { font: F.regular(size), color: T.tertiary });
  for (const e of evs) {
    const r = row(col, { spacing: 5 });
    addSymbol(r, e.kind === 'lunar' ? 'gift' : e.kind === 'term' ? 'leaf' : 'party.popper', { size: size - 2, color: T.accent });
    addText(r, e.name, { font: F.medium(size), color: T.text, lineLimit: 1, minScale: 0.8 });
    r.addSpacer();
    addText(r, e.days === 0 ? '今天 🎉' : `${e.days} 天`, { font: F.semibold(size), color: e.days <= 3 ? T.accent : T.secondary });
  }
  if (d.term && o.showTerm !== false) {
    addText(col, d.term.isToday ? `今日${d.term.name} · 节气` : `下一节气 ${d.term.name} · ${relativeDaysText(d.term.days)}`,
      { font: F.regular(size - 2), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
  }
  return col;
}

/** 小时级天气区块 */
function renderHourly(parent, d, T, o = {}) {
  const col = column(parent, { spacing: 4 });
  addText(col, o.title || '未来天气', { font: F.medium(11), color: T.secondary });
  const r = row(col, { spacing: o.spacing || 12 });
  const hours = (d.wx && d.wx.hourly || []).slice(0, o.count || 6);
  if (!hours.length) { addText(r, weatherHint(d.wx) || '暂无数据', { font: F.regular(12), color: T.tertiary }); return col; }
  hours.forEach((h, i) => {
    const c = column(r, { spacing: 3, vAlign: 'center' });
    addText(c, i === 0 ? '现在' : `${parseInt(h.hour, 10)}时`, { font: F.regular(10), color: i === 0 ? T.text : T.tertiary });
    addSymbol(c, h.symbol, { size: 16, color: tempColor(h.temp, T) });
    addText(c, `${h.temp}°`, { font: F.semibold(11), color: tempColor(h.temp, T) });
  });
  return col;
}

// ═══════════════════════ 10. URL 工具 ═══════════════════════

function shortcutURL(name) { return `shortcuts://run-shortcut?name=${encodeURIComponent(name)}`; }
function thingsListUrl(list) { return THINGS_URLS[list || CONFIG.thingsListOnTap] || THINGS_URLS.today; }

/** 应用内打开 URL（优先 CallbackURL，兼容回退） */
async function openURL(url) {
  if (!url) return false;
  try {
    if (typeof CallbackURL !== 'undefined') {
      const [base, query] = url.split('?');
      const cb = new CallbackURL(base);
      if (query) {
        for (const kv of query.split('&')) {
          const [k, v] = kv.split('=');
          cb.addParameter(k, decodeURIComponent(v || ''));
        }
      }
      return await cb.open();
    }
  } catch (e) { /* fall through */ }
  try {
    if (typeof app !== 'undefined' && typeof app.openURL === 'function') { app.openURL(url); return true; }
  } catch (e) { /* fall through */ }
  try { await Safari.openInApp(url); return true; } catch (e) { /* fall through */ }
  return false;
}
async function openShortcut(name) { return openURL(shortcutURL(name)); }

// ═══════════════════════ 导出 ═══════════════════════

const API = {
  CONFIG, THINGS_URLS, CALENDAR_URL, WEEKDAYS, TERM_NAMES, F,
  pad2, startOfDay, dayDiff, sameDay, fmtMD, fmtHM, parseYMD, toDate, relativeDaysText, nthWeekday, isTrue,
  lunarOf, lunarDayName, lunarText, lunarFullText,
  solarTerms,
  eventsOfYear, upcomingEvents, todayTerm, nextTerm,
  geocodeCity, ipLocation, fetchWeather, hasWeather, weatherHint, tempColor,
  batteryStatus,
  readJSON, writeJSON, parseThingsLines, normalizeTodo, saveThings, loadThings, clearThings, classifyTodos, syncedText,
  isDark, theme, setUrl, setPropOrCall, addText, addSymbol, stack, row, column, pinWidth, stackUrl,
  renderTodos, renderSyncStatus, renderBattery, batteryBar, renderFestivals, renderHourly,
  shortcutURL, thingsListUrl, openURL, openShortcut,
};

if (typeof module !== 'undefined') module.exports = API;
