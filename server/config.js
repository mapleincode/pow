/**
 * @Author: maple
 * @Date: 2019-12-17 17:44:16
 * @LastEditors: maple
 * @LastEditTime: 2021-05-15 19:16:28
 */
// 真实凭据存放在未跟踪的本地配置 config.local.js 中（参考 config.js.default 模板）
const path = require('path');
const { ensureLocalJsConfig } = require('./config-guard');

const localPath = path.join(__dirname, 'config.local.js');
const defaultPath = path.join(__dirname, 'config.js.default');

// 启动时校验必需敏感 key：缺失自动补占位（可安全插入时）或退化报错，绝不拿占位值运行
module.exports = ensureLocalJsConfig(localPath, defaultPath);