// Provider 导出
export { TranscriptionProvider, TranscriptionProviderFactory } from './base';
export type { TranscriptionConfig, TranscriptionCallbacks, AudioDevice } from './base';
export { TingwuProvider } from './tingwu';
export { WhisperProvider } from './whisper';
export { CustomProvider } from './custom';
export { TencentProvider } from './tencent';
export { SparkProvider } from './spark';
export { VolcengineProvider } from './volcengine';
export { ModelFetcher } from './model-fetcher';

// 注册所有provider
import { TranscriptionProviderFactory } from './base';
import { TingwuProvider } from './tingwu';
import { WhisperProvider } from './whisper';
import { CustomProvider } from './custom';
import { TencentProvider } from './tencent';
import { SparkProvider } from './spark';
import { VolcengineProvider } from './volcengine';

// 自动注册
TranscriptionProviderFactory.register('tingwu', TingwuProvider);
TranscriptionProviderFactory.register('whisper', WhisperProvider);
TranscriptionProviderFactory.register('custom', CustomProvider);
TranscriptionProviderFactory.register('tencent', TencentProvider);
TranscriptionProviderFactory.register('spark', SparkProvider);
TranscriptionProviderFactory.register('volcengine', VolcengineProvider);

// 模型选项接口
export interface ModelOption {
  value: string;
  label: string;
}

// 获取所有可用的转录Provider配置
export interface TranscriptionProviderInfo {
  id: string;
  name: string;
  description: string;
  requiredFields: string[];
  optionalFields?: string[];
  defaultUrl?: string;
  defaultModel?: string;
  models?: ModelOption[]; // 预设模型列表
  allowCustomModel?: boolean; // 是否允许自定义输入
}

export const TRANSCRIPTION_PROVIDERS: TranscriptionProviderInfo[] = [
  {
    id: 'tingwu',
    name: '阿里云通义听悟',
    description: '阿里云实时语音识别服务',
    requiredFields: ['apiKey', 'appKey'],
    optionalFields: ['extraParams'],
    defaultModel: 'default',
    models: [
      { value: 'default', label: '默认模型' }
    ],
    allowCustomModel: false
  },
  {
    id: 'whisper',
    name: 'OpenAI Whisper',
    description: 'OpenAI实时语音转录API',
    requiredFields: ['apiKey'],
    optionalFields: ['apiUrl', 'model', 'extraParams'],
    defaultUrl: 'wss://api.openai.com/v1/realtime',
    defaultModel: 'whisper-1',
    models: [
      { value: 'whisper-1', label: 'Whisper-1' },
      { value: 'whisper-large-v3', label: 'Whisper Large v3' }
    ],
    allowCustomModel: true
  },
  {
    id: 'tencent',
    name: '腾讯云语音转写',
    description: '腾讯云实时语音识别服务，支持中文普通话、英语等\n配置说明: SecretId=API Key, SecretKey=AppKey, AppId=应用ID',
    requiredFields: ['apiKey', 'appKey', 'appId'],
    optionalFields: ['model'],
    defaultModel: '16k_zh',
    models: [
      { value: '16k_zh', label: '16k 中文普通话' },
      { value: '16k_en', label: '16k 英文' },
      { value: '16k_yue', label: '16k 粤语' },
      { value: '16k_wen', label: '16k 上海话' },
      { value: '16k_ch', label: '16k 四川话' },
      { value: '16k_th', label: '16k 泰语' },
      { value: '16k_id', label: '16k 印度尼西亚语' },
      { value: '16k_fil', label: '16k 菲律宾语' },
      { value: '16k_pt', label: '16k 葡萄牙语' },
      { value: '16k_tr', label: '16k 土耳其语' }
    ],
    allowCustomModel: false
  },
  {
    id: 'spark',
    name: '讯飞星火语音转写',
    description: '讯飞开放平台实时语音转写服务\n配置说明: APIKey=讯飞 accessKeyId, APISecret=accessKeySecret, AppId=应用ID\n\n⚠️ 注意: 讯飞 WebSocket 需要 Node.js 环境，浏览器环境可能受限',
    requiredFields: ['apiKey', 'appKey', 'appId'],
    optionalFields: ['apiUrl', 'model', 'extraParams'],
    defaultUrl: 'wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1',
    defaultModel: '16kzh', // 中文普通话
    models: [
      { value: '16kzh', label: '16k 中文普通话' },
      { value: '16ken', label: '16k 英文' },
      { value: '16kcantonese', label: '16k 粤语' },
      { value: '16ksichuan', label: '16k 四川话' },
      { value: '8kzh', label: '8k 中文普通话' },
      { value: '8ken', label: '8k 英文' }
    ],
    allowCustomModel: false
  },
  {
    id: 'volcengine',
    name: '豆包语音 (火山引擎)',
    description: '🔥 浏览器需要代理服务。点击下方"启动代理服务"按钮，或在终端运行: node volcengine-proxy.js --port=3000 --appid=你的AppId --token=你的AccessToken\n\n配置说明: APIKey=Access Token, AppKey=Secret Key, AppId=AppId',
    requiredFields: ['apiKey', 'appKey', 'appId'],
    optionalFields: ['model', 'extraParams'],
    defaultUrl: '', // 使用自动生成的代理地址
    defaultModel: '16k_zh',
    models: [
      { value: '16k_zh', label: '16k 中文普通话' },
      { value: '16k_en', label: '16k 英文' },
      { value: '16k_yue', label: '16k 粤语' },
      { value: '16k_wen', label: '16k 上海话' },
      { value: '16k_ch', label: '16k 四川话' }
    ],
    allowCustomModel: false
  },
  {
    id: 'custom',
    name: '自定义API',
    description: '支持任意兼容的转录API（WebSocket或HTTP）',
    requiredFields: ['apiUrl'],
    optionalFields: ['apiKey', 'model', 'extraParams'],
    allowCustomModel: true
  }
];

