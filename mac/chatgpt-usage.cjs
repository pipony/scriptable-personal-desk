'use strict';
// 仅在 Mac 上运行。用 Codex 的 stdio 接口读取当前登录账号的额度。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const readline = require('node:readline');

const library = path.join(os.homedir(), 'Library');
const support = path.join(library, 'Application Support/Workbench');
const cli = path.join(support, 'node_modules/.bin/codex');
const documents = path.join(library, 'Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents');
const label = 'local.workbench.chatgpt';
const plist = path.join(library, 'LaunchAgents', label + '.plist');

function snapshot(result, now = Date.now()) {
  const bucket = result.rateLimitsByLimitId?.codex || result.rateLimits;
  if (!bucket || (bucket.limitId && bucket.limitId !== 'codex')) throw Error('没有主额度数据');
  if (bucket.planType && bucket.planType !== 'plus') throw Error('当前登录的不是 Plus 账号');
  // 只复制小组件使用的字段，不将原始响应、账户或登录信息写进 iCloud。
  const data = { updatedAt: now };
  for (const win of [bucket.primary, bucket.secondary]) {
    if (!win || !Number.isFinite(win.usedPercent) || win.usedPercent < 0 || win.usedPercent > 100) continue;
    const key = win.windowDurationMins === 300 ? 'five' : win.windowDurationMins === 10080 ? 'week' : null;
    if (key) data[key] = { used: win.usedPercent, resetAt: Number.isFinite(win.resetsAt) ? win.resetsAt * 1000 : null };
  }
  if (!data.five && !data.week) throw Error('没有 5 小时或每周额度数据');
  return data;
}

function readLimits() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, 'app-server'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const timeout = setTimeout(() => { child.kill(); reject(Error('查询额度超时')); }, 25000);
    child.on('error', reject);
    child.on('close', () => { clearTimeout(timeout); reject(Error('Codex 未返回额度')); });
    child.stdin.on('error', reject);
    const send = msg => child.stdin.write(JSON.stringify(msg) + '\n');
    readline.createInterface({ input: child.stdout }).on('line', line => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id !== 1 && msg.id !== 2) return;
      if (msg.error) {
        child.stdin.end();
        reject(Error('查询失败，请检查网络和 Codex 的 ChatGPT 登录状态'));
      } else if (msg.id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'account/rateLimits/read' });
      } else {
        child.stdin.end();
        resolve(msg.result);
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'workbench_widget', version: '1.0' } } });
  });
}

// 保留 iCloud 文件标识，不反复删除再创建。较短的 JSON 用空格覆盖旧尾部，
// 这样一次写入即可完成更新，也不会在截断文件时出现短暂的空文件。
function writeSnapshot(target, data) {
  const fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  try {
    const previousSize = fs.fstatSync(fd).size;
    const bytes = Buffer.from(JSON.stringify(data));
    const output = Buffer.alloc(Math.max(bytes.length, Math.min(previousSize, 4096)), 32);
    bytes.copy(output);
    fs.writeFileSync(fd, output);
    if (previousSize > output.length) fs.ftruncateSync(fd, output.length);
  } finally { fs.closeSync(fd); }
}

async function sync() {
  if (!fs.existsSync(documents)) throw Error('未找到 Scriptable iCloud 容器');
  if (!fs.existsSync(cli)) throw Error('请先运行 node mac/chatgpt-usage.cjs install');
  const data = snapshot(await readLimits());
  const dir = path.join(documents, 'workbench');
  fs.mkdirSync(dir, { recursive: true });
  writeSnapshot(path.join(dir, 'chatgpt-plus.json'), data);
  console.log('已同步 ChatGPT Plus 额度', new Date(data.updatedAt).toLocaleString());
}

async function main(cmd) {
  if (!cmd) return sync();
  const domain = 'gui/' + process.getuid();
  const service = domain + '/' + label;
  const launch = (...args) => execFileSync('/bin/launchctl', args, { stdio: 'pipe' });
  if (!['install', 'uninstall'].includes(cmd)) throw Error('用法：node mac/chatgpt-usage.cjs [install|uninstall]');
  const script = path.join(support, 'chatgpt-usage.cjs');
  if (cmd === 'install') {
    if (!fs.existsSync(cli)) {
      execFileSync('npm', ['install', '--prefix', support, '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', '@openai/codex@0.180.0'], { stdio: 'inherit' });
    }
    await sync(); // 先验证登录及 iCloud 写入，成功后再启用定时任务
  }
  let loaded = false;
  try { launch('print', service); loaded = true; } catch { /* 尚未加载 */ }
  if (loaded) launch('bootout', service);
  if (cmd === 'uninstall') {
    fs.rmSync(plist, { force: true });
    fs.rmSync(script, { force: true });
    console.log('已停用 ChatGPT Plus 额度同步');
    return;
  }
  fs.copyFileSync(__filename, script);
  fs.mkdirSync(path.dirname(plist), { recursive: true });
  // 保留 Homebrew 的稳定路径，避免升级 Node 后版本目录失效。
  const node = execFileSync('/usr/bin/which', ['node'], { encoding: 'utf8' }).trim();
  const config = {
    Label: label, ProgramArguments: [node, script],
    EnvironmentVariables: { PATH: path.dirname(node) + ':/usr/bin:/bin:/usr/sbin:/sbin' },
    RunAtLoad: true, StartInterval: 900, ProcessType: 'Background',
  };
  execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', plist, '-'], { input: JSON.stringify(config) });
  launch('bootstrap', domain, plist);
  console.log('已启用，每 15 分钟同步一次');
}

module.exports = { snapshot, writeSnapshot };
if (require.main === module) main(process.argv[2]).catch(err => { console.error(err.message); process.exitCode = 1; });
