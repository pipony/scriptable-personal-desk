# Scriptable · 个人工作台

为 iOS [Scriptable](https://scriptable.app) 编写的「个人工作台」小组件，一屏汇集：

- **天气**：当前温度、高低温、体感与降水概率、明天预报（大尺寸另有未来 6 小时和三天预报）
- **农历与节日**：农历、干支生肖、节气、节日倒计时
- **GLM Coding Plan 额度**：5 小时窗口与周窗口的已用百分比、下次重置时间

支持小 / 中 / 大 组件与 iOS 16+ 锁屏组件，自动适配深浅色。全部数据本地计算或来自免费接口，不需要快捷指令。

```
┌───────────────────────────────────────────────┐   ┌───────────────────────┬──────────────┐
│ 12月 周五            冬月十七 · 丙午马年  ☁︎ 8°  │   │ 12月25日 周五          │              │
│ 25                  多云 · 体感 6°      3°/11° │   │ 冬月十七               │ GLM Pro      │
│                  下一节气 小寒 · 11 天后        │   │                       │ 5小时 ▮▯▯▯ 25%│
│                                               │   │ ☁︎                    │ 2 小时 13 分后 │
│ 未来天气  现在  7时  8时  9时  10时 11时        │   │    8°  3° ~ 11°        │ 本周 ▮▯▯▯▯ 9% │
│          ☁︎   ☀︎  ☀︎  ☁︎  ☁︎   ☁︎          │   │                       │              │
│          8°   6°  6°  7°  7°   7°           │   │ 多云 · 体感 6° · 降水 5%│ 🎉 圣诞节 今天│
│          5%                                   │   │ 明天 2°~9° 小雨         │    元旦  7天 │
│                                               │   │                       │ 下一节气 小寒 │
│ 三天预报                    节日倒计时           │   │                       │ ▮▮▮▮▮▮▮▮▯▯ 82%│
│  今天 ☁︎ 多云      3°~11°     🎉 圣诞节 今天  │   └───────────────────────┴──────────────┘
│  明天 ☁︎ 小雨      2°~9°      🎉 元旦    7天  │
│  周六 ☀︎ 晴        2°~10°     🎁 腊八节 21天  │        中尺寸（329×155）
│                            🎁 除夕  42天       │
│ GLM 5 小时 ▮▮▯▯▯▯▯▯▯ 25%    2 小时 13 分后 · 21:10│
│ GLM 本周  ▮▯▯▯▯▯▯▯▯▯ 9%         12月28日 19:27 重置│
│ 🔋 ▮▮▮▮▮▮▮▮▮▯ 82%                      19:27 更新 │
└───────────────────────────────────────────────┘
          大尺寸（329×345）
```

## 文件

| 文件 | 作用 | 放进 Scriptable？ |
|---|---|---|
| `Workbench.js` | 工作台小组件本体（添加小组件时选它） | ✅ |
| `WorkbenchKit.js` | 共享模块：配置、农历/节气/节日、天气、GLM 额度、电池、UI 工具。**文件名不能改** | ✅ |
| `Workbench-BatteryNotify.js` | 低电量 / 充满提醒（配合快捷指令自动化） | ✅ |
| `WB-Diag.js` | 诊断脚本：弹出环境报告并拷贝到剪贴板，排查问题用，可删 | 可选 |
| `sync.sh` | Mac 上一条命令把脚本同步到 Scriptable 的 iCloud 容器 | ❌ |
| `test/` | 仅在 Mac 上验证用 | ❌ |
| `archive/things/` | 已移除的「Things 待办」功能的完整存档 | ❌ |

## 安装

1. 把 `Workbench.js`、`WorkbenchKit.js`、`Workbench-BatteryNotify.js` 放进 **Scriptable 自己的 iCloud 容器**（必须在同一目录）。
   - 在 Mac 上：直接运行项目里的 `./sync.sh`。容器路径是 `~/Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents/`。**注意**它不是「iCloud 云盘」根目录下那个同名的普通文件夹——那个 Scriptable 读不到。
   - 在 iPhone「文件」App 里：打开 **iCloud 云盘 › Scriptable**，选能看见已有脚本的那个（同名文件夹可能有两个）。
   - 没有 iCloud 时：AirDrop 到 iPhone → 共享 → 「在 Scriptable 中打开」。
2. 在 Scriptable 中**先运行一次 `Workbench.js`**：弹出菜单 → 选「预览 · 中尺寸」，会显示真实尺寸的预览。首次会请求**定位**（只在 `CONFIG.city` 留空时才需要）。
3. 同一个菜单里选「设置和风天气凭证」，填入 API Host 和 API Key（见下文「和风天气」）。
4. （可选，要用 GLM 额度才做）同一个菜单里选「设置 GLM API Key」，粘贴一次，见下文。
5. 桌面长按 → 添加小组件 → Scriptable → 选 **Workbench**。
6. 小组件参数（可选）：填别的城市名（如 `上海`）可临时覆盖默认城市。

## 数据来源

- **天气**：[和风天气](https://dev.qweather.com)（需要 API Host + API Key，见下文）。**城市默认写死为 `福州`**（在 `WorkbenchKit.js` 的 `CONFIG.city` 里改）；小组件参数里填别的城市可以临时覆盖；把 `CONFIG.city` 清空则用 设备定位 → IP 定位。城市坐标、位置和天气都会缓存，所以刷新很快，断网时短时间内也能用缓存显示。需要网络。
- **农历 / 节气 / 节日**：全部本地计算，不联网。农历用内嵌的香港天文台 2020–2041 月表，节气用 Meeus 太阳黄经算法。
- 电量不显示（小组件读到的电量是刷新那一刻的快照，和状态栏不一致，已从界面去掉）。
- **GLM 额度**：智谱的用量接口，见下节。

## 和风天气

### 设置（只需一次）

1. 登录[和风天气控制台](https://console.qweather.com)，创建一个项目并添加凭据（身份认证选 **API KEY**）。
2. 在控制台「**设置**」里查看你的 **API Host**（形如 `h2a9cf3mhs.xy.qweatherapi.com`），在「**项目管理**」里查看 **API Key**。旧的公共地址 `devapi.qweather.com` / `api.qweather.com` 已逐步停用，不用填。
3. 在 Scriptable 里运行 **Workbench** → 菜单选 **「设置和风天气凭证」** → 填两栏 → 「保存并测试」，会立刻显示一次真实天气。

凭证**只保存在 iPhone 的系统钥匙串里**，不写文件、不进 iCloud。

### 用到的接口（全部新版、按经纬度）

| 接口 | 用途 |
|---|---|
| `GET /geo/v2/city/lookup?location=地名` | 中文城市名 → 经纬度 |
| `GET /weather/v1/current/{lat}/{lon}` | 实时：温度、体感、湿度、天气现象 |
| `GET /weather/v1/hourly/{lat}/{lon}?hours=168` | 逐小时：取即将到来的 8 小时（温度、降水概率） |
| `GET /weather/v1/daily/{lat}/{lon}?days=3` | 逐日：今明后三天高低温与天气现象 |

请求头带 `X-QW-Api-Key`。三个天气接口并发请求；和风把降水概率写成 0~1 的小数，脚本转成百分比。天气现象的描述直接用和风返回的中文，图标按代码归并到 SF Symbol。

### 今天比昨天热/冷多少度

- 取昨天 24 小时的逐小时温度，自己算最高/最低温，再和今天的最高温比（`GET /weather/v1/historical/hourly/{lat}/{lon}?date=昨天&hours=24`）。
- 显示成「比昨天热 3°」「比昨天冷 2°」「和昨天差不多」，中尺寸单独一行（强调色），大尺寸拼在天气概述后面；小尺寸和锁屏不显示。
- 昨天是固定过去日期，按天缓存成功一次就不再请求；拿不到（接口不支持/额度/网络）就整行不显示，不影响其它内容。
- 按最高温比；想按最低温或平均温比，改 `WorkbenchKit.js` 的 `todayVsYesterday()` 一个函数即可。

### 费用

和风现在是按量计费：每月有一定免费请求量，超出后按阶梯价收费。个人小组件每 15 分钟刷新一次、还有缓存，用量很小。请留意控制台里的额度。

## GLM Coding Plan 额度

### 设置（只需一次）

1. 拿到 API Key：[智谱开放平台](https://bigmodel.cn/usercenter/proj-mgmt/apikeys) → API Keys（就是你给 Coding 工具配置的那个 Key）。
2. 在 Scriptable 里运行 **Workbench** → 菜单选 **「设置 GLM API Key」** → 粘贴 → 「保存并测试」。
3. 会立刻告诉你结果，例如「Pro · 5 小时已用 25%（2 小时 13 分后 · 21:10），本周已用 9%」。

Key **只保存在 iPhone 的系统钥匙串里**（Scriptable 的 `Keychain`），不写入任何文件、不进 iCloud；除了发给智谱查询额度，不会发往别处。

### 显示内容

- **5 小时窗口已用百分比** + 进度条，以及**下次重置时间**（「2 小时 13 分后 · 21:10」，跨天会写「明天 02:10」）
- **周窗口已用百分比** + 进度条（大尺寸同时显示周窗口的重置时间）
- 用量不到 50% 是绿色，50–80% 橙色，80% 以上红色

中尺寸的右列现在是「GLM 额度 + DeepSeek 余额 + 两个节日 + 节气」（电量已去掉）。

### 说明

- 用的是智谱的**非公开接口** `GET /api/monitor/usage/quota/limit`，字段含义参照开源用量监控工具 [CodexBar](https://github.com/steipete/CodexBar/blob/main/docs/zai.md) 的解析代码；智谱随时可能改动，届时组件会显示「获取失败」和原因。
- 默认连国内站 `open.bigmodel.cn`。用国际版 z.ai 的话，把 `CONFIG.glmApiBase` 改成 `https://api.z.ai`。
- 额度缓存 3 分钟。
- 点按桌面上的小组件会打开 Scriptable 并弹出菜单（Scriptable 小组件的默认行为），在那里可以更换或删除 Key。

## DeepSeek 余额

### 设置（只需一次）

1. 打开 [DeepSeek 开放平台](https://platform.deepseek.com) → API keys → 创建一个 Key。
2. 在 Scriptable 里运行 **Workbench** → 菜单选 **「设置 DeepSeek API Key」** → 粘贴 → 「保存并测试」。
3. 成功会提示「DeepSeek 余额 ¥xx.xx（含赠金 ¥x.xx）」。

Key 同样只存在系统钥匙串里（和 GLM 的 Key 分开存，可以是同一个 Key）。

### 显示内容

- 一行「DeepSeek ¥12.34」，中/大组件都显示（小尺寸和锁屏放不下，不显示）
- 余额 ≤ 0 标红，< 10 标橙，其余正常
- 「未设置 Key」「获取失败」会写明原因

### 说明

- 用的是 DeepSeek 官方接口 `GET /user/balance`（`Authorization: Bearer <Key>`），返回 `balance_infos[]`，`total_balance` 含赠金和充值余额；多币种时优先显示 CNY。
- 余额缓存 10 分钟；请求失败时，12 小时内的缓存仍会显示。
- 接口站点由 `CONFIG.deepseekApiBase` 配置，默认 `https://api.deepseek.com`。

## 充电提醒

`Workbench-BatteryNotify.js` 只在状态**跨越阈值**时提醒一次（规则在 `WorkbenchKit.js` 的 `CONFIG`）：未充电且 ≤ 20% → 「该充电了」；充电到 ≥ 80% → 「可以拔掉充电器了」。

建两个自动化（**快捷指令 → 自动化 → 新建 → 充电器 / 电量**），都关闭「运行前询问」，动作是「运行 Scriptable 脚本」→ `Workbench-BatteryNotify`：

- 充电器 → **已连接** / **未连接**（建两个）
- 电量 → **低于 25%**

首次请在 Scriptable 里直接运行一次该脚本：查看状态、授权通知、发一条测试通知。若从自动化运行时没收到通知，把快捷指令里「运行时显示」打开再试。

## 配置（`WorkbenchKit.js` 顶部 `CONFIG`）

| 键 | 说明 |
|---|---|
| `city` | 天气城市，默认 `福州`；留空 = 设备定位 → IP 定位 |
| `glmApiBase` | GLM 用量接口站点：国内 `https://open.bigmodel.cn`（默认），国际 `https://api.z.ai` |
| `deepseekApiBase` | DeepSeek 余额接口站点，默认 `https://api.deepseek.com` |
| `lowBattery` / `unplugAt` / `notifyFull` | 电量阈值 |
| `accent` / `background` | 强调色 / 背景色（`#RRGGBB`），背景留空 = 系统默认 |

## 排错

- **运行后没反应 / 组件显示「⚠️ 工作台出错了」**：在 Scriptable 脚本列表里点 `Workbench` 运行，错误会直接弹窗并拷贝到剪贴板。最常见是 `WorkbenchKit.js` 不在同目录或被改名。仍查不出就运行 `WB-Diag`，把报告发我。
- **天气不可用**：组件上会写明原因（「还没设置和风天气 Key」「城市名无法识别」「联网失败」等），下面一行是系统返回的原始错误（可以直接截图发我）。
- **显示「还没设置和风天气 Key」**：运行 Workbench → 「设置和风天气凭证」。若已设置还这样，说明小组件读不到钥匙串，运行 `WB-Diag` 把报告发我。
  - 「联网失败，请检查网络权限」—— 看原始错误：超时类是网络不通或太慢；提示 offline / 无网络 的话，检查 **设置 → 无线局域网 → 拉到底「使用 WLAN 与蜂窝网络的应用」→ Scriptable**。
  - 「城市名无法识别」—— `CONFIG.city` 或参数里的城市写错了。
  - 「定位不可用」—— 只在 `CONFIG.city` 留空时出现：设备定位和 IP 定位都没拿到。
- **DeepSeek 余额显示「未设置 Key」**：运行 Workbench → 「设置 DeepSeek API Key」。
- **GLM 额度显示「未设置 Key」**：在 Scriptable 里运行 Workbench → 「设置 GLM API Key」。应用内预览正常但桌面上显示未设置，说明小组件读不到钥匙串 —— 运行 `WB-Diag` 把报告发我。
- **GLM 额度「获取失败」/「没有额度数据」**：下面一行是接口返回的原因。常见是 Key 不对（`code=401`）或账号没有有效的 Coding Plan。

## 在 Mac 上改代码后的验证流程

- `node test/kit.test.js /path/to/hko` —— 农历/节气/节日（香港天文台对照表的下载方式见文件头注释）、GLM 额度解析
- `node test/api-audit.js` —— **API 审计**：抓取官方文档，把脚本对 Scriptable API 的每一次调用与文档比对（属性/方法/存在性），21 个场景全尺寸跑一遍
- `node test/mock-run.js Workbench large` —— 模拟环境跑通并打印组件结构；加 `LIVE=1` 用真实数据，`GLM=pro|lite|nokey|error` 切换额度场景，`DS=nokey|error|empty`、`DS_AMOUNT=3.5` 切换 DeepSeek 余额场景
- `QWEATHER_HOST=xxx.qweatherapi.com QWEATHER_KEY=xxxx node test/live-weather.js 上海` —— 实网测和风天气链路
- `./sync.sh` —— 同步到手机

测试环境刻意**删除了 `setTimeout`、`fetch` 等 Scriptable 里不存在的全局函数**并做静态扫描：Scriptable 跑在裸的 JavaScriptCore 上，没有这些函数，而 Mac 上自带，不删掉的话这类错误在本地测试发现不了。

## 已验证 / 未验证

- ✅ 农历：内嵌香港天文台 2020–2041 农历月表，逐日比对 **3514/3514 一致**（含 2027 年临界春节、2033 年闰冬月）。
- ✅ 节气：与天文台 2024–2028 官方日期 **120/120 一致**。
- ✅ API 审计：脚本的 76 个 Scriptable API 用法与[官方文档](https://scriptable.app/docs/reference/widgetstack)逐项一致。
- ✅ 真机（iPhone）上：农历/节日/节气、组件渲染、天气均正常。
- ⚠️ **GLM 额度没有在真机上验证过**，因为我没有你的 API Key。解析逻辑用两种套餐（Pro、Lite）的公开返回样例测过，但真实接口的请求与返回还没亲眼确认 —— 设置 Key 后如果「保存并测试」报错，把弹窗内容发我。
- ⚠️ 新加额度后的各尺寸布局只做了结构检查和高度估算，真机上可能需要微调。

## 关于 Things 待办（已移除）

原本设计过「展示 Things 待办」：iOS 不允许小组件直接读 Things，只能靠一条快捷指令去 Things 里查、再交给 Scriptable 写缓存，搭建和排查成本都比较高。按用户要求已移除。完整实现保存在 `archive/things/`。

## 下一步灵感（挑你想要的，我来加）

| 方向 | 模块 | 说明 |
|---|---|---|
| 日程 | **今日日历事件**（系统日历） | ✅ 原生可读，无需快捷指令，只需授权一次日历 |
| 待办 | **Apple 提醒事项**列表 | ✅ 原生可读，无需快捷指令 |
| 时间 | 今年 / 本月 / 本周进度条、周数、纪念日倒计时 | ✅ 纯本地 |
| 天气 | 日出日落、空气质量、穿衣指数、明日提醒「明天有雨，带伞」 | 需免费 API |
| 信息 | 汇率 / 股价、RSS 头条、每日一句（点击刷新） | 需免费 API |
| 外观 | 多主题（浅色纸感 / 深色玻璃 / 莫兰迪色）、透明背景 | ✅ |