// LLM总结模型配置
export interface LLMProviderInfo {
  id: string;
  name: string;
  defaultUrl?: string;
  modelsEndpoint?: string; // 获取模型列表的端点
  models: ModelOption[];
  allowCustomModel?: boolean;
  fetchModels?: boolean; // 是否从API获取模型列表
}

export const LLM_PROVIDERS: LLMProviderInfo[] = [
  {
    id: 'qwen',
    name: '通义千问 (DashScope)',
    defaultUrl: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation',
    modelsEndpoint: 'https://dashscope.aliyuncs.com/api/v1/models',
    models: [], // 从API动态获取
    allowCustomModel: true,
    fetchModels: true
  },
  {
    id: 'openai',
    name: 'OpenAI',
    defaultUrl: 'https://api.openai.com/v1/chat/completions',
    modelsEndpoint: 'https://api.openai.com/v1/models',
    models: [], // 从API动态获取
    allowCustomModel: true,
    fetchModels: true
  },
  {
    id: 'kimi',
    name: 'Kimi (Moonshot)',
    defaultUrl: 'https://api.moonshot.cn/v1/chat/completions',
    modelsEndpoint: 'https://api.moonshot.cn/v1/models',
    models: [], // 从API动态获取
    allowCustomModel: true,
    fetchModels: true
  },
  {
    id: 'zhipu',
    name: '智谱AI (GLM)',
    defaultUrl: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    models: [
      { value: 'glm-4-flash', label: 'GLM-4-Flash (免费)' },
      { value: 'glm-4-plus', label: 'GLM-4-Plus (最强)' },
      { value: 'glm-4-air', label: 'GLM-4-Air (均衡)' },
      { value: 'glm-4-airx', label: 'GLM-4-AirX (快速)' },
      { value: 'glm-4-long', label: 'GLM-4-Long (长文本)' }
    ],
    allowCustomModel: true,
    fetchModels: false // 智谱暂不支持获取模型列表
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    defaultUrl: 'https://api.minimax.chat/v1/chat/completions',
    modelsEndpoint: 'https://api.minimax.chat/v1/models',
    models: [], // 从API动态获取
    allowCustomModel: true,
    fetchModels: true
  },
  {
    id: 'modelscope',
    name: 'ModelScope (魔搭)',
    defaultUrl: 'https://api-inference.modelscope.cn/v1/chat/completions',
    modelsEndpoint: 'https://api-inference.modelscope.cn/v1/models',
    models: [], // 从API动态获取
    allowCustomModel: true,
    fetchModels: true
  },
  {
    id: 'custom',
    name: '自定义API',
    models: [],
    allowCustomModel: true,
    fetchModels: false
  }
];
