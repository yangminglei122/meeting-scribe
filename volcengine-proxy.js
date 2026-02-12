#!/usr/bin/env node

/**
 * 豆包语音 WebSocket 代理服务
 * 
 * 用途：解决浏览器 WebSocket 不支持自定义 HTTP Header 的问题
 * 
 * 使用方法：
 * 1. 安装依赖: npm install ws
 * 2. 启动服务: node volcengine-proxy.js --port 3000 --appid YOUR_APPID --token YOUR_TOKEN
 * 3. 在 Obsidian 插件中配置代理地址: ws://localhost:3000/ws?appid=YOUR_APPID&token=YOUR_TOKEN
 */

const http = require('http');
const https = require('https');
const WebSocket = require('ws');
const url = require('url');
const path = require('path');

// 命令行参数解析
function parseArgs() {
  const args = {
    port: parseInt(process.env.PORT || '3000'),
    appid: process.env.APPID || '',
    token: process.env.TOKEN || '',
    verbose: process.env.VERBOSE === 'true'
  };

  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === '--port' && i + 1 < process.argv.length) {
      args.port = parseInt(process.argv[++i]);
    } else if (arg === '--appid' && i + 1 < process.argv.length) {
      args.appid = process.argv[++i];
    } else if (arg === '--token' && i + 1 < process.argv.length) {
      args.token = process.argv[++i];
    } else if (arg === '--verbose') {
      args.verbose = true;
    } else if (arg.startsWith('--')) {
      const [key, value] = arg.slice(2).split('=');
      if (key && value) args[key] = value;
    }
  }

  return args;
}

const config = parseArgs();

console.log('='.repeat(50));
console.log('豆包语音 WebSocket 代理服务');
console.log('='.repeat(50));
console.log(`端口: ${config.port}`);
console.log(`Verbose: ${config.verbose}`);
console.log('');

// 日志辅助函数 - 增强版通信追踪
function log(clientId, message, type = 'info') {
  const timestamp = new Date().toISOString().substring(11, 23); // HH:mm:ss.sss
  const time = `[\u001B[90m${timestamp}\u001B[0m]`;
  const id = `[\u001B[36m${clientId}\u001B[0m]`;
  
  let coloredMsg = message;
  if (message.startsWith('🚀')) {
    coloredMsg = `\u001B[32m${message}\u001B[0m`; // 绿色 - 连接
  } else if (message.startsWith('✅')) {
    coloredMsg = `\u001B[32m${message}\u001B[0m`; // 绿色 - 成功
  } else if (message.startsWith('📤')) {
    coloredMsg = `\u001B[33m${message}\u001B[0m`; // 黄色 - 发送到服务器
  } else if (message.startsWith('📥')) {
    coloredMsg = `\u001B[35m${message}\u001B[0m`; // 紫色 - 收到消息
  } else if (message.startsWith('❌')) {
    coloredMsg = `\u001B[31m${message}\u001B[0m`; // 红色 - 错误
  } else if (message.startsWith('⚠️')) {
    coloredMsg = `\u001B[33m${message}\u001B[0m`; // 黄色 - 警告
  } else if (message.startsWith('🔌')) {
    coloredMsg = `\u001B[90m${message}\u001B[0m`; // 灰色 - 断开
  } else if (message.startsWith('📦')) {
    coloredMsg = `\u001B[36m${message}\u001B[0m`; // 青色 - 二进制
  } else if (message.startsWith('🌐')) {
    coloredMsg = `\u001B[34m${message}\u001B[0m`; // 蓝色 - 网络
  } else if (message.startsWith('📄')) {
    coloredMsg = `\u001B[37m${message}\u001B[0m`; // 白色 - 文本
  }
  
  console.log(`${time} ${id} ${coloredMsg}`);
}

// 通信统计
const stats = {
  totalConnections: 0,
  totalMessages: 0
};

