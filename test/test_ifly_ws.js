#!/usr/bin/env node
const tls = require('tls');
const net = require('net');
const crypto = require('crypto');

function parseArgs() {
  const res = {};
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (!a) continue;
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      res[k] = v === undefined ? true : v;
    }
  }
  return res;
}

const args = parseArgs();
const APPID = args.appid || args.appId || process.env.APPID || 'c9f01976';
const APIKEY = args.apikey || args.accessKeyId || args.accesskeyid || process.env.APIKEY || '5379d37670f7a91a2bfb6ad54e5f9b5e';
const APISECRET = args.apisecret || args.accessKeySecret || args.accesskeysecret || process.env.APISECRET || 'NDk3ODVlMjhmODhhYzE1YWY5NjQzMDZm';
const TARGET_URL = args.url || process.env.URL || 'wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1';
const AUTH = args.auth || 'none'; // none | header | query
const SIGN = args.sign || args.signature || 'none'; // none | hmac
const SIGALGO = (args.sigalgo || 'sha256').toLowerCase(); // sha1 | sha256
const SIGFORMAT = (args.sigformat || 'base64').toLowerCase(); // base64 | hex
const AUDIO_FRAME_SIZE = Number(args.framesize || 1280);
const FRAME_INTERVAL_MS = Number(args.frameinterval || 40);
const AUDIO_PATH = args.audio || args.file || null;
const fs = require('fs');

function makeSignature(ts) {
  if (SIGN !== 'hmac') return null;
  const msg = `${APPID}${ts}`;
  const h = crypto.createHmac(SIGALGO, APISECRET).update(msg).digest();
  return SIGFORMAT === 'hex' ? h.toString('hex') : h.toString('base64');
}

function buildUrl() {
  // Special-case: 支持按讯飞示例的签名流程（HMAC-SHA1、Base64），参数名与排序严格一致
  if (SIGN === 'xfy') {
    const FIXED_PARAMS = {
      audio_encode: 'pcm_s16le',
      lang: 'autodialect',
      samplerate: '16000'
    };
    function getUtcTime() {
      const d = new Date();
      // convert to Beijing time (+8)
      const utc = new Date(d.getTime() + (d.getTimezoneOffset() * 60000));
      const bj = new Date(utc.getTime() + 8 * 3600000);
      const YYYY = bj.getFullYear();
      const MM = String(bj.getMonth() + 1).padStart(2, '0');
      const DD = String(bj.getDate()).padStart(2, '0');
      const hh = String(bj.getHours()).padStart(2, '0');
      const mm = String(bj.getMinutes()).padStart(2, '0');
      const ss = String(bj.getSeconds()).padStart(2, '0');
      const tz = '+0800';
      return `${YYYY}-${MM}-${DD}T${hh}:${mm}:${ss}${tz}`;
    }

    const authParams = Object.assign({}, FIXED_PARAMS, {
      accessKeyId: APIKEY,
      appId: APPID,
      uuid: (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : crypto.randomBytes(16).toString('hex')),
      utc: getUtcTime()
    });

    // 过滤空值并按字典序排序
    const kvs = Object.keys(authParams).filter(k => authParams[k] !== undefined && String(authParams[k]).trim() !== '').sort();
    const baseStr = kvs.map(k => `${encodeURIComponent(k)}=${encodeURIComponent(String(authParams[k]))}`).join('&');
    const sig = crypto.createHmac('sha1', APISECRET).update(baseStr).digest('base64');
    authParams.signature = sig;

    // 构造查询字符串（保持字典序）
    const qs = Object.keys(authParams).filter(k => authParams[k] !== undefined).sort().map(k => `${encodeURIComponent(k)}=${encodeURIComponent(String(authParams[k]))}`).join('&');
    return `${TARGET_URL}?${qs}`;
  }

  const u = new URL(TARGET_URL);
  if (AUTH === 'query' || SIGN === 'hmac') {
    const ts = Math.floor(Date.now() / 1000).toString();
    u.searchParams.set('appid', APPID);
    u.searchParams.set('apikey', APIKEY);
    u.searchParams.set('ts', ts);
    if (SIGN === 'hmac') {
      const sig = makeSignature(ts);
      u.searchParams.set('signature', sig);
      u.searchParams.set('sigalgo', SIGALGO);
      u.searchParams.set('sigfmt', SIGFORMAT);
    }
  }
  return u.toString();
}

