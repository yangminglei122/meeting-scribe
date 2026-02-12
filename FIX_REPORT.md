# 豆包语音服务修复报告

## 🔴 问题根本原因

**协议格式错误导致火山引擎验证失败**

错误消息：
```
decode ws request failed: unable to decode V1 protocol message: 
autoAssignedSequence (1) mismatch sequence in request (256)
```

### 详细分析

火山引擎 WebSocket 协议格式：
```
Header(2字节) + Sequence(4字节) + PayloadSize(4字节) + Payload
```

但代码实现有两个关键错误：

#### ❌ 错误 1：Header 大小
- **代码**：`const header = new Uint8Array(3);` 
- **问题**：Header 应该是 **2字节**，不是 3字节
- **影响**：导致偏移量错误，Sequence 字段被放在错误的位置

#### ❌ 错误 2：Sequence 设置
修复前的二进制结构（错误）：
```
Byte 0-2:   11 11 00       (Header - 错误的 3 字节)
Byte 3-6:   00 00 00 01    (Sequence - 位置错误)
Byte 7-10:  00 00 00 cc    (PayloadSize)
```

实际收到的应该是：
```
Byte 0-1:   11 11          (Header - 正确的 2 字节)
Byte 2-5:   00 00 00 01    (Sequence)
Byte 6-9:   00 00 00 cc    (PayloadSize)
```

由于偏移错误，火山引擎解析出错，导致 sequence mismatch 的错误。

---

## ✅ 实施的修复

### 修复 1：corrected Header 大小
**文件**: `providers/volcengine.ts` - `buildHeader()` 方法
```typescript
// 修复前
const header = new Uint8Array(3);  // ❌ 错误

// 修复后
const header = new Uint8Array(2);  // ✅ 正确
```

### 修复 2：Use 位操作代替 DataView
**文件**: `providers/volcengine.ts` - `buildMessage()` 方法

**原因**：
- DataView 在未对齐的位置 (offset 3) 写入 4 字节可能有兼容性问题
- 直接位操作更清晰，确保大端序正确

修复前：
```typescript
const seqView = new DataView(message.buffer);
seqView.setInt32(offset, sequence, false);  // 可能失效
```

修复后：
```typescript
// 直接设置每个字节，确保大端序
message[offset] = (sequence >> 24) & 0xFF;
message[offset + 1] = (sequence >> 16) & 0xFF;
message[offset + 2] = (sequence >> 8) & 0xFF;
message[offset + 3] = sequence & 0xFF;
```

### 修复 3：更新响应解析
**文件**: `providers/volcengine.ts` - `parseResponse()` 方法
- 将 Header 读取从 3 字节改为 2 字节
- 同样使用位操作替代 DataView

---

## 📊 修复验证

使用测试脚本验证（`test_header.js`）：

修复后的消息结构：
```
✅ Header 大小: 2 字节 (正确)
✅ Sequence 值: 1 (正确)
✅ Payload Size 值: 204 (正确)
✅ 总消息长度: 10 + 204 = 214 字节 (正确)
```

---

## 🚀 修复后预期效果

1. **序列号匹配**：火山引擎能正确解析序列号
2. **连接成功**：WebSocket 连接会收到有效的响应
3. **音频转写**：成功接收到 `autoAssignedSequence`，启动音频处理
4. **实时转写**：完整的转写流程能正常工作

---

## 📝 修改清单

| 文件 | 修改内容 | 状态 |
|------|---------|------|
| `providers/volcengine.ts` | buildHeader() - Header 改 2 字节 | ✅ |
| `providers/volcengine.ts` | buildMessage() - 改用位操作 | ✅ |
| `providers/volcengine.ts` | parseResponse() - Header 改 2 字节 | ✅ |
| `providers/volcengine.ts` | parseResponse() - 改用位操作读取 | ✅ |

---

## 🧪 测试建议

1. 重新编译项目
2. 启动豆包代理服务
3. 在 Obsidian 中开始会议转写
4. 观察日志中 "✅ 收到服务器分配的序列号" 的消息
5. 验证实时转写功能是否正常工作

---

## 📚 参考资料

火山引擎 WebSocket 协议文档：
https://www.volcengine.com/docs/6561/1354869

协议格式详见代码注释。
