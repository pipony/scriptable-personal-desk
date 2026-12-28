'use strict';
/*
 * WorkbenchKit.js —— 「个人工作台」共享模块
 * ------------------------------------------------------------------
 * 本文件不直接运行，由 Workbench.js / Workbench-BatteryNotify.js /
 * WB-Diag.js 通过 importModule('WorkbenchKit') 引入。
 * 文件名必须保持为 WorkbenchKit.js，并与其他脚本放在同一目录。
 *
 * 内容：配置 → 日期工具 → 农历 → 节气 → 节日 → 天气 → 电池 →
 *       本地缓存 → 小组件 UI 工具
 *
 * 农历使用内嵌的香港天文台 2020–2041 年农历月表（不依赖系统 ICU，各版本结果一致）。
 * 节气采用 Meeus 太阳视黄经算法，已与香港天文台 2024–2028 年
 * 官方日期逐一比对（120/120 一致，北京时间）。
 */

// ═══════════════════════ 1. 配置（按需修改） ═══════════════════════

const CONFIG = {
  // 天气城市，已写死。要换城市改这里；留空 = 设备定位 → IP 定位。
  // （在小组件的参数里填城市名可以临时覆盖这里的设置）
  city: '台江区',

  // 内置坐标：和风的城市搜索对某些区级地名查不到（返回 400「查无此地」），
  // 遇到这些名字直接用这里预置的经纬度，不联网、不报错，地名也稳定。
  // 格式：{ 城市名: { latitude, longitude, name } }，name 用于组件上显示。
  fixedPlaces: {
    '台江区': { latitude: 26.058616, longitude: 119.310156, name: '台江区' },
  },

  // 电量阈值（0~1）
  lowBattery: 0.2,    // 低于此值视为“该充电了”
  unplugAt: 0.8,      // 充到这个值提醒“可以拔掉充电器”
  notifyFull: false,  // 充到 98% 以上再额外提醒一次“已充满”

  // GLM Coding Plan 用量接口的站点：国内版 open.bigmodel.cn；用国际版 z.ai 的话改成 'https://api.z.ai'
  glmApiBase: 'https://open.bigmodel.cn',

  // DeepSeek 余额接口的站点（一般不用改）
  deepseekApiBase: 'https://api.deepseek.com',

  // 配色（#RRGGBB）。background 留空 = 使用系统默认背景
  accent: '#FF9F0A',
  background: '',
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
function fmtHM(d) { return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }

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

// ═══════════════════════ 6. 天气（和风天气 / QWeather） ═══════════════════════
/*
 * 和风天气（https://dev.qweather.com）：
 *   - 凭证：API Host（形如 abcxyz.qweatherapi.com，控制台-设置里能看到）+ API Key（X-QW-Api-Key 请求头）
 *     两者都存在系统钥匙串里；没填时天气不可用，并提示去 Workbench 菜单里设置。
 *   - 接口（新版，全部按经纬度请求，不再有旧的 LocationID）：
 *       GET /geo/v2/city/lookup?location=地名        → 城市搜索（中文地名）
 *       GET /weather/v1/current/{lat}/{lon}           → 实时
 *       GET /weather/v1/hourly/{lat}/{lon}?hours=168  → 逐小时（取即将到来的 8 小时）
 *       GET /weather/v1/daily/{lat}/{lon}?days=3      → 逐日
 *   - 返回 { now: { temp, feelsLike, condition, symbol, humidity, rainChance },
 *            hourly: [{ hour: 'HH', temp, symbol, rain }], daily: [{ date, hi, lo, symbol, condition }] }
 *   - 网络失败时，只要缓存是同一地点、12 小时以内的，照样显示（见 WX_STALE_SEC）。
 */

/** 和风天气现象代码 → SF Symbol（按大类归并，具体描述用接口返回的中文 text） */
const QWX_SYMBOL = {
  100: 'sun.max', 150: 'moon.stars',
  101: 'cloud.sun', 102: 'cloud.sun', 103: 'cloud.sun', 151: 'cloud.moon', 152: 'cloud.moon', 153: 'cloud.moon',
  104: 'cloud',
  300: 'cloud.rain', 301: 'cloud.rain', 302: 'cloud.bolt.rain', 303: 'cloud.bolt.rain', 304: 'cloud.bolt.rain',
  305: 'cloud.drizzle', 306: 'cloud.rain', 307: 'cloud.heavyrain', 308: 'cloud.heavyrain', 309: 'cloud.drizzle', 310: 'cloud.heavyrain',
  311: 'cloud.heavyrain', 312: 'cloud.heavyrain', 313: 'cloud.sleet', 314: 'cloud.sleet', 315: 'cloud.rain', 316: 'cloud.heavyrain',
  317: 'cloud.heavyrain', 318: 'cloud.heavyrain', 350: 'cloud.rain',
  399: 'cloud.rain', 400: 'cloud.snow', 401: 'cloud.snow', 402: 'cloud.snow', 403: 'cloud.snow', 404: 'cloud.sleet',
  405: 'cloud.sleet', 406: 'cloud.sleet', 407: 'cloud.snow', 408: 'cloud.snow', 409: 'cloud.snow', 410: 'cloud.snow',
  456: 'cloud.snow', 457: 'cloud.snow',
  500: 'cloud.fog', 501: 'cloud.fog', 502: 'cloud.fog', 509: 'cloud.fog', 510: 'cloud.fog', 511: 'cloud.fog',
  512: 'cloud.fog', 513: 'cloud.fog', 514: 'cloud.fog', 515: 'cloud.fog',
  503: 'cloud.sun.haze', 504: 'cloud.sun.haze', 507: 'cloud.sun.haze', 508: 'cloud.sun.haze',
  900: 'thermometer.sun', 901: 'thermometer.snowflake', 999: 'cloud',
};
function qwxSymbol(code) {
  const c = Number(code);
  return QWX_SYMBOL[c] || (c >= 300 && c < 400 ? 'cloud.rain' : c >= 400 && c < 500 ? 'cloud.snow' : 'cloud.sun');
}

/**
 * 发起请求。超时交给 Request.timeoutInterval（单位秒，原生支持）。
 * 注意：Scriptable 没有 setTimeout，不要用定时器给请求另包一层超时 —— 那会在请求发出前就报错。
 */
async function httpJSON(url, timeoutSec, label, headers) {
  const req = new Request(url);
  req.timeoutInterval = timeoutSec || 10;
  if (headers) req.headers = headers;
  let data;
  try {
    data = await req.loadJSON();
  } catch (e) {
    // 和风错误响应是 HTTP 4xx + application/problem+json，Scriptable 会直接抛 HTTP 状态码
    const m = /HTTP (\d{3})/.exec(String((e && e.message) || e));
    const code = m ? Number(m[1]) : 0;
    const err = new Error(qwxErrorText(code, label));
    err.status = code;
    throw err;
  }
  return data;
}

/** 把和风的 HTTP 状态码翻译成一句话 */
function qwxErrorText(status, label) {
  const what = label ? `（${label}）` : '';
  if (status === 401) return `和风 API Key 无效${what}`;
  if (status === 403) return `和风 API Host 或 Key 不对，或者额度用完了${what}`;
  if (status === 400) return `和风接口参数不对${what}`;
  if (status === 429) return `和风请求太频繁${what}`;
  if (status) return `和风接口返回 HTTP ${status}${what}`;
  return `请求失败${what}`;
}

async function httpString(url, timeoutSec) {
  const req = new Request(url);
  req.timeoutInterval = timeoutSec || 10;
  return req.loadString();
}

/** 并发执行多个任务，取第一个非空结果；全部失败返回 null（每个任务各自有超时，这里不计时） */
function firstNotNull(tasks) {
  return new Promise(resolve => {
    let done = false;
    let pending = tasks.length;
    if (!pending) { resolve(null); return; }
    tasks.forEach(task => Promise.resolve().then(task)
      .then(value => { if (!done && value) { done = true; resolve(value); } }, () => null)
      .then(() => { pending -= 1; if (!done && pending === 0) { done = true; resolve(null); } }));
  });
}

// ── 和风凭证（钥匙串） ──
const QWX_HOST_KEYCHAIN = 'workbench.qweather.apiHost';
const QWX_KEY_KEYCHAIN = 'workbench.qweather.apiKey';

/** 读取已保存的和风凭证：{ host, key }，缺了就是空串 */
function qweatherCreds() {
  const out = { host: '', key: '' };
  try {
    if (typeof Keychain !== 'undefined') {
      if (Keychain.contains(QWX_HOST_KEYCHAIN)) out.host = Keychain.get(QWX_HOST_KEYCHAIN) || '';
      if (Keychain.contains(QWX_KEY_KEYCHAIN)) out.key = Keychain.get(QWX_KEY_KEYCHAIN) || '';
    }
  } catch (e) { /* ignore */ }
  return out;
}
function setQweatherCreds(host, key) {
  const h = String(host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const k = String(key || '').trim();
  try {
    if (h) Keychain.set(QWX_HOST_KEYCHAIN, h); else Keychain.remove(QWX_HOST_KEYCHAIN);
    if (k) Keychain.set(QWX_KEY_KEYCHAIN, k); else Keychain.remove(QWX_KEY_KEYCHAIN);
  } catch (e) { /* ignore */ }
}

/** 和风请求：自动带 X-QW-Api-Key 头；没配凭证时抛出明确原因 */
function qwxGet(path, timeoutSec, label) {
  const { host, key } = qweatherCreds();
  if (!host) throw new Error('还没设置和风 API Host（Workbench 菜单 → 设置和风天气）');
  if (!key) throw new Error('还没设置和风 API Key（Workbench 菜单 → 设置和风天气）');
  return httpJSON(`https://${host}${path}`, timeoutSec || 10, label, { 'X-QW-Api-Key': key });
}

/**
 * 城市名 → { latitude, longitude, name }（和风 GeoAPI 城市搜索）。结果做文件缓存（30 天）；
 * 联网失败时，只要以前查过这个城市，仍用旧结果。
 */
const GEOCODE_CACHE_FILE = 'geocode-cache.json';
const GEOCODE_TTL_SEC = 30 * 86400;
async function geocodeCity(name) {
  const key = String(name || '').trim();
  // 内置坐标优先：不联网、地名稳定（和风对某些区级地名查无此地）
  const fixed = CONFIG.fixedPlaces && CONFIG.fixedPlaces[key];
  if (fixed && Number.isFinite(fixed.latitude) && Number.isFinite(fixed.longitude)) {
    return { latitude: fixed.latitude, longitude: fixed.longitude, name: fixed.name || key };
  }
  const cached = readJSON(GEOCODE_CACHE_FILE);
  const hit = cached && cached[key.toLowerCase()];
  const usable = hit && typeof hit.latitude === 'number' ? hit : null;
  if (usable && Date.now() - usable.at < GEOCODE_TTL_SEC * 1000) return { latitude: usable.latitude, longitude: usable.longitude, name: usable.name || '' };
  try {
    const fresh = await geocodeCityLive(key);
    if (fresh) writeJSON(GEOCODE_CACHE_FILE, { ...(cached || {}), [key.toLowerCase()]: { ...fresh, at: Date.now() } });
    if (fresh || !usable) return fresh;
    return { latitude: usable.latitude, longitude: usable.longitude, name: usable.name || '' };
  } catch (e) {
    if (usable) return { latitude: usable.latitude, longitude: usable.longitude, name: usable.name || '' };
    throw e;
  }
}

/** 城市名 → { latitude, longitude, name }（和风 GeoAPI 城市搜索，支持中文） */
async function geocodeCityLive(name) {
  const url = `/geo/v2/city/lookup?location=${encodeURIComponent(name)}&number=1&lang=zh`;
  let data;
  try {
    data = await qwxGet(url, 8, '城市搜索');
  } catch (e) {
    if (e.status === 400) return null; // 400 = NO SUCH LOCATION：查无此地
    throw e;
  }
  const r = data && data.location && data.location[0];
  if (!r || typeof r.lat !== 'string' || typeof r.lon !== 'string') return null;
  return { latitude: Number(r.lat), longitude: Number(r.lon), name: r.name || '' };
}

/** 设备 GPS/WiFi 定位；未授权或定位服务关闭时返回 null（原因记在 _lastGpsError） */
let _lastGpsError = ''; // 最近一次设备定位失败的原因（用于在组件上显示）
async function gpsCoords() {
  _lastGpsError = '';
  if (typeof Location === 'undefined' || typeof Location.current !== 'function') { _lastGpsError = '此环境不支持定位'; return null; }
  try {
    // 不加自定义超时：未授权时系统会立即返回错误；首次使用时这里会等到用户回应授权弹窗
    const c = await Location.current();
    if (c && typeof c.latitude === 'number') return { latitude: c.latitude, longitude: c.longitude, name: '' };
    _lastGpsError = '定位没有返回坐标';
    return null;
  } catch (e) {
    _lastGpsError = String((e && e.message) || e);
    return null;
  }
}

/**
 * 兜底：按 IP 粗略定位（免密钥）。城市级精度，仅在城市名和设备定位都拿不到时使用。
 * 多个服务并发请求，取第一个成功的（国内外各有备份，蜂窝网络下单个服务可能不通）：
 *   ipwho.is（中文地名）、ip.sb、ipbase —— 直接返回经纬度
 *   myip.ipip.net（国内）—— 纯文本「来自于：中国 福建 福州  移动」，取城市名再查坐标
 */
let _lastIpError = ''; // 最近一次 IP 定位失败的原因
const GEO_CACHE_FILE = 'geo-cache.json';
const GEO_TTL_SEC = 30 * 60;       // 多久之内复用上次定位到的位置
const WX_CACHE_FILE = 'weather-cache.json';
const WX_TTL_SEC = 15 * 60;        // 天气缓存有效期
const WX_STALE_SEC = 12 * 3600;    // 网络失败时，多久以内的缓存还能用

/** 把英文城市名换成中文（Fuzhou → 福州）；失败不影响结果 */
async function localizePlace(coords) {
  if (!coords || !coords.name || /[\u4e00-\u9fff]/.test(coords.name)) return coords;
  try {
    const g = await geocodeCity(coords.name);
    return g ? { latitude: coords.latitude, longitude: coords.longitude, name: g.name || coords.name } : coords;
  } catch (e) { return coords; }
}

async function ipLocation() {
  _lastIpError = '';
  // 每个服务出错时记下原因（只记第一个），全部失败时用于组件上显示
  const attempt = fn => async () => {
    try { return await fn(); }
    catch (e) { if (!_lastIpError) _lastIpError = String((e && e.message) || e); return null; }
  };
  const coords = await firstNotNull([
    attempt(async () => {
      const d = await httpJSON('https://ipwho.is/?lang=zh-CN', 8, 'IP 定位');
      return d && d.success && typeof d.latitude === 'number' ? { latitude: d.latitude, longitude: d.longitude, name: d.city || d.region || '' } : null;
    }),
    attempt(async () => {
      const d = await httpJSON('https://api.ip.sb/geoip', 8, 'IP 定位');
      return d && typeof d.latitude === 'number' ? { latitude: d.latitude, longitude: d.longitude, name: d.city || '' } : null;
    }),
    attempt(async () => {
      const d = await httpJSON('https://api.ipbase.com/v1/json/', 8, 'IP 定位');
      return d && typeof d.latitude === 'number' ? { latitude: d.latitude, longitude: d.longitude, name: d.city || '' } : null;
    }),
    attempt(async () => {
      const txt = await httpString('https://myip.ipip.net', 8, 'IP 定位');
      const m = /来自于[:：]\s*(.*)$/.exec(String(txt || '').trim());
      if (!m) return null;
      const parts = m[1].trim().split(/\s+/).filter(Boolean); // 如 ["中国", "福建", "福州", "移动"]
      const city = parts.find(x => /市$/.test(x)) || parts[2] || parts[1];
      const g = city ? await geocodeCity(city.replace(/市$/, '')) : null;
      return g ? { latitude: g.latitude, longitude: g.longitude, name: g.name || city } : null;
    }),
  ]);
  return localizePlace(coords);
}

/** 和风把温度等写成 { value, unit }；humidity / probability 是 0~1 的小数 */
function qwxValue(v) { return v && typeof v.value === 'number' ? v.value : (typeof v === 'number' ? v : 0); }
function qwxPct(v) { return Math.round((typeof v === 'number' ? v : 0) * 100); }

/**
 * 每天预报接口加 `past_days=2` 时会返回「前天、昨天、今天、明天…」，
 * 这里找一条 forecastStartTime 落在昨天当地零点的那条，取出高低温。
 * 找不到（接口不认 past_days）返回 null。
 */
/** forecastStartTime 是否是「昨天」（UTC 字符串转成本地日期比） */
function isYesterdayTs(ts, now) {
  const t = Date.parse(ts);
  if (!isFinite(t)) return false;
  const y = new Date(now || Date.now());
  y.setDate(y.getDate() - 1);
  const ld = new Date(t);
  return ld.getFullYear() === y.getFullYear() && ld.getMonth() === y.getMonth() && ld.getDate() === y.getDate();
}

/**
 * 本地记录每天的高低温：每次成功取到天气时把「今天」的 daily[0] 的 hi/lo 存下来，
 * 第二天就能和昨天比。和风的历史数据接口对新用户已停用，所以靠这个累积。
 * 存 { 'YYYY-MM-DD': { hi, lo }, ... }，只保留最近 7 天。
 * 兼容旧版纯数字（只存了最高温）的记录：数字视为 { hi: 数字, lo: null }。
 */
const DAY_HI_FILE = 'day-hi.json';
function recordDayHi(hi, now, lo) {
  if (!Number.isFinite(hi)) return;
  const d = now || new Date();
  const ymd = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const all = readJSON(DAY_HI_FILE) || {};
  const prev = all[ymd];
  const next = { hi: Math.round(hi), lo: Number.isFinite(lo) ? Math.round(lo) : (prev && prev.lo) };
  if (prev && prev.hi === next.hi && prev.lo === next.lo) return;
  all[ymd] = next;
  const keep = Object.keys(all).sort().slice(-7);
  const out = {};
  keep.forEach(k => { out[k] = all[k]; });
  writeJSON(DAY_HI_FILE, out);
}
function savedDay(now) {
  const all = readJSON(DAY_HI_FILE) || {};
  const y = new Date(now || Date.now());
  y.setDate(y.getDate() - 1);
  const v = all[`${y.getFullYear()}-${pad2(y.getMonth() + 1)}-${pad2(y.getDate())}`];
  if (v == null) return null;
  // 兼容旧记录：纯数字只代表最高温
  if (typeof v === 'number') return { hi: v, lo: null };
  return { hi: Number.isFinite(v.hi) ? v.hi : null, lo: Number.isFinite(v.lo) ? v.lo : null };
}
/** 读回「昨天」记录的最高温（没有则 null） */
function savedYesterdayHi(now) {
  const s = savedDay(now);
  return s ? s.hi : null;
}
/** 读回「昨天」记录的最低温（没有则 null） */
function savedYesterdayLo(now) {
  const s = savedDay(now);
  return s ? s.lo : null;
}

function yesterdayFromDaily(days, now) {
  if (!Array.isArray(days) || !days.length) return null;
  const y = new Date(now || Date.now());
  y.setDate(y.getDate() - 1);
  const ymd = `${y.getFullYear()}-${pad2(y.getMonth() + 1)}-${pad2(y.getDate())}`;
  const hit = days.find(d => {
    const t = Date.parse(d && d.forecastStartTime);
    if (!isFinite(t)) return false;
    const ld = new Date(t);
    return `${ld.getFullYear()}-${pad2(ld.getMonth() + 1)}-${pad2(ld.getDate())}` === ymd;
  });
  if (!hit) return null;
  const hi = qwxValue(hit.temperatureMax), lo = qwxValue(hit.temperatureMin);
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
  return { hi: Math.round(hi), lo: Math.round(lo) };
}

/**
 * 单条对比：今天某温度 vs 昨天同类温度的差值。
 * diff > 0 = 今天更高；diff < 0 = 今天更低；0 = 相同。
 */
function oneVsYesterday(todayV, yesterdayV) {
  if (!Number.isFinite(todayV) || !Number.isFinite(yesterdayV)) return null;
  return Math.round(todayV) - Math.round(yesterdayV);
}
/** 高/低分别拼成「最高温 +3° / 最低温 -2°」的短文本（单项）；差值为 0 时用 +0° */
function diffText(tag, diff) {
  if (diff == null) return null;
  return `${tag} ${diff >= 0 ? '+' : ''}${diff}°`;
}
/**
 * 今天比昨天高/低几度（最高温、最低温分别比）。返回 { hi, lo, text }；
 * hi/lo 各自为 { diff, text } 或 null（没有该侧数据时）。两侧都没有数据时返回 null。
 * y：{ hi, lo }（昨天的最高/最低温）；today：今天的 { hi, lo }。
 */
function bothVsYesterday(today, y) {
  if (!today || !y) return null;
  const hiDiff = oneVsYesterday(today.hi, y.hi);
  const loDiff = oneVsYesterday(today.lo, y.lo);
  const hi = hiDiff == null ? null : { diff: hiDiff, text: diffText('最高温', hiDiff) };
  const lo = loDiff == null ? null : { diff: loDiff, text: diffText('最低温', loDiff) };
  if (!hi && !lo) return null;
  const parts = [];
  if (hi) parts.push(hi.text);
  if (lo) parts.push(lo.text);
  return { hi, lo, text: parts.join(' · ') };
}
/**
 * 兼容旧调用：按最高温比。返回 { diff, text }；没有对比数据时返回 null。
 * diff > 0 = 今天更热；diff < 0 = 今天更冷；0 = 差不多。
 */
function todayVsYesterday(todayHi, y) {
  if (!Number.isFinite(todayHi) || !y || !Number.isFinite(y.hi)) return null;
  const diff = Math.round(todayHi) - Math.round(y.hi);
  if (diff === 0) return { diff: 0, text: '和昨天差不多' };
  return { diff, text: diff > 0 ? `比昨天热 ${diff}°` : `比昨天冷 ${-diff}°` };
}

/**
 * 取天气。定位优先级：① 参数/CONFIG 里的城市名 → ② 设备定位 → ③ IP 定位
 * 成功：{ now, hourly, daily, place, byIP }
 * 失败：{ error: 'city' | 'location' | 'network' | 'config', detail }
 */
async function fetchWeather(city) {
  if (typeof Request === 'undefined') return { error: 'network' };
  const name = String(city || CONFIG.city || '').trim();
  let coords = null;
  let byIP = false;
  if (name) {
    try { coords = await geocodeCity(name); }
    catch (e) {
      if (/还没设置和风/.test(String((e && e.message) || e))) return { error: 'config', detail: String(e.message) };
      return { error: 'network', detail: `查询「${name}」：${(e && e.message) || e}` };
    }
    if (!coords) return { error: 'city', detail: `和风不认识「${name}」这个地名` };
  } else {
    coords = await gpsCoords();
    if (coords) {
      writeJSON(GEO_CACHE_FILE, { ...coords, at: Date.now(), gps: true }); // 记住设备定位到的位置
    } else {
      const last = readJSON(GEO_CACHE_FILE);
      const lastOk = last && typeof last.latitude === 'number' ? last : null;
      if (lastOk && Date.now() - last.at < GEO_TTL_SEC * 1000) {
        // 刚定位过（30 分钟内）：直接复用，省掉每次刷新的网络请求
        coords = { latitude: lastOk.latitude, longitude: lastOk.longitude, name: lastOk.gps ? '' : (lastOk.name || '') };
        byIP = !lastOk.gps;
      } else {
        try { coords = await ipLocation(); } catch (e) { coords = null; }
        byIP = !!coords;
        if (coords) {
          writeJSON(GEO_CACHE_FILE, { ...coords, at: Date.now(), gps: false });
        } else {
          coords = lastOk; // 定位都失败时，沿用上次的位置（不限时间）
          byIP = !!coords;
        }
      }
    }
  }
  if (!coords || typeof coords.latitude !== 'number') {
    return { error: 'location', detail: [_lastGpsError ? `设备定位：${_lastGpsError}` : '', _lastIpError ? `IP 定位：${_lastIpError}` : ''].filter(Boolean).join('；') };
  }

  // 天气缓存：15 分钟内直接复用；网络失败时 12 小时内的缓存仍可用
  const lat = coords.latitude.toFixed(2), lon = coords.longitude.toFixed(2);
  const cacheKey = `${lat},${lon}`;
  const cached = readJSON(WX_CACHE_FILE);
  if (cached && cached.key === cacheKey && Date.now() - cached.at < WX_TTL_SEC * 1000) return reviveWeather(cached.data);
  try {
    const { host, key } = qweatherCreds();
    if (!host || !key) {
      return { error: 'config', detail: !host ? '还没设置和风 API Host' : '还没设置和风 API Key' };
    }
    const headers = { 'X-QW-Api-Key': key };
    // 三个接口互不依赖，并发请求，省时间
    const get = (path, label) => httpJSON(`https://${host}${path}`, 10, label, headers);
    const [cur, hrs, day] = await Promise.all([
      get(`/weather/v1/current/${lat}/${lon}?lang=zh`, '实时天气'),
      get(`/weather/v1/hourly/${lat}/${lon}?hours=168&lang=zh`, '小时预报'),
      get(`/weather/v1/daily/${lat}/${lon}?days=3&past_days=2&lang=zh`, '每日预报'),
    ]);
    if (!cur || !cur.condition || typeof cur.temperature !== 'object') {
      return { error: 'network', detail: '实时天气接口返回了空数据' };
    }
    const now = {
      temp: Math.round(qwxValue(cur.temperature)),
      feelsLike: Math.round(qwxValue(cur.feelsLike)),
      condition: cur.condition.text || '',
      symbol: qwxSymbol(cur.condition.code),
      humidity: qwxPct(cur.humidity),
      rainChance: 0, // 实时接口没有降水概率，下面用第一个小时的预报补
    };
    // 逐小时：接口返回 forecastTime 是 UTC 的 ISO 字符串，从「现在」往后取最多 8 个
    const hourly = [];
    const nowMs = Date.now();
    const hourList = (hrs && hrs.hours) || [];
    for (let i = 0; i < hourList.length && hourly.length < 8; i++) {
      const h = hourList[i];
      const t = Date.parse(h.forecastTime);
      if (!isFinite(t) || t < nowMs - 30 * 60000) continue; // 允许 30 分钟的取整误差
      hourly.push({
        hour: pad2(new Date(t).getHours()),
        temp: Math.round(qwxValue(h.temperature)),
        symbol: qwxSymbol(h.condition && h.condition.code),
        rain: qwxPct(h.precipitation && h.precipitation.probability),
      });
    }
    if (hourly.length) now.rainChance = hourly[0].rain;
    // 逐日：forecastStartTime 是 UTC 的 ISO 字符串，本地零点 = 当地日期（凌晨 0 点）
    const dayList = (day && day.days) || [];
    // 正常情况下接口从今天开始返回 3 条；万一某天带上了 past_days（前面多出过去的日子），只取今天及以后
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const tomorrow0 = new Date(t0.getTime() + 86400000);
    const todayYmd = `${t0.getFullYear()}-${pad2(t0.getMonth() + 1)}-${pad2(t0.getDate())}`;
    const future = dayList.filter(d => {
      const t = Date.parse(d && d.forecastStartTime);
      if (!isFinite(t)) return false;
      const ld = new Date(t);
      const ymd = `${ld.getFullYear()}-${pad2(ld.getMonth() + 1)}-${pad2(ld.getDate())}`;
      return ymd >= todayYmd && t < tomorrow0.getTime() + 30 * 86400000;
    });
    const daily = [];
    for (let i = 0; i < Math.min(3, future.length); i++) {
      const d = future[i];
      const cond = (d.daytime && d.daytime.condition) || {};
      daily.push({
        date: new Date(d.forecastStartTime),
        hi: Math.round(qwxValue(d.temperatureMax)),
        lo: Math.round(qwxValue(d.temperatureMin)),
        symbol: qwxSymbol(cond.code),
        condition: cond.text || '',
      });
    }
    // 昨天的高低温：① 每日预报里带了昨天那条 → ② 本地昨天留下的记录
    // 取「较低」的那条，避免把今天的预报值当成昨天的实况
    let yHi = null, yLo = null;
    const yFromDaily = yesterdayFromDaily(dayList);
    if (yFromDaily) { yHi = yFromDaily.hi; yLo = yFromDaily.lo; }
    const ySaved = savedDay();
    if (ySaved && yHi == null) { yHi = ySaved.hi; yLo = ySaved.lo; }
    if (ySaved) {
      if (ySaved.hi != null && (yHi == null || ySaved.hi < yHi)) yHi = ySaved.hi;
      if (ySaved.lo != null && (yLo == null || ySaved.lo < yLo)) yLo = ySaved.lo;
    }
    const yesterday = (yHi == null && yLo == null) ? null : { hi: yHi, lo: yLo };
    // 记下今天的高低温，供明天对比用
    if (daily.length) recordDayHi(daily[0].hi, null, daily[0].lo);
    const result = { now, hourly, daily, yesterday, place: coords.name || '', byIP };
    writeJSON(WX_CACHE_FILE, { key: cacheKey, at: Date.now(), data: result });
    return result;
  } catch (e) {
    if (cached && cached.key === cacheKey && Date.now() - cached.at < WX_STALE_SEC * 1000) return reviveWeather(cached.data);
    return { error: 'network', detail: String((e && e.message) || e) };
  }
}

/** 缓存经过 JSON 往返后日期会变成字符串，这里转回 Date */
function reviveWeather(data) {
  if (!data || !Array.isArray(data.daily)) return data;
  return { ...data, daily: data.daily.map(d => ({ ...d, date: new Date(d.date) })) };
}

/** 是否拿到了天气 */
function hasWeather(wx) { return !!(wx && wx.now); }
/** 天气不可用时的一句话原因（可用时返回 null） */
/** 天气不可用时的一句话提示（可用时返回 null）；原始原因在 wx.detail 里 */
function weatherHint(wx) {
  if (hasWeather(wx)) return null;
  const e = wx && wx.error;
  if (e === 'city') return '城市名无法识别';
  if (e === 'location') return '定位不可用，可在参数里填城市名';
  if (e === 'config') return '还没设置和风天气 Key';
  if (e === 'network') return '联网失败，请检查网络权限';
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

// ═══════════════════════ 8. 本地缓存（电池状态等） ═══════════════════════

const DIR = 'workbench';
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

/**
 * 让一行/一列撑满可用宽度。横向 stack 的内容比可用宽度窄时，系统默认把它居中摆放
 * （ListWidget 根容器的子元素也是），要靠左就必须在末尾放一个弹性占位。
 */
function fillWidth(rowStack) { rowStack.addSpacer(); return rowStack; }
/** 让纵向列撑满宽度：加一个只含弹性占位的空行（高度 0）。注意不能直接给纵向列 addSpacer()，那是纵向的弹性空白 */
function fillColumn(columnStack) { stack(columnStack, 'h').addSpacer(); return columnStack; }

/** 电量进度条（宽度固定，填充从左侧开始） */
function batteryBar(parent, b, T, width) {
  const h = 5;
  const track = stack(parent, 'h', { cornerRadius: h / 2, background: T.barTrack });
  track.size = new Size(width, h);
  const fill = track.addStack();
  fill.layoutHorizontally();
  fill.size = new Size(Math.max(h, Math.round(width * b.level)), h);
  fill.cornerRadius = h / 2;
  fill.backgroundColor = new Color(b.colorHex);
  track.addSpacer(); // 把填充推到左侧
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

// ═══════════════════════ 9b. 天气区块 ═══════════════════════

/** 小时级天气区块：每列固定宽度并居中。o: { title, count, spacing, colWidth, rain } */
function renderHourly(parent, d, T, o = {}) {
  const col = column(parent, { spacing: o.compact ? 1 : 4 });
  addText(col, o.title || '未来天气', { font: F.medium(11), color: T.secondary });
  const r = row(col, { spacing: o.spacing == null ? 10 : o.spacing });
  const hours = (d.wx && d.wx.hourly || []).slice(0, o.count || 6);
  if (!hours.length) {
    addText(r, weatherHint(d.wx) || '暂无数据', { font: F.regular(12), color: T.tertiary });
    if (d.wx && d.wx.detail) addText(col, d.wx.detail, { font: F.regular(10), color: T.tertiary, lineLimit: 2, minScale: 0.8 });
    return col;
  }
  hours.forEach((h, i) => {
    const c = column(r, { spacing: o.compact ? 1 : 3, vAlign: 'center' });
    c.size = new Size(o.colWidth || 34, 0); // 固定宽度（高度自适应），保证各列等距对齐
    addText(c, i === 0 ? '现在' : `${parseInt(h.hour, 10)}时`, { font: F.regular(10), color: i === 0 ? T.text : T.tertiary });
    addSymbol(c, h.symbol, { size: 16, color: tempColor(h.temp, T) });
    addText(c, `${h.temp}°`, { font: F.semibold(11), color: tempColor(h.temp, T) });
    if (o.rain) addText(c, `${h.rain}%`, { font: F.regular(9), color: h.rain >= 50 ? T.blue : T.tertiary });
  });
  r.addSpacer(); // 撑满整行，保证靠左对齐
  return col;
}

/** 逐日预报区块：标题 + 每天一行（今天/明天/星期 · 图标 · 天气 · 最低~最高）。o: { title, count, size } */
function renderDaily(parent, d, T, o = {}) {
  const col = column(parent, { spacing: 3 });
  addText(col, o.title || '三天预报', { font: F.medium(11), color: T.secondary });
  const days = (d.wx && d.wx.daily || []).slice(0, o.count || 3);
  if (!days.length) {
    addText(col, weatherHint(d.wx) || '暂无数据', { font: F.regular(12), color: T.tertiary });
    if (d.wx && d.wx.detail) addText(col, d.wx.detail, { font: F.regular(10), color: T.tertiary, lineLimit: 2, minScale: 0.8 });
    return col;
  }
  const size = o.size || 12;
  days.forEach((day, i) => {
    const r = row(col, { spacing: 6 });
    addText(r, i === 0 ? '今天' : i === 1 ? '明天' : WEEKDAYS[day.date.getDay()], { font: F.medium(size), color: i === 0 ? T.text : T.secondary });
    addSymbol(r, day.symbol, { size: size + 4, color: tempColor(day.hi, T) });
    addText(r, day.condition, { font: F.regular(size), color: T.secondary, lineLimit: 1, minScale: 0.8 });
    r.addSpacer();
    addText(r, `${day.lo}°~${day.hi}°`, { font: F.semibold(size), color: T.text });
  });
  return col;
}

// ═══════════════════════ 9c. GLM Coding Plan 额度 ═══════════════════════
/*
 * 智谱 GLM Coding Plan 的用量接口（非公开接口，随时可能变动；字段含义参照开源用量监控工具 CodexBar 的解析代码）：
 *   GET {glmApiBase}/api/monitor/usage/quota/limit
 *   请求头：Authorization: Bearer <API Key>   Accept: application/json
 *   返回 data.limits[]，每一项：
 *     type            TOKENS_LIMIT / CREDIT_LIMIT = Coding Plan 的额度窗口；TIME_LIMIT = MCP（按月，这里不展示）
 *     unit, number    窗口长度：unit 3=小时 6=周 1=天 5=分钟 → 5 小时窗口 = unit 3 × number 5，周窗口 = unit 6 × number 1
 *     percentage      已用百分比
 *     usage / currentValue / remaining   部分套餐（按点数）会给出总量与用量，有则用它们算，更准
 *     nextResetTime   下次重置时间（毫秒时间戳）
 *
 * API Key 只存在系统钥匙串里（Keychain），不写文件、不进 iCloud。
 */

const GLM_KEYCHAIN_KEY = 'workbench.glm.apiKey';
const GLM_CACHE_FILE = 'glm-quota-cache.json';
const GLM_TTL_SEC = 3 * 60;          // 额度缓存 3 分钟（应用内反复预览时不必每次都请求）
const GLM_STALE_SEC = 30 * 60;       // 请求失败时，30 分钟内的缓存仍可显示
const GLM_UNIT_MINUTES = { 1: 1440, 3: 60, 5: 1, 6: 10080 };

/** 读取已保存的 API Key（没有则返回空串） */
function glmApiKey() {
  try {
    if (typeof Keychain !== 'undefined' && Keychain.contains(GLM_KEYCHAIN_KEY)) return Keychain.get(GLM_KEYCHAIN_KEY) || '';
  } catch (e) { /* ignore */ }
  return '';
}
/** 保存 API Key；传空串表示删除 */
function setGlmApiKey(key) {
  const k = String(key || '').trim();
  if (!k) {
    try { Keychain.remove(GLM_KEYCHAIN_KEY); } catch (e) { /* ignore */ }
    return;
  }
  Keychain.set(GLM_KEYCHAIN_KEY, k);
}

/** 解析接口返回。成功：{ five, week, plan }；失败：{ error: 'format', detail } */
function parseGlmQuota(res, now) {
  const data = res && res.data;
  if (!data || !Array.isArray(data.limits)) {
    return { error: 'format', detail: `接口没有返回额度数据（code=${res && res.code != null ? res.code : '?'}${res && res.msg ? '：' + res.msg : ''}）` };
  }
  const windows = [];
  for (const raw of data.limits) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.type !== 'TOKENS_LIMIT' && raw.type !== 'CREDIT_LIMIT') continue; // TIME_LIMIT 是 MCP，不展示
    let used = Number.isFinite(raw.percentage) ? raw.percentage : null;
    if (Number.isFinite(raw.usage) && raw.usage > 0) {
      // 有总量与用量时用计数计算（与 CodexBar 一致）
      let usedCount = null;
      if (Number.isFinite(raw.remaining)) {
        usedCount = Math.max(raw.usage - raw.remaining, Number.isFinite(raw.currentValue) ? raw.currentValue : raw.usage - raw.remaining);
      } else if (Number.isFinite(raw.currentValue)) {
        usedCount = raw.currentValue;
      }
      if (usedCount !== null) used = usedCount / raw.usage * 100;
    }
    if (used === null) continue;
    used = Math.max(0, Math.min(100, used));
    const minutes = raw.number > 0 && GLM_UNIT_MINUTES[raw.unit] ? raw.number * GLM_UNIT_MINUTES[raw.unit] : null;
    let resetAt = Number.isFinite(raw.nextResetTime) && raw.nextResetTime > 0 ? new Date(raw.nextResetTime) : null;
    // 5 小时窗口的重置时间不可能在 5 小时以后；超出说明数据有问题，不展示
    if (minutes === 300 && resetAt && resetAt.getTime() > now.getTime() + (5 * 3600 + 60) * 1000) resetAt = null;
    windows.push({ used, minutes, resetAt });
  }
  if (!windows.length) {
    return { error: 'format', detail: '接口没有返回 Coding Plan 的额度窗口（可能是账号没有套餐或套餐已到期）' };
  }
  // 按窗口时长排序：最短的是 5 小时窗口，最长的是周窗口
  const sorted = windows.slice().sort((a, b) => (a.minutes == null ? 1e9 : a.minutes) - (b.minutes == null ? 1e9 : b.minutes));
  const five = windows.find(w => w.minutes === 300) || sorted[0];
  const week = windows.find(w => w.minutes === 10080) || sorted[sorted.length - 1];
  const plan = data.planName || data.plan || data.plan_type || data.packageName || data.level || '';
  return { five, week: week === five ? null : week, plan: plan ? String(plan) : '' };
}

function reviveQuota(data) {
  const fix = w => (w ? { ...w, resetAt: w.resetAt ? new Date(w.resetAt) : null } : w);
  const out = { ...data };
  out.five = fix(data.five);
  out.week = fix(data.week);
  return out;
}

/**
 * 查询 GLM 额度。成功：{ five: { used, minutes, resetAt }, week: {...}, plan, at }
 * 失败：{ error: 'nokey' }（没设置 API Key）或 { error: 'network' | 'format', detail }
 * opts: { apiKey, base, noCache }
 */
async function fetchGlmQuota(opts) {
  const o = opts || {};
  const apiKey = o.apiKey || glmApiKey();
  if (!apiKey) return { error: 'nokey' };
  const cached = readJSON(GLM_CACHE_FILE);
  if (!o.noCache && cached && Date.now() - cached.at < GLM_TTL_SEC * 1000) return reviveQuota(cached.data);
  const base = String(o.base || CONFIG.glmApiBase || 'https://open.bigmodel.cn').replace(/\/+$/, '');
  let detail = '';
  // Authorization 的写法两种都有人用：先试 Bearer，不行再试直接传 Key
  for (const auth of [`Bearer ${apiKey}`, apiKey]) {
    try {
      const req = new Request(`${base}/api/monitor/usage/quota/limit`);
      req.headers = { Authorization: auth, Accept: 'application/json' };
      req.timeoutInterval = 10;
      const q = parseGlmQuota(await req.loadJSON(), new Date());
      if (!q.error) {
        const out = { ...q, at: Date.now() };
        writeJSON(GLM_CACHE_FILE, { at: Date.now(), data: out });
        return out;
      }
      detail = q.detail;
    } catch (e) {
      detail = String((e && e.message) || e);
    }
  }
  if (cached && Date.now() - cached.at < GLM_STALE_SEC * 1000) return reviveQuota(cached.data);
  return { error: /code=|没有返回/.test(detail) ? 'format' : 'network', detail };
}

/** 额度用到多少时变色 */
function usageColor(used, T) { return used >= 80 ? T.red : used >= 50 ? T.orange : T.green; }

/** 下次重置时间的文字，如「2 小时 13 分后 · 14:05」「37 分钟后 · 明天 02:10」；没有重置时间返回空串 */
function resetText(resetAt, now) {
  if (!resetAt) return '';
  const diffMs = resetAt.getTime() - now.getTime();
  const clock = `${pad2(resetAt.getHours())}:${pad2(resetAt.getMinutes())}`;
  const days = dayDiff(now, resetAt); // 距今几天（0 = 今天）
  const day = days === 0 ? '' : days === 1 ? '明天 ' : days === 2 ? '后天 ' : `${resetAt.getMonth() + 1}月${resetAt.getDate()}日 `;
  const mins = Math.round(diffMs / 60000);
  let left;
  if (mins <= 0) left = '即将重置';
  else if (mins < 60) left = `${mins} 分钟后`;
  else if (mins < 24 * 60) left = mins % 60 ? `${Math.floor(mins / 60)} 小时 ${mins % 60} 分后` : `${Math.floor(mins / 60)} 小时后`;
  else left = mins % (24 * 60) ? `${Math.floor(mins / (24 * 60))} 天 ${Math.round(mins % (24 * 60) / 60)} 小时后` : `${Math.floor(mins / (24 * 60))} 天后`;
  return `${left} · ${day}${clock}`;
}

// ───────────── GLM 额度渲染 ─────────────

/** 一条额度：标签 + 进度条 + 百分比 */
function quotaRow(parent, label, win, T, o) {
  const size = o.size || 11;
  const r = row(parent, { spacing: 4 });
  addText(r, label, { font: F.medium(size), color: T.text });
  const c = usageColor(win.used, T);
  const width = o.barWidth || 28;
  const track = stack(r, 'h', { cornerRadius: 2.5, background: T.barTrack });
  track.size = new Size(width, 5);
  const fill = track.addStack();
  fill.layoutHorizontally();
  if (win.used > 0) {
    fill.size = new Size(Math.max(5, Math.round(width * win.used / 100)), 5);
    fill.cornerRadius = 2.5;
    fill.backgroundColor = c;
  }
  track.addSpacer(); // 把填充推到左侧
  addText(r, `${Math.round(win.used)}%`, { font: F.semibold(size), color: c });
  r.addSpacer(); // 撑满整行：没有尾部文字时靠左对齐，有尾部文字时把它推到最右
  if (o.trailing) addText(r, o.trailing, { font: F.regular(size - 2), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
  return r;
}

/**
 * GLM 额度区块：5 小时窗口（含下次重置时间）+ 周窗口。
 * o: { size, barWidth, wide（一行放完，重置时间靠右）, title（加一行「GLM 额度」标题，窄列里用） }
 */
function renderQuota(parent, d, T, o = {}) {
  const size = o.size || 11;
  const col = column(parent, { spacing: o.compact ? 1 : 3 });
  const q = d.quota;
  const label = o.title ? '' : 'GLM ';
  if (o.title) addText(col, q && q.plan ? `GLM ${q.plan}` : 'GLM 额度', { font: F.medium(size), color: T.text });
  if (!q || q.error === 'nokey') {
    const r = row(col, { spacing: 4 });
    if (!o.title) addText(r, 'GLM', { font: F.medium(size), color: T.text });
    addText(r, o.title ? '未设置 API Key' : '未设置 Key', { font: F.regular(size - 1), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
    return fillWidth(r);
  }
  if (q.error) {
    const r = row(col, { spacing: 4 });
    if (!o.title) addText(r, 'GLM', { font: F.medium(size), color: T.text });
    addText(r, q.error === 'format' ? '没有额度数据' : '获取失败', { font: F.regular(size - 1), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
    fillWidth(r);
    if (q.detail) addText(col, q.detail, { font: F.regular(size - 2), color: T.tertiary, lineLimit: o.compact ? 1 : 2, minScale: 0.8 });
    return col;
  }
  const barWidth = o.barWidth || (o.wide ? 84 : o.title ? 28 : 36);
  if (o.wide) {
    quotaRow(col, `${label}5 小时`, q.five, T, { size, barWidth, trailing: resetText(q.five.resetAt, d.now) || '重置时间未知' });
    if (q.week) {
      const wk = q.week.resetAt ? `${q.week.resetAt.getMonth() + 1}月${q.week.resetAt.getDate()}日 ${pad2(q.week.resetAt.getHours())}:${pad2(q.week.resetAt.getMinutes())} 重置` : '';
      quotaRow(col, `${label}本周`, q.week, T, { size, barWidth, trailing: wk });
    }
    return col;
  }
  quotaRow(col, `${label}5小时`, q.five, T, { size, barWidth });
  addText(col, resetText(q.five.resetAt, d.now) || '重置时间未知', { font: F.regular(size - 2), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
  if (q.week) quotaRow(col, '本周', q.week, T, { size, barWidth });
  return col;
}

// ═══════════════════════ 9d. DeepSeek 余额 ═══════════════════════
/*
 * DeepSeek 账号余额（官方公开接口，见 https://api-docs.deepseek.com/zh-cn/api/get-user-balance）：
 *   GET {deepseekApiBase}/user/balance
 *   请求头：Authorization: Bearer <API Key>
 *   返回 { is_available, balance_infos: [{ currency: 'CNY' | 'USD', total_balance, granted_balance, topped_up_balance }] }
 *   total_balance 是总可用余额（充值 + 赠金），单位是货币单位（字符串，如 "110.00"）。
 * API Key 只存在系统钥匙串里，和 GLM 的 Key 分开存（可以是同一个 Key，也可以不是）。
 */

const DS_KEYCHAIN_KEY = 'workbench.deepseek.apiKey';
const DS_CACHE_FILE = 'deepseek-balance-cache.json';
const DS_TTL_SEC = 10 * 60;         // 余额变化慢，缓存 10 分钟
const DS_STALE_SEC = 12 * 3600;     // 请求失败时，12 小时内的缓存仍可显示

/** 读取已保存的 DeepSeek API Key（没有则返回空串） */
function deepseekApiKey() {
  try {
    if (typeof Keychain !== 'undefined' && Keychain.contains(DS_KEYCHAIN_KEY)) return Keychain.get(DS_KEYCHAIN_KEY) || '';
  } catch (e) { /* ignore */ }
  return '';
}
/** 保存 DeepSeek API Key；传空串表示删除 */
function setDeepseekApiKey(key) {
  const k = String(key || '').trim();
  if (!k) {
    try { Keychain.remove(DS_KEYCHAIN_KEY); } catch (e) { /* ignore */ }
    return;
  }
  Keychain.set(DS_KEYCHAIN_KEY, k);
}

/** 解析余额接口返回。成功：{ total, currency, granted, toppedUp }；失败：{ error: 'format', detail } */
function parseDeepseekBalance(res) {
  const infos = res && Array.isArray(res.balance_infos) ? res.balance_infos : null;
  if (!infos || !infos.length) {
    return { error: 'format', detail: '接口没有返回余额数据（可能是 API Key 类型不对）' };
  }
  // 有多币种时优先人民币（国内账号基本都是 CNY）
  const info = infos.find(x => x && x.currency === 'CNY') || infos[0] || {};
  const total = Number(info.total_balance);
  if (!Number.isFinite(total)) {
    return { error: 'format', detail: `余额字段不是数字：${info.total_balance}` };
  }
  const granted = Number(info.granted_balance);
  const toppedUp = Number(info.topped_up_balance);
  return {
    total,
    currency: info.currency || 'CNY',
    granted: Number.isFinite(granted) ? granted : null,
    toppedUp: Number.isFinite(toppedUp) ? toppedUp : null,
  };
}

/** 余额文字：¥12.34 / $12.34；整数金额保留两位小数（跟接口一致） */
function moneyText(amount, currency) {
  const sym = currency === 'USD' ? '$' : '¥';
  return `${sym}${Number(amount).toFixed(2)}`;
}

/**
 * 查询 DeepSeek 余额。成功：{ total, currency, granted, toppedUp, at }
 * 失败：{ error: 'nokey' }（没设置 API Key）或 { error: 'network' | 'format', detail }
 * opts: { apiKey, base, noCache }
 */
async function fetchDeepseekBalance(opts) {
  const o = opts || {};
  const apiKey = o.apiKey || deepseekApiKey();
  if (!apiKey) return { error: 'nokey' };
  const cached = readJSON(DS_CACHE_FILE);
  if (!o.noCache && cached && Date.now() - cached.at < DS_TTL_SEC * 1000) return cached.data;
  const base = String(o.base || CONFIG.deepseekApiBase || 'https://api.deepseek.com').replace(/\/+$/, '');
  let detail = '';
  try {
    const req = new Request(`${base}/user/balance`);
    req.headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
    req.timeoutInterval = 10;
    const b = parseDeepseekBalance(await req.loadJSON());
    if (!b.error) {
      const out = { ...b, at: Date.now() };
      writeJSON(DS_CACHE_FILE, { at: Date.now(), data: out });
      return out;
    }
    detail = b.detail;
  } catch (e) {
    detail = String((e && e.message) || e);
  }
  if (cached && Date.now() - cached.at < DS_STALE_SEC * 1000) return cached.data;
  return { error: /余额|字段/.test(detail) ? 'format' : 'network', detail };
}

/**
 * DeepSeek 余额区块：一行「DeepSeek ¥12.34」（低余额变橙/红）。
 * o: { size, wide }：wide 时文字靠左、余额靠右
 */
function renderDeepseekBalance(parent, d, T, o = {}) {
  const size = o.size || 11;
  const col = column(parent, { spacing: 3 });
  const b = d.deepseek;
  const r = row(col, { spacing: 4 });
  addText(r, 'DeepSeek', { font: F.medium(size), color: T.text });
  if (o.wide) addText(r, `${fmtHM(d.now)} 更新`, { font: F.regular(10), color: T.tertiary });
  if (!b || b.error === 'nokey') {
    addText(r, '未设置 Key', { font: F.regular(size - 1), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
    return fillWidth(r);
  }
  if (b.error) {
    addText(r, b.error === 'format' ? '没有余额数据' : '获取失败', { font: F.regular(size - 1), color: T.tertiary, lineLimit: 1, minScale: 0.8 });
    fillWidth(r);
    if (b.detail) addText(col, b.detail, { font: F.regular(size - 2), color: T.tertiary, lineLimit: o.compact ? 1 : 2, minScale: 0.8 });
    return col;
  }
  const c = b.total <= 0 ? T.red : b.total < 10 ? T.orange : T.text;
  r.addSpacer();
  addText(r, moneyText(b.total, b.currency), { font: F.semibold(size), color: c, lineLimit: 1 });
  return col;
}

// ═══════════════════════ 9e. ChatGPT Plus 对话与 Codex 共享额度 ═══════════════════════

function parsePlusQuota(data, now) {
  if (!data || !Number.isFinite(data.updatedAt)) return null;
  const age = now.getTime() - data.updatedAt;
  if (age < -300000 || age >= DAY_MS) return null;
  const q = { updatedAt: new Date(data.updatedAt), stale: age >= 45 * 60000 };
  for (const key of ['five', 'week']) {
    const win = data[key];
    if (!win || !Number.isFinite(win.used) || win.used < 0 || win.used > 100) continue;
    const resetAt = win.resetAt == null ? null : new Date(win.resetAt);
    // 过了重置点就等下一份快照，不能把旧值当成新窗口的用量。
    if (resetAt && (!Number.isFinite(win.resetAt) || !(resetAt > now))) continue;
    if (!resetAt && key === 'five' && age >= 5 * 3600000) continue;
    q[key] = { used: win.used, resetAt };
  }
  return q.five || q.week ? q : null;
}

const PLUS_CACHE_FILE = 'chatgpt-plus-cache.json';

// 小组件运行时间有限，iCloud 一直不返回时也要让其他内容正常渲染。
async function downloadPlusFile(fm, file) {
  let timer;
  try {
    const timeout = new Promise(resolve => {
      timer = Timer.schedule(3000, false, () => resolve(false));
    });
    return await Promise.race([fm.downloadFileFromiCloud(file).then(() => true), timeout]);
  } catch (e) { return false; }
  finally { if (timer) timer.invalidate(); }
}

async function fetchPlusQuota(now) {
  const cached = parsePlusQuota(readJSON(PLUS_CACHE_FILE), now);
  // 本机缓存仍按 Mac 采集时间和各自的重置点校验，回退时不延长有效期。
  const fallback = error => cached ? { ...cached, stale: true, error } : { error };
  try {
    const fm = FileManager.iCloud();
    const file = fm.joinPath(fm.joinPath(fm.documentsDirectory(), DIR), 'chatgpt-plus.json');
    // 文件尚未在本机出现时也尝试下载。下载报错后仍可能有可读的本地副本。
    const downloadFailed = !(await downloadPlusFile(fm, file));
    if (!fm.fileExists(file)) return fallback('iCloud 未见文件');
    let raw;
    try { raw = fm.readString(file); }
    catch (e) { return fallback(downloadFailed ? 'iCloud 下载失败' : '文件读取失败'); }
    if (!raw) return fallback(downloadFailed ? 'iCloud 下载失败' : '文件为空');
    let data;
    try { data = JSON.parse(raw); }
    catch (e) { return fallback('文件格式异常'); }
    if (!data || !Number.isFinite(data.updatedAt)) return fallback('缺少同步时间');
    if (data.updatedAt > now.getTime() + 300000) return fallback('设备时间不一致');
    const q = parsePlusQuota(data, now);
    if (!q) return fallback('额度数据已失效');
    if (cached && cached.updatedAt > q.updatedAt) return fallback('iCloud 版本较旧');
    if (!cached || cached.updatedAt < q.updatedAt) writeJSON(PLUS_CACHE_FILE, data);
    if (downloadFailed) q.stale = true;
    return q;
  } catch (e) { return fallback('iCloud 不可用'); }
}

function renderPlusQuota(parent, d, T, o = {}) {
  const q = d.plus;
  const size = o.wide ? 12 : 11;
  const r = row(parent, { url: 'https://chatgpt.com/codex/settings/usage' });
  const title = column(r, { spacing: 1 });
  const small = { font: F.regular(10), color: T.tertiary, lineLimit: 1, minScale: 0.8 };
  addText(title, 'ChatGPT Plus · Codex', { font: F.semibold(size), color: T.text, lineLimit: 1, minScale: 0.85 });
  if (!q || !q.updatedAt) {
    r.addSpacer();
    addText(r, `${(q && q.error) || '共享额度待同步'} · 查看用量 ↗`, small);
    return;
  }
  const sync = (sameDay(q.updatedAt, d.now) ? '' : '昨天 ') + fmtHM(q.updatedAt);
  if (o.wide) {
    addText(title, `共享额度 · ${sync} ${q.stale ? '缓存' : '同步'}`, { ...small, color: q.stale ? T.orange : T.tertiary });
  } else {
    r.addSpacer(4);
    addText(r, q.stale ? '缓存' : '共享', { ...small, color: q.stale ? T.orange : T.secondary });
  }
  for (const [label, win] of [['5小时', q.five], ['每周', q.week]]) {
    r.addSpacer();
    const col = column(r, { spacing: 1 });
    const top = row(col, { spacing: 3 });
    addText(top, label, { font: F.medium(size), color: T.secondary, lineLimit: 1 });
    addText(top, win ? `余${Math.round(100 - win.used)}%` : '—', {
      font: F.semibold(size), color: win ? usageColor(win.used, T) : T.tertiary, lineLimit: 1,
    });
    if (o.wide) {
      const t = win && win.resetAt;
      const date = t && !sameDay(t, d.now) ? `${t.getMonth() + 1}/${t.getDate()} ` : '';
      addText(col, t ? `${date}${fmtHM(t)} 重置` : win ? '重置时间未知' : '待同步', small);
    }
  }
}

// ═══════════════════════ 导出 ═══════════════════════

const API = {
  CONFIG, CALENDAR_URL, WEEKDAYS, TERM_NAMES, F,
  pad2, startOfDay, dayDiff, sameDay, fmtHM, relativeDaysText, nthWeekday,
  lunarOf, lunarDayName, lunarText, lunarFullText,
  solarTerms,
  eventsOfYear, upcomingEvents, todayTerm, nextTerm,
  geocodeCity, geocodeCityLive, ipLocation, fetchWeather, yesterdayFromDaily, recordDayHi, savedDay, savedYesterdayHi, savedYesterdayLo, bothVsYesterday, todayVsYesterday, hasWeather, weatherHint, tempColor,
  qweatherCreds, setQweatherCreds, qwxSymbol,
  batteryStatus,
  readJSON, writeJSON,
  glmApiKey, setGlmApiKey, parseGlmQuota, fetchGlmQuota, usageColor, resetText, quotaRow, renderQuota,
  deepseekApiKey, setDeepseekApiKey, parseDeepseekBalance, fetchDeepseekBalance, moneyText, renderDeepseekBalance,
  parsePlusQuota, fetchPlusQuota, renderPlusQuota,
  isDark, theme, setUrl, setPropOrCall, addText, addSymbol, stack, row, column, fillWidth, fillColumn,
  renderBattery, batteryBar, renderFestivals, renderHourly, renderDaily,
};

if (typeof module !== 'undefined') module.exports = API;
