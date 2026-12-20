/**
 * 启动/配置加载时校验本地敏感配置 server/config.local.js（JS 配置，未跟踪、不入库）。
 *
 * - 配置文件不存在：从 config.js.default 复制（无模板则生成最小骨架），再走补全。
 * - 缺失/空/占位的必需 key：
 *   若能安全精确插入（缺失的是整个顶层键，在 module.exports 对象末尾插入）则自动补占位；
 *   否则（嵌套缺失/已有占位值）退化为报错并打印缺失键清单与示例片段，绝不改动文件。
 * - 补写/退化后均打印清单并 throw（绝不拿占位值运行）。无缺失则正常继续。
 * - 已有非空值绝不覆盖；幂等：重复启动不重复改写已有占位。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PLACEHOLDER_RE = /^<[\s\S]*>$/;
const EXAMPLE_PREFIX_RE = /^(change-me|replace_with|your_|请填写)/i;
// config.js.default 中 dtRobot 的示例占位串
const KNOWN_EXAMPLE_PLACEHOLDERS = new Set(['token', 'secret']);

function isUnfilled(v) {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t === '') return true;
    if (PLACEHOLDER_RE.test(t)) return true;
    if (EXAMPLE_PREFIX_RE.test(t)) return true;
    return false;
  }
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}
const ph = (use) => `<请填写:${use}>`;

/**
 * 校验必需 key，返回：
 * - absentTop: 整个缺失的顶层键 -> 待插入子树（可安全精确插入）
 * - otherMissing: 嵌套缺失/占位的 key 路径列表（无法安全插入，需退化）
 */
function validate(cfg) {
  const absentTop = {};
  const otherMissing = [];

  // server
  if (cfg.server === undefined) {
    absentTop.server = { host: ph('服务监听 host'), port: 8002 };
  } else {
    if (isUnfilled(cfg.server.host)) otherMissing.push('server.host');
    if (isUnfilled(cfg.server.port)) otherMissing.push('server.port');
  }

  // appKeys（非空数组，元素非占位）
  if (cfg.appKeys === undefined) {
    absentTop.appKeys = [ph('会话签名密钥')];
  } else if (!Array.isArray(cfg.appKeys) || cfg.appKeys.length === 0 ||
             cfg.appKeys.some((k) => isUnfilled(k))) {
    otherMissing.push('appKeys');
  }

  // mysql（Record，校验每个实例 host/username/password；database 由 db.js 按名注入）
  if (cfg.mysql === undefined) {
    absentTop.mysql = {
      arku: { host: ph('MySQL host'), port: 3306, username: ph('MySQL 用户名'), password: ph('MySQL 密码'), showSql: false },
    };
  } else if (typeof cfg.mysql !== 'object' || Object.keys(cfg.mysql).length === 0) {
    otherMissing.push('mysql');
  } else {
    for (const name of Object.keys(cfg.mysql)) {
      const e = cfg.mysql[name];
      if (!e || typeof e !== 'object') { otherMissing.push(`mysql.${name}`); continue; }
      for (const f of ['host', 'username', 'password']) {
        if (isUnfilled(e[f])) otherMissing.push(`mysql.${name}.${f}`);
      }
    }
  }

  // dtRobot
  if (cfg.dtRobot === undefined) {
    absentTop.dtRobot = { token: ph('钉钉机器人 token'), secret: ph('钉钉机器人 secret') };
  } else {
    for (const f of ['token', 'secret']) {
      if (isUnfilled(cfg.dtRobot[f]) || KNOWN_EXAMPLE_PLACEHOLDERS.has(String(cfg.dtRobot[f]).trim())) otherMissing.push(`dtRobot.${f}`);
    }
  }

  // chanify（enable 为 true 时 uri 必填）
  if (cfg.chanify === undefined) {
    absentTop.chanify = { enable: false, uri: '' };
  } else if (cfg.chanify.enable === true && isUnfilled(cfg.chanify.uri)) {
    otherMissing.push('chanify.uri');
  }

  return { absentTop, otherMissing };
}

