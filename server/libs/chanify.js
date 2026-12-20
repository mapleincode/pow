/**
 * @Author: maple
 * @Date: 2021-04-07 10:15:58
 * @LastEditors: maple
 * @LastEditTime: 2021-05-15 19:16:18
 */
const config = require('../config');
const http = require('http');
const https = require('https');

// 使用 Node 内置 http/https 发送 JSON POST，替代已废弃的 request/request-promise
function postJson (uri, params) {
  return new Promise((resolve, reject) => {
    const url = new URL(uri);
    const payload = JSON.stringify(params);
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'http:' ? 80 : 443),
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(data);
        } else {
          reject(new Error(`chanify 请求失败: ${res.statusCode} ${data}`));
        }
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function sendNotice (token, text, title, options = {}) {
  if (!config.chanify.enable) {
    return;
  }
  const params = {
    token: token,
    text: text,
    title: title + '\n' + text.replace(':\n', ': '),
    sound: 1,
    priority: 10,
    ...options
  };
  await postJson(config.chanify.uri, params);
}

exports.sendNotice = sendNotice;