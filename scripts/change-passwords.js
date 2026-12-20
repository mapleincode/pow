#!/usr/bin/env node
/**
 * change-passwords.js — pow 本地凭据轮换脚本（零依赖）
 *
 * 用法：
 *   npm run change-password                # 仅轮换「应用本地类」凭据（appKeys 会话密钥）
 *   npm run change-password -- --service   # 额外轮换「服务端/外部类」（MySQL 密码、钉钉机器人）——必须手动同步服务端！
 *   npm run change-password -- --dry-run   # 只预览将变更的键与新值摘要（打码），不写任何文件
 *   node scripts/change-passwords.js --record-only  # 不轮换，仅按当前配置重写 passwords.local.txt
 *
 * 配置文件：server/config.local.js（未跟踪，模板见 server/config.js.default；由 server/config.js 加载）
 * 写入方式：对 .js 配置做精确正则替换对应键值，不改动其余内容。
 * 凭据记录：passwords.local.txt（已 gitignore，勿提交勿外传）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'server', 'config.local.js');
const TXT_PATH = path.join(ROOT, 'passwords.local.txt');

const hex64 = () => crypto.randomBytes(32).toString('hex');
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function alnum(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += ALNUM[crypto.randomInt(ALNUM.length)];
  return s;
}
const mask = (v) => {
  const s = String(v);
  if (s.length <= 8) return '****';
  return s.slice(0, 4) + '****' + s.slice(-4);
};

// ---------- 凭据清单 ----------
// category: local = 应用本地类; service = 服务端/外部类
// regex: 用于在 config.local.js 文本中精确替换对应键值（必须恰好匹配 1 处）
function collect(cfg) {
  const records = [];

  const appKeys = Array.isArray(cfg.appKeys) ? cfg.appKeys : null;
  records.push({
    id: 'appKeys',
    location: 'server/config.local.js -> appKeys（数组）',
    purpose: 'Koa 会话签名密钥（koa-session keys）',
    category: 'local',
    note: '轮换后所有现有会话失效，用户需重新登录',
    value: appKeys ? appKeys.map((k, i) => `[${i}] ${k}`).join('；') : '未设置',
    rotatable: !!appKeys,
    gen: () => appKeys.map(() => hex64()),
    regex: /(appKeys\s*:\s*\[)[^\]]*(\])/,
    replacement: (nv) => `$1${nv.map((k) => `'${k}'`).join(', ')}$2`,
    display: (nv) => nv.join(', '),
  });

  const mysql = (cfg.mysql || {}).arku || {};
  records.push({
    id: 'mysql.arku.password',
    location: 'server/config.local.js -> mysql.arku.password',
    purpose: `MySQL 库 arku 连接密码（账号 ${mysql.username}@${mysql.host}:${mysql.port}）`,
    category: 'service',
    note: '必须先在 MySQL 服务端修改该账号密码，应用才能连通',
    value: mysql.password === undefined ? '未设置' : String(mysql.password),
    rotatable: mysql.password !== undefined,
    gen: () => alnum(20),
    regex: /(\bpassword\s*:\s*)'[^']*'/,
    replacement: (nv) => `$1'${nv}'`,
  });

  const dt = cfg.dtRobot || {};
  records.push({
    id: 'dtRobot.token',
    location: 'server/config.local.js -> dtRobot.token',
    purpose: '钉钉机器人 Webhook access_token',
    category: 'service',
    note: '⚠ 由钉钉平台签发：必须在钉钉群重建/更新自定义机器人后回填真实 token，随机值无法发送消息',
    value: dt.token === undefined ? '未设置' : String(dt.token),
    rotatable: dt.token !== undefined,
    gen: () => hex64(),
    regex: /(\btoken\s*:\s*)'[^']*'/,
    replacement: (nv) => `$1'${nv}'`,
  });
  records.push({
    id: 'dtRobot.secret',
    location: 'server/config.local.js -> dtRobot.secret',
    purpose: '钉钉机器人加签 Secret（SEC 开头）',
    category: 'service',
    note: '⚠ 与 dtRobot.token 配套，必须同步钉钉机器人加签设置',
    value: dt.secret === undefined ? '未设置' : String(dt.secret),
    rotatable: dt.secret !== undefined,
    gen: () => 'SEC' + hex64(),
    regex: /(\bsecret\s*:\s*)'[^']*'/,
    replacement: (nv) => `$1'${nv}'`,
  });

  return records;
}

function buildTxt(cfg, records) {
  const lines = [];
  lines.push('============================================================');
  lines.push('本文件含敏感凭据，已被 gitignore，勿提交勿外传');
  lines.push('项目：pow');
  lines.push('生成时间：' + new Date().toISOString() + '（由 scripts/change-passwords.js 自动生成）');
  lines.push('本地配置：server/config.local.js（未跟踪，模板 server/config.js.default，由 server/config.js 加载）');
  lines.push('轮换命令：npm run change-password [-- --service] [-- --dry-run]');
  lines.push('============================================================');
  const sections = [
    ['local', '一、应用本地类（npm run change-password 默认自动轮换）'],
    ['service', '二、服务端/外部类（仅 --service 时轮换；轮换后必须手动同步服务端/外部平台，否则应用无法连通）'],
  ];
  let n = 0;
  for (const [cat, title] of sections) {
    lines.push('', '## ' + title, '');
    for (const r of records.filter((x) => x.category === cat)) {
      n++;
      lines.push(`[${n}] ${r.id}`);
      lines.push(`    当前值：${r.value}`);
      lines.push(`    用途：${r.purpose}`);
      lines.push(`    存放：${r.location}`);
      lines.push(`    类别：${cat === 'local' ? '应用本地' : '服务端/外部'}${r.rotatable === false ? '（不参与自动轮换）' : ''}`);
      if (r.note) lines.push(`    注意：${r.note}`);
      lines.push('');
    }
  }
  lines.push('## 三、外部同步要点速查');
  lines.push('- appKeys：会话签名密钥，轮换后现有会话全部失效。');
  lines.push('- mysql.arku.password：先在 MySQL 服务端（192.168.2.120）改密，再重启应用。');
  lines.push('- dtRobot：钉钉平台签发凭据，随机新值无效，必须到钉钉重建机器人后回填。');
  lines.push('- chanify.uri 为发送地址（URL 中不含密钥），非凭据，未列入。');
  lines.push('');
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const service = args.includes('--service');
  const dryRun = args.includes('--dry-run');
  const recordOnly = args.includes('--record-only');

  if (!fs.existsSync(CONFIG_PATH)) {
    console.error('[错误] 缺少本地配置 server/config.local.js。');
    console.error('请先复制模板：cp server/config.js.default server/config.local.js，填入真实值后再运行。');
    process.exit(1);
  }
  let cfg;
  try {
    cfg = require(CONFIG_PATH); // 纯数据模块（module.exports = {...}）
  } catch (e) {
    console.error('[错误] server/config.local.js 加载失败：' + e.message);
    process.exit(1);
  }

  const records = collect(cfg);
  const changes = [];
  for (const r of records) {
    if (!r.rotatable) continue;
    if (r.category === 'service' && !service) continue;
    changes.push({ r, nv: r.gen() });
  }

  if (recordOnly) {
    fs.writeFileSync(TXT_PATH, buildTxt(cfg, records), 'utf8');
    console.log(`[记录] 已按当前配置重写 passwords.local.txt（${records.length} 条凭据，未做任何轮换）。`);
    return;
  }

  console.log(`模式：${dryRun ? 'DRY-RUN（只预览，不写文件）' : '实际轮换'}；范围：${service ? '应用本地 + 服务端/外部' : '仅应用本地'}`);
  console.log('');
  if (!changes.length) {
    console.log('没有可轮换的凭据。');
    return;
  }
  for (const { r, nv } of changes) {
    console.log(`  [${r.category === 'local' ? '应用本地' : '服务端/外部'}] ${r.id}`);
    console.log(`      ${mask(r.value)}  ->  ${mask(r.display ? r.display(nv) : nv)}`);
  }
  console.log('');

  if (dryRun) {
    console.log(`共 ${changes.length} 项将变更。DRY-RUN 结束，未写入任何文件。`);
    if (service) printServiceWarning(changes);
    return;
  }

  // 精确正则替换写回 .js 配置，其余内容不动
  let text = fs.readFileSync(CONFIG_PATH, 'utf8');
  for (const { r, nv } of changes) {
    const matches = text.match(new RegExp(r.regex.source, 'g')) || [];
    if (matches.length !== 1) {
      console.error(`[错误] 键 ${r.id} 的正则在 config.local.js 中匹配到 ${matches.length} 处（要求恰好 1 处），为安全起见中止，未写入任何变更。`);
      process.exit(1);
    }
    text = text.replace(r.regex, r.replacement(nv));
  }
  fs.writeFileSync(CONFIG_PATH, text, 'utf8');

  delete require.cache[require.resolve(CONFIG_PATH)];
  const afterCfg = require(CONFIG_PATH);
  const after = collect(afterCfg);
  fs.writeFileSync(TXT_PATH, buildTxt(afterCfg, after), 'utf8');

  console.log(`[完成] 已轮换 ${changes.length} 项凭据，写回 server/config.local.js，并同步重写 passwords.local.txt（${after.length} 条记录）。`);
  console.log('请重启应用使新值生效。');
  if (service) printServiceWarning(changes);
  if (changes.some((c) => c.r.id === 'appKeys')) {
    console.log('提醒：appKeys 已变更，现有会话全部失效，需重新登录。');
  }
}

function printServiceWarning(changes) {
  const svc = changes.filter((c) => c.r.category === 'service');
  if (!svc.length) return;
  console.log('');
  console.log('############################################################');
  console.log('# ⚠⚠ 醒目警告：服务端/外部平台必须手动同步修改，应用才能连通！⚠⚠');
  console.log('############################################################');
  for (const { r } of svc) console.log('  - ' + r.id + '：' + r.note);
}

main();