/** 定位 module.exports = { ... } 顶层对象的起止（跳过字符串/注释，按花括号深度匹配）。 */
function findObjectRange(text) {
  const m = text.match(/module\.exports\s*=\s*/);
  if (!m) return null;
  let i = m.index + m[0].length;
  const skipTrivia = () => {
    while (i < text.length) {
      if (/\s/.test(text[i])) { i++; continue; }
      if (text[i] === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
      if (text[i] === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
      break;
    }
  };
  skipTrivia();
  if (text[i] !== '{') return null;
  const start = i;
  let depth = 0;
  i++;
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; i++;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { if (depth === 0) return { start, close: i }; depth--; }
    i++;
  }
  return null;
}

function serializeEntry(key, subtree) {
  const json = JSON.stringify(subtree, null, 2)
    .split('\n')
    .map((line, idx) => (idx === 0 ? line : '  ' + line))
    .join('\n');
  return `  ${key}: ${json}`;
}

/** 尝试在 module.exports 对象末尾精确插入缺失顶层键；成功返回 true，失败/不安全返回 false。 */
function tryInsert(localPath, absentTop) {
  const text = fs.readFileSync(localPath, 'utf8');
  const range = findObjectRange(text);
  if (!range) return false;
  const before = text.slice(0, range.close).replace(/\s+$/, '');
  const after = text.slice(range.close);
  const lastChar = before[before.length - 1];
  const needsComma = lastChar !== '{' && lastChar !== ',';
  const entries = Object.keys(absentTop).map((k) => serializeEntry(k, absentTop[k])).join(',\n');
  const newText = before + (needsComma ? ',' : '') + '\n' + entries + '\n' + after;

  // 写入临时文件并用 node --check 校验语法，确保不破坏原文件
  const tmpPath = localPath + '.tmp-check.js';
  try {
    fs.writeFileSync(tmpPath, newText, 'utf8');
    const r = spawnSync(process.execPath, ['--check', tmpPath], { encoding: 'utf8' });
    if (r.status !== 0) return false;
    fs.writeFileSync(localPath, newText, 'utf8');
    return true;
  } catch (e) {
    return false;
  } finally {
    try { fs.unlinkSync(tmpPath); } catch (e) { /* ignore */ }
  }
}

function buildSnippet(absentTop, otherMissing) {
  const lines = [];
  for (const k of Object.keys(absentTop)) lines.push(serializeEntry(k, absentTop[k]) + ',');
  for (const p of otherMissing) lines.push(`  // ${p}: 请填写真实值`);
  return lines.join('\n');
}

/**
 * 加载并校验本地 JS 配置。缺失时自动补占位（可安全插入时）或退化报错，随后 throw。
 * 无缺失则返回配置对象。
 */
function ensureLocalJsConfig(localPath, defaultPath) {
  if (!fs.existsSync(localPath)) {
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    if (fs.existsSync(defaultPath)) {
      fs.copyFileSync(defaultPath, localPath);
    } else {
      fs.writeFileSync(localPath, 'module.exports = {\n  server: { host: ' + JSON.stringify(ph('服务监听 host')) + ', port: 8002 },\n  appKeys: [' + JSON.stringify(ph('会话签名密钥')) + '],\n  mysql: {},\n  dtRobot: { token: ' + JSON.stringify(ph('钉钉机器人 token')) + ', secret: ' + JSON.stringify(ph('钉钉机器人 secret')) + ' },\n  chanify: { enable: false, uri: \'\' }\n};\n', 'utf8');
    }
  }

  const cfg = require(localPath);
  const { absentTop, otherMissing } = validate(cfg);
  const absentKeys = Object.keys(absentTop);

  if (absentKeys.length === 0 && otherMissing.length === 0) {
    return cfg; // 配置完整，正常继续（零写入）
  }

  const allMissing = absentKeys.concat(otherMissing);
  let inserted = false;
  // 仅当所有缺失都是「整个顶层键缺失」时才安全精确插入；否则退化
  if (otherMissing.length === 0 && absentKeys.length > 0) {
    inserted = tryInsert(localPath, absentTop);
  }

  const snippet = buildSnippet(absentTop, otherMissing);
  const list = allMissing.map((k) => `  - ${k}`).join('\n');
  const head = inserted
    ? `已自动补全以下占位 key，请编辑 ${localPath} 填写后重启：`
    : `以下必需 key 缺失/为空/占位，无法安全自动插入，请手动编辑 ${localPath} 填写后重启：`;
  const msg = `${head}\n${list}\n示例片段（合并进 module.exports 对象）：\n${snippet}`;
  console.error(msg);
  throw new Error(msg);
}

module.exports = { ensureLocalJsConfig, isUnfilled, validate, findObjectRange };