// 创建 HTTP 服务器
const server = http.createServer((req, res) => {
  // 健康检查端点
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
    return;
  }

  // 返回帮助信息
  if (req.url === '/' || req.url === '/help') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`
<!DOCTYPE html>
<html>
<head><title>豆包语音 WebSocket 代理</title></head>
<body>
<h1>豆包语音 WebSocket 代理服务</h1>
<h2>使用方法</h2>
<p>在浏览器中连接:</p>
<pre>ws://localhost:${config.port}/ws?appid=YOUR_APPID&amp;token=YOUR_ACCESS_TOKEN</pre>
<h2>环境变量配置</h2>
<pre>
PORT=3000
APPID=your_appid
TOKEN=your_access_token
VERBOSE=true
</pre>
<h2>启动命令示例</h2>
<pre>
PORT=3000 APPID=1740012420 TOKEN=your_token node volcengine-proxy.js
</pre>
</body>
</html>
    `);
    return;
  }

  // WebSocket 升级请求
  if (req.url?.startsWith('/ws')) {
    handleWebSocket(req, res);
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

// WebSocket 连接处理
function handleWebSocket(req, res) {
  const clientId = `Client-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  
  // 解析查询参数
  const parsedUrl = url.parse(req.url, true);
  const query = parsedUrl.query;
  
  // 获取配置（优先使用查询参数，其次使用环境变量）
  const appid = query.appid || config.appid;
  const token = query.token || config.token;

  if (!appid || !token) {
    log(clientId, '缺少 appid 或 token 参数');
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing appid or token' }));
    return;
  }

  log(clientId, `WebSocket 连接请求, appid: ${appid.substring(0, 4)}***, token: ${token.substring(0, 4)}***`);

  // 升级到 WebSocket
  log(clientId, `🔄 正在处理 WebSocket upgrade 请求...`);
  
  wss.handleUpgrade(req, req.socket, Buffer.alloc(0), (ws) => {
    log(clientId, `✅ handleUpgrade 回调已触发`);
    
    // 检查连接状态 - 如果 readyState=1，说明已经建立
    if (ws.readyState === 1) {
      log(clientId, `📊 浏览器 WebSocket 已建立 (readyState=1)`);
    }
    
    wss.emit('connection', ws, req, clientId, appid, token);
    
    // 如果 readyState 已经是 1，设置一个定时器来检查是否有消息
    if (ws.readyState === 1) {
      setTimeout(() => {
        log(clientId, `🔍 2秒后检查: readyState=${ws.readyState}, messages=${ws._eventsCount || 'N/A'}`);
      }, 2000);
    }
  });

  // 处理 upgrade 错误
  req.socket.on('error', (err) => {
    log(clientId, `❌ Socket 错误 during upgrade: ${err.message}`);
  });
}

// WebSocket 服务器
const wss = new WebSocket.Server({ noServer: true });

// 存储活动的连接
const connections = new Map();

wss.on('connection', (ws, req, clientId, appid, token) => {
  stats.totalConnections++;
  const connNum = stats.totalConnections;
  log(clientId, `🆕 连接 #${connNum}: 浏览器 WebSocket 已连接`);

  // 创建到火山引擎的 WebSocket 连接
  const targetUrl = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async';
  
  log(clientId, `🚀 连接到火山引擎: ${targetUrl}`);

  // 火山引擎需要的 HTTP Header
  const headers = {
    'X-Api-Resource-Id': 'volc.bigasr.sauc.duration',
    'X-Api-Request-Id': generateReqId(),
    'X-Api-Access-Key': token,
    'X-Api-App-Key': appid
  };

  // 始终记录请求头
  log(clientId, `📤 发送到火山引擎的 HTTP Header:`);
  log(clientId, `   X-Api-Resource-Id: ${headers['X-Api-Resource-Id']}`);
  log(clientId, `   X-Api-Request-Id: ${headers['X-Api-Request-Id']}`);
  log(clientId, `   X-Api-Access-Key: ${headers['X-Api-Access-Key'].substring(0, 8)}...`);
  log(clientId, `   X-Api-App-Key: ${headers['X-Api-App-Key']}`);

  // 解析目标 URL
  const targetUrlParsed = url.parse(targetUrl);
  const isSecure = targetUrlParsed.protocol === 'wss:';
  const port = targetUrlParsed.port || (isSecure ? 443 : 80);
  const hostname = targetUrlParsed.hostname;

  log(clientId, `🌐 目标地址: ${hostname}:${port}`);

  // 建立到火山引擎的连接
  const targetWs = new WebSocket(targetUrl, {
    headers: headers
  });

  let targetConnected = false;
  let browserConnected = true;
  let messageCount = { browserToServer: 0, serverToBrowser: 0 };
  let lastBrowserMessageTime = Date.now();
  
  // 消息缓冲队列 - 用于火山引擎连接建立前收到的消息
  const pendingMessages = [];
  
  // 记录浏览器 WebSocket 初始状态
  log(clientId, `📊 浏览器 WebSocket 初始状态: readyState=${ws.readyState} (0=CONNECTING, 1=OPEN, 2=CLOSING, 3=CLOSED)`);
  
  // 辅助函数：转发消息到火山引擎
  const forwardToTarget = (msg, isBinary) => {
    const size = msg.length;
    messageCount.browserToServer++;
    log(clientId, `📤 [${messageCount.browserToServer}] 转发到火山引擎: ${isBinary ? '📦 二进制 ' + size + ' bytes' : '📄 文本 ' + size + ' bytes'}`);
    
    if (isBinary && config.verbose) {
      const preview = msg.slice(0, Math.min(16, msg.length));
      const hex = Buffer.from(preview).toString('hex').match(/.{1,2}/g).join(' ');
      log(clientId, `   二进制预览: ${hex}`);
    }
    
    if (targetWs.readyState === WebSocket.OPEN) {
      targetWs.send(msg);
    } else {
      log(clientId, '⚠️ 火山引擎连接已关闭，无法转发');
    }
  };
  
  // 浏览器 WebSocket 状态变化追踪
  ws.on('open', () => {
    log(clientId, `✅ 浏览器 WebSocket 已打开 (ws.onopen), readyState=${ws.readyState}`);
  });
  
  ws.on('close', () => {
    log(clientId, `🔌 浏览器 WebSocket 已关闭 (ws.onclose), readyState=${ws.readyState}`);
  });

  ws.on('error', (err) => {
    log(clientId, `❌ 浏览器 WebSocket 错误 (ws.onerror): ${err.message || err}`);
  });

  ws.on('ping', (data) => {
    log(clientId, `🏓 收到浏览器 ping: ${data.toString('hex')}`);
  });

  ws.on('pong', (data) => {
    log(clientId, `🏓 收到浏览器 pong: ${data.toString('hex')}`);
  });

  // 状态轮询
  const statePoll = setInterval(() => {
    if (!browserConnected) {
      clearInterval(statePoll);
      return;
    }
    if (ws.readyState !== 1) {
      log(clientId, `⚠️ 浏览器状态异常: readyState=${ws.readyState}`);
    }
  }, 2000);

  // 超时检测 - 如果 5 秒内没有收到浏览器消息，警告
  const timeoutCheck = setInterval(() => {
    if (!browserConnected) {
      clearInterval(timeoutCheck);
      clearInterval(statePoll);
      return;
    }
    const elapsed = (Date.now() - lastBrowserMessageTime) / 1000;
    if (elapsed > 5 && messageCount.browserToServer === 0 && targetConnected) {
      log(clientId, `⚠️ 警告: 连接已建立 ${elapsed.toFixed(1)}秒，但未收到浏览器消息`);
      log(clientId, `   浏览器状态: readyState=${ws.readyState}, 火山引擎: ${targetConnected ? '已连接' : '未连接'}`);
    }
  }, 1000);

  // 浏览器消息 → 火山引擎
  ws.on('message', (message, isBinary) => {
    lastBrowserMessageTime = Date.now();  // 更新最后消息时间
    
    log(clientId, `📥 收到浏览器消息: ${isBinary ? '📦 ' + message.length + ' bytes' : '📄 文本'}`);
    
    if (!targetConnected) {
      log(clientId, `⚠️ 火山引擎未连接，消息缓冲中... (队列长度: ${pendingMessages.length})`);
      // 缓冲消息
      pendingMessages.push({ message, isBinary, timestamp: Date.now() });
      return;
    }
    
    // 直接转发消息
    forwardToTarget(message, isBinary);
  });

  ws.on('close', () => {
    browserConnected = false;
    clearInterval(timeoutCheck);  // 清除超时检测
    log(clientId, `🔌 浏览器 WebSocket 已关闭 (共转发: ${messageCount.browserToServer} 消息到服务器, ${messageCount.serverToBrowser} 消息到浏览器)`);
    if (targetWs.readyState === WebSocket.OPEN) {
      targetWs.close();
    }
    connections.delete(clientId);
  });

  ws.on('error', (err) => {
    log(clientId, `❌ 浏览器 WebSocket 错误: ${err.message || err}`);
  });

  ws.on('unexpected-response', (req, res) => {
    log(clientId, `❌ 浏览器 WebSocket 意外响应: ${res.statusCode} ${res.statusMessage}`);
  });

  // 火山引擎消息 → 浏览器
  targetWs.on('open', () => {
    targetConnected = true;
    log(clientId, '✅ ✅ ✅ 火山引擎 WebSocket 连接成功建立!');
    
    // 转发所有缓冲的消息
    if (pendingMessages.length > 0) {
      log(clientId, `🔄 开始转发 ${pendingMessages.length} 条缓冲消息...`);
      while (pendingMessages.length > 0) {
        const pending = pendingMessages.shift();
        if (pending) {
          forwardToTarget(pending.message, pending.isBinary);
        }
      }
      log(clientId, `✅ 缓冲消息转发完成`);
    }
    
    connections.set(clientId, { browser: ws, target: targetWs, appid, token });
  });

  targetWs.on('message', (message, isBinary) => {
    messageCount.serverToBrowser++;
    
    const size = message.length;
    log(clientId, `📥 [${messageCount.serverToBrowser}] 收到火山引擎消息: ${isBinary ? '📦 二进制 ' + size + ' bytes' : '📄 文本 ' + size + ' bytes'}`);
    
    // 打印火山引擎响应的前200字符
    if (!isBinary) {
      const text = message.toString().substring(0, 200);
      log(clientId, `   内容预览: ${text}`);
    } else if (config.verbose) {
      // 二进制消息，打印预览
      const preview = message.slice(0, Math.min(32, message.length));
      const hex = Buffer.from(preview).toString('hex').match(/.{1,2}/g).join(' ');
      log(clientId, `   二进制预览: ${hex}... (共 ${size} bytes)`);
    }
    
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(message);
    }
  });

  targetWs.on('close', (code, reason) => {
    log(clientId, `🔌 火山引擎 WebSocket 已关闭: ${code} ${reason} (总共收发了 ${messageCount.browserToServer}/${messageCount.serverToBrowser} 消息)`);
    targetConnected = false;
    
    if (browserConnected) {
      // 确保 code 是有效的 WebSocket 关闭码 (1000-4999)
      let closeCode = 1000; // 默认正常关闭
      if (typeof code === 'number' && code >= 1000 && code <= 4999) {
        closeCode = code;
      }
      try {
        ws.close(closeCode, typeof reason === 'string' ? reason : 'Connection closed');
      } catch (e) {
        log(clientId, `⚠️ 关闭浏览器连接失败: ${e.message}`);
      }
    }
    connections.delete(clientId);
  });

  targetWs.on('error', (err) => {
    log(clientId, `❌ 火山引擎 WebSocket 错误: ${err.message}`);
    if (browserConnected) {
      ws.close(1011, 'Target connection error');
    }
  });
});

