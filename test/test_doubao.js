const tls = require('tls');
const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');

const APPID = '1740012420';
const ACCESS_TOKEN = '95RB-cCSrrCHc_iTF_tbOVl3oyOkTToF';
const RESOURCE_ID = 'volc.bigasr.sauc.duration';
const AUDIO_PATH = 'test_1.pcm';
const u = new URL('wss://openspeech.bytedance.com/api/v3/sauc/bigmodel');

const FRAME_SIZE = 6400;
const FRAME_INTERVAL = 100;

console.log('=== 豆包语音测试 ===');

const ws = [
  'GET ' + u.pathname + ' HTTP/1.1',
  'Host: ' + u.hostname,
  'Upgrade: websocket',
  'Connection: Upgrade',
  'Sec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64'),
  'Sec-WebSocket-Version: 13',
  'X-Api-App-Key: ' + APPID,
  'X-Api-Access-Key: ' + ACCESS_TOKEN,
  'X-Api-Resource-Id: ' + RESOURCE_ID,
  'X-Api-Connect-Id: ' + crypto.randomUUID(),
  '', ''
].join('\r\n');

const s = tls.connect(u.port || 443, u.hostname, { servername: u.hostname });
let b = Buffer.alloc(0);
let e = false;

s.on('data', function(c) {
  b = Buffer.concat([b, c]);
  if (!e) {
    const i = b.indexOf('\r\n\r\n');
    if (i === -1) return;
    b = b.slice(i + 4);
    e = true;
    console.log('[连接] WebSocket 已建立');
    
    const config = JSON.stringify({
      audio: { format: 'pcm', rate: 16000, bits: 16, channel: 1 },
      request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true, show_utterances: true }
    });
    
    // 尝试 Gzip 压缩配置
    const compressedConfig = zlib.gzipSync(Buffer.from(config));
    
    // Header: version=1, header_size=1, msg_type=1(full), flags=0, serialization=1(JSON), compression=1(Gzip)
    const header = Buffer.from([0x11, 0x10, 0x11, 0x00]);
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32BE(compressedConfig.length, 0);
    const payload = Buffer.concat([header, sizeBuf, compressedConfig]);
    
    const mask = crypto.randomBytes(4);
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    
    const wsFrame = Buffer.alloc(2 + 4 + payload.length);
    wsFrame[0] = 0x82;
    wsFrame[1] = 0x80 | payload.length;
    mask.copy(wsFrame, 2);
    payload.copy(wsFrame, 6);
    
    s.write(wsFrame);
    console.log('[发送] 配置请求');
  } else {
    while (b.length >= 2) {
      let len = b[1] & 0x7f;
      let offset = 2;
      if (len === 126) { len = b.readUInt16BE(offset); offset += 2; }
      if (b[1] & 0x80) offset += 4;
      if (b.length < offset + len) return;
      const frameData = b.slice(offset, offset + len);
      b = b.slice(offset + len);
      
      const opcode = (frameData[1] >> 4) & 0xF;
      if (opcode === 0xF) { console.log('[关闭]'); s.end(); return; }
      
      if (frameData.length >= 12) {
        const seq = frameData.readUInt32BE(4);
        const respSize = frameData.readUInt32BE(8);
        if (frameData.length >= 12 + respSize) {
          try {
            const resp = JSON.parse(frameData.slice(12, 12 + respSize).toString('utf8'));
            console.log('[响应] seq=' + seq + ', code=' + (resp.code || 'ok'));
            if (resp.result && resp.result.text) console.log('*** 识别: ' + resp.result.text);
          } catch(e) {}
        }
      }
    }
  }
});

setTimeout(async () => {
  const audioData = fs.readFileSync(AUDIO_PATH);
  console.log('[音频] ' + AUDIO_PATH + ' (' + audioData.length + ' bytes)');
  
  s.on('data', function(c) {
    b = Buffer.concat([b, c]);
    while (b.length >= 2) {
      let len = b[1] & 0x7f;
      let offset = 2;
      if (len === 126) { len = b.readUInt16BE(offset); offset += 2; }
      if (len === 127) { len = Number(b.readBigUInt64BE(offset)); offset += 8; }
      if (b[1] & 0x80) offset += 4;
      if (b.length < offset + len) return;
      const frameData = b.slice(offset, offset + len);
      b = b.slice(offset + len);
      
      const firstByte = frameData[0];
      const msgType = (firstByte >> 4) & 0xF;
      const headerSize = (firstByte & 0xF) * 4;
      
      if (msgType === 0xF) { 
        console.log('[关闭] 服务端错误帧'); 
        s.end(); 
        return; 
      }
      
      if (frameData.length >= 8) {
        const seq = frameData.readUInt32BE(4);
        const respSize = frameData.readUInt32BE(8);
        if (frameData.length >= 12 + respSize) {
          try {
            let respData = frameData.slice(12, 12 + respSize);
            // 尝试解压 Gzip
            try {
              respData = zlib.gunzipSync(respData);
            } catch(e) {}
            const resp = JSON.parse(respData.toString('utf8'));
            console.log('[响应] seq=' + seq + ', code=' + (resp.code || resp.base_code || 'ok') + ', msg=' + (resp.message || ''));
            if (resp.result && resp.result.text) console.log('*** 识别: ' + resp.result.text);
          } catch(e) {
            console.log('[响应] 解析失败: ' + e.message);
          }
        }
      }
    }
  });
  
  let offset = 0;
  let frameNum = 0;
  while (offset < audioData.length) {
    const end = Math.min(offset + FRAME_SIZE, audioData.length);
    const chunk = audioData.slice(offset, end);
    const isLast = end >= audioData.length;
    
    const compressedChunk = zlib.gzipSync(chunk);
    
    const flags = isLast ? 0x2 : 0x0;
    const header = Buffer.from([0x11, (0x2 << 4) | flags, 0x01, 0x00]);
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32BE(compressedChunk.length, 0);
    const payload = Buffer.concat([header, sizeBuf, compressedChunk]);
    
    const mask = crypto.randomBytes(4);
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    const wsFrame = Buffer.alloc(2 + 4 + payload.length);
    wsFrame[0] = 0x82;
    wsFrame[1] = 0x80 | payload.length;
    mask.copy(wsFrame, 2);
    payload.copy(wsFrame, 6);
    
    s.write(wsFrame);
    frameNum++;
    if (frameNum % 5 === 0) console.log('[帧] ' + frameNum + ', 压缩后: ' + compressedChunk.length + ' bytes');
    
    offset = end;
    await new Promise(r => setTimeout(r, FRAME_INTERVAL));
  }
  console.log('[完成] 发送了 ' + frameNum + ' 帧');
}, 300);

s.on('error', e => console.log('[错误]', e.message));
s.on('close', () => console.log('[关闭]'));
s.write(ws);
setTimeout(() => { s.end(); }, 60000);