const finalUrl = buildUrl();
console.log('Connecting to', finalUrl, 'auth=', AUTH, 'sign=', SIGN);

function createWsClient(urlStr, opts = {}) {
  const u = new URL(urlStr);
  const isSecure = (u.protocol === 'wss:');
  const host = u.hostname;
  const port = u.port ? Number(u.port) : (isSecure ? 443 : 80);
  const path = (u.pathname || '/') + (u.search || '');

  const key = crypto.randomBytes(16).toString('base64');

  const headers = Object.assign({}, opts.headers || {});
  headers.Host = host + (u.port ? `:${u.port}` : '');
  headers.Upgrade = 'websocket';
  headers.Connection = 'Upgrade';
  headers['Sec-WebSocket-Key'] = key;
  headers['Sec-WebSocket-Version'] = '13';
  headers['Origin'] = 'http://localhost';

  const headerLines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
  const req = `GET ${path} HTTP/1.1\r\n${headerLines.join('\r\n')}\r\n\r\n`;

  const socket = isSecure ? tls.connect(port, host, {servername: host}) : net.connect(port, host);

  let buffer = Buffer.alloc(0);
  socket._wsEstablished = false;

  function sendRaw(buf) { socket.write(buf); }

  function sendText(text) {
    const payload = Buffer.from(text, 'utf8');
    const frame = buildClientFrame(0x1, payload);
    sendRaw(frame);
  }

  function sendBinary(buf) {
    const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    const frame = buildClientFrame(0x2, payload);
    sendRaw(frame);
  }

  function close(code = 1000, reason = '') {
    const rbuf = Buffer.from(reason || '', 'utf8');
    const payload = Buffer.allocUnsafe(2 + rbuf.length);
    payload.writeUInt16BE(code, 0);
    rbuf.copy(payload, 2);
    const frame = buildClientFrame(0x8, payload);
    sendRaw(frame);
    socket.end();
  }

  socket.on('connect', () => {
    socket.write(req);
  });

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!socket._wsEstablished) {
      const idx = buffer.indexOf('\r\n\r\n');
      if (idx === -1) return;
      const header = buffer.slice(0, idx).toString();
      const rest = buffer.slice(idx + 4);
      buffer = rest;
      const lines = header.split(/\r\n/);
      const status = lines.shift();
      if (!status || !status.includes('101')) {
        console.error('Handshake failed:', status);
        socket.destroy();
        return;
      }
      const hdrs = {};
      lines.forEach(l => {
        const i = l.indexOf(':');
        if (i > 0) hdrs[l.slice(0, i).trim().toLowerCase()] = l.slice(i+1).trim();
      });
      const accept = hdrs['sec-websocket-accept'];
      const expected = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      if (accept !== expected) {
        console.error('Invalid Sec-WebSocket-Accept', accept, 'expected', expected);
        socket.destroy();
        return;
      }
      socket._wsEstablished = true;
      if (opts.onopen) opts.onopen();
    }
    while (true) {
      const msg = parseServerFrame(buffer);
      if (!msg) break;
      buffer = buffer.slice(msg.consumed);
      if (msg.opcode === 0x1) {
        if (opts.onmessage) opts.onmessage(msg.payload.toString('utf8'));
      } else if (msg.opcode === 0x8) {
        if (opts.onclose) opts.onclose(msg);
        socket.end();
        return;
      } else if (msg.opcode === 0x9) {
        const pong = buildClientFrame(0xA, msg.payload);
        sendRaw(pong);
      }
    }
  });

  socket.on('error', (err) => { if (opts.onerror) opts.onerror(err); else console.error('socket err', err.message); });
  socket.on('end', () => { if (opts.onclose) opts.onclose({code:1000}); });

  socket.sendText = sendText;
  socket.closeWs = close;
  socket.sendBinary = sendBinary;

  return socket;
}