// 生成请求 ID
function generateReqId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// 启动服务器
server.listen(config.port, () => {
  stats.totalConnections = 0;
  console.log('');
  console.log('='.repeat(60));
  console.log('🚀 豆包语音 WebSocket 代理服务 - 通信追踪模式');
  console.log('='.repeat(60));
  console.log(`✅ 代理服务已启动`);
  console.log(`   WebSocket 端点: ws://localhost:${config.port}/ws?appid=YOUR_APPID&token=YOUR_TOKEN`);
  console.log(`   健康检查: http://localhost:${config.port}/health`);
  console.log(`   帮助文档: http://localhost:${config.port}/help`);
  console.log('');
  console.log('📡 通信追踪说明:');
  console.log('   📤 黄色 = 浏览器 → 火山引擎');
  console.log('   📥 紫色 = 火山引擎 → 浏览器');
  console.log('   ✅ 绿色 = 连接成功');
  console.log('   ❌ 红色 = 错误');
  console.log('='.repeat(60));
  console.log('');
  console.log('⏳ 等待浏览器连接...');
});

// 优雅关闭
process.on('SIGINT', () => {
  console.log('\n正在关闭服务...');
  
  // 关闭所有连接
  for (const [clientId, conn] of connections) {
    log(clientId, '关闭连接');
    try {
      conn.browser.close(1001, 'Server shutting down');
      conn.target.close(1001, 'Server shutting down');
    } catch (e) {}
  }
  
  server.close(() => {
    console.log('服务已关闭');
    process.exit(0);
  });
});
