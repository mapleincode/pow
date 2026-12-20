/**
 * @Author: maple
 * @Date: 2019-12-17 17:44:16
 * @LastEditors: maple
 * @LastEditTime: 2021-05-15 19:16:28
 */
// 真实凭据存放在未跟踪的本地配置 config.local.js 中（参考 config.js.default 模板）
const fs = require('fs');
const path = require('path');

const localPath = path.join(__dirname, 'config.local.js');

if (!fs.existsSync(localPath)) {
  throw new Error(
    `缺少本地配置 ${localPath}，请复制 server/config.js.default 为 server/config.local.js 并填入真实配置`
  );
}

module.exports = require(localPath);