function buildClientFrame(opcode, payload) {
  const finAndOp = 0x80 | (opcode & 0x0f);
  const maskBit = 0x80;
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(2);
    header[0] = finAndOp;
    header[1] = maskBit | payload.length;
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = finAndOp;
    header[1] = maskBit | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = finAndOp;
    header[1] = maskBit | 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  const mask = crypto.randomBytes(4);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
  return Buffer.concat([header, mask, masked]);
}

function parseServerFrame(buf) {
  if (buf.length < 2) return null;
  const b0 = buf[0];
  const b1 = buf[1];
  const fin = !!(b0 & 0x80);
  const opcode = b0 & 0x0f;
  const masked = !!(b1 & 0x80);
  let len = b1 & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < offset + 2) return null;
    len = buf.readUInt16BE(offset); offset += 2;
  } else if (len === 127) {
    if (buf.length < offset + 8) return null;
    len = Number(buf.readBigUInt64BE(offset)); offset += 8;
  }
  const maskKey = masked ? buf.slice(offset, offset+4) : null;
  if (masked) offset += 4;
  if (buf.length < offset + len) return null;
  let payload = buf.slice(offset, offset+len);
  if (masked && maskKey) {
    const out = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) out[i] = payload[i] ^ maskKey[i % 4];
    payload = out;
  }
  return {opcode, payload, consumed: offset + len, fin};
}

const client = createWsClient(finalUrl, {
  onopen: () => {
    console.log('OPEN');
    try { client.sendText(JSON.stringify({type:'test_ping', ts: Date.now()})); } catch (e) {}
    // if audio path provided, start sending
    if (AUDIO_PATH) {
      sendAudio(AUDIO_PATH).catch(e => console.error('sendAudio err', e));
    }
  },
  onmessage: (msg) => { 
    console.log('RECV:', msg);
    try {
      const j = JSON.parse(msg);
      if (j && j.msg_type === 'action' && j.data && j.data.sessionId) {
        sessionId = j.data.sessionId;
        console.log('Got sessionId:', sessionId);
      }
    } catch (e) {}
  },
  onclose: (info) => { console.log('CLOSE', info); process.exit(0); },
  onerror: (err) => { console.error('ERROR', err && err.message ? err.message : err); process.exit(2); }
});

let sessionId = null;

function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }

async function sendAudio(path) {
  try {
    const stat = fs.statSync(path);
    const total = stat.size;
    console.log(`Sending audio ${path}, size=${total}`);
    const data = fs.readFileSync(path);
    let offset = 0;
    let frameIndex = 0;
    const startTs = Date.now();
    while (offset < data.length) {
      const end = Math.min(offset + AUDIO_FRAME_SIZE, data.length);
      const chunk = data.slice(offset, end);
      // send as binary frame
      client.sendBinary(chunk);
      frameIndex++;
      offset = end;
      const expected = startTs + frameIndex * FRAME_INTERVAL_MS;
      const now = Date.now();
      const diff = expected - now;
      if (diff > 0) await sleep(diff);
    }
    console.log('Audio frames sent:', frameIndex);
    // send end JSON
    const endMsg = { end: true };
    if (sessionId) endMsg.sessionId = sessionId;
    client.sendText(JSON.stringify(endMsg));
    console.log('Sent end message', endMsg);
  } catch (e) {
    console.error('sendAudio failed', e.message || e);
  }
}

setTimeout(() => {
  console.log('Timeout reached, closing');
  try { client.closeWs(1000, 'timeout'); } catch (e) {}
  process.exit(0);
}, 20000);
