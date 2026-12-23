// 岗位截图（视觉模型）识别相关：图片检测、中文提示词、字段清洗与错误摘要
// 说明：本模块保持纯函数，不依赖 server 层，便于路由与单元测试复用；
// 密钥脱敏复用 packages/resume/vision.mjs 的实现，避免口径不一致。
import { IMAGE_EXT_MIME, scrubVisionSecret } from '../resume/vision.mjs';
import { normalizeJobFields } from './parse.mjs';

// 岗位截图支持的图片扩展名 / MIME
export const JOB_IMAGE_EXT_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

export const JOB_IMAGE_MIMES = new Set(Object.values(JOB_IMAGE_EXT_MIME));

export const SUPPORTED_IMAGE_LABEL = '.png/.jpg/.jpeg/.webp/.gif';

export const UNSUPPORTED_IMAGE_MESSAGE = `仅支持上传岗位截图图片（${SUPPORTED_IMAGE_LABEL}），请重新选择图片，或直接粘贴岗位 JD 文本。`;

export const JOB_VISION_REQUIRED_MESSAGE =
  '岗位截图需要配置支持图片理解的模型（如 qwen-vl-plus）后才能识别；当前为模拟模式（未配置 API Key）。也可以直接粘贴岗位 JD 文本，或使用浏览器插件采集。';

export const JOB_VISION_SYSTEM_PROMPT = [
  '你是严谨的中文招聘岗位截图识别与结构化引擎。你只能提取截图中真实出现的信息，严禁编造岗位名称、公司、地点、薪资、岗位职责、任职要求、技能、数字或任何截图中不存在的内容。',
  '只返回合法 JSON，不要输出任何解释文字或 Markdown 代码块。'
].join('');

export const JOB_VISION_USER_PROMPT = [
  '这是一张招聘岗位截图。请识别截图中可见的岗位信息，并结构化输出 JSON，输出格式必须为：',
  '{"fields":{"title":"","company":"","location":"","salary":"","jdText":"","keywords":[],"responsibilities":[],"requirements":[],"skills":[]}}',
  '规则：',
  '1. 只提取截图中真实出现的内容；看不清、被截断或没有提供的字段一律用空字符串或空数组，不得猜测或编造。',
  '2. title/company/location/salary 准确抄录截图中可见的岗位名称、公司、工作地点与薪资。',
  '3. jdText 尽量完整抄录截图中的岗位描述正文（包含岗位职责与任职要求），保留原文措辞与条目；截图中没有 JD 正文时给空字符串。',
  '4. responsibilities 是岗位职责条目，requirements 是任职要求条目，每条尽量简洁、保留原文关键信息，最多各 12 条。',
  '5. keywords 是岗位核心关键词（技能、职能方向、业务领域等，最多 10 个）；skills 是截图中明确出现的专业技能名词（最多 12 个）。',
  '6. 全部使用简体中文（专有名词、技能名可保留英文），只返回 JSON 对象且顶层必须包含 fields 字段。'
].join('\n');

// 多模态 user content parts：中文提示词 + image_url data URL
export function buildJobVisionMessages({ dataUrl } = {}) {
  return {
    system: JOB_VISION_SYSTEM_PROMPT,
    user: [
      { type: 'text', text: JOB_VISION_USER_PROMPT },
      { type: 'image_url', image_url: { url: String(dataUrl || '') } }
    ]
  };
}

function safeFilename(filename) {
  const raw = typeof filename === 'string' ? filename.trim() : '';
  if (!raw) return '';
  const base = raw.replace(/\\/g, '/').split('/').pop() || '';
  return base.replace(/[\u0000-\u001f]/g, '').slice(0, 200);
}

function extOf(filename) {
  const safe = safeFilename(filename);
  const dot = safe.lastIndexOf('.');
  if (dot < 0) return '';
  return safe.slice(dot).toLowerCase();
}

function filenameForMime(mime) {
  if (mime === 'image/png') return 'job.png';
  if (mime === 'image/jpeg') return 'job.jpg';
  if (mime === 'image/webp') return 'job.webp';
  if (mime === 'image/gif') return 'job.gif';
  return 'job.png';
}

// 识别岗位截图（按扩展名或 data URL MIME 判断），返回规范化 data URL；
// 不是图片 / 不支持的格式 / base64 非法时返回 null。全程在内存中处理，不落盘。
export function detectJobImage({ filename, base64 } = {}) {
  if (typeof base64 !== 'string') return null;
  let raw = base64.trim();
  if (!raw) return null;

  const safeName = safeFilename(filename);
  const mimeFromExt = JOB_IMAGE_EXT_MIME[extOf(safeName)] || '';

  let mime = '';
  const dataUrlMatch = raw.match(/^data:([^,]*);base64,/i);
  if (dataUrlMatch) {
    const dataUrlMime = String(dataUrlMatch[1] || '').split(';')[0].trim().toLowerCase();
    // data URL 带有 MIME 时以其为准，只接受受支持的图片 MIME
    if (!JOB_IMAGE_MIMES.has(dataUrlMime)) return null;
    mime = dataUrlMime;
    raw = raw.slice(dataUrlMatch[0].length);
  } else {
    // 纯 base64：按文件扩展名判断
    if (!mimeFromExt) return null;
    mime = mimeFromExt;
  }

  raw = raw.replace(/\s+/g, '');
  if (!raw) return null;
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) return null;
  const buffer = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!buffer || buffer.length === 0) return null;

  return {
    filename: safeName || filenameForMime(mime),
    mime,
    dataUrl: `data:${mime};base64,${raw}`,
    bytes: buffer.length
  };
}

function unwrapFieldsSource(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw.fields && typeof raw.fields === 'object' && !Array.isArray(raw.fields)) return raw.fields;
    return raw;
  }
  return {};
}

function cleanJdText(value) {
  let text = '';
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number') text = String(value);
  else if (Array.isArray(value)) {
    text = value.filter((item) => typeof item === 'string' && item.trim()).join('\n');
  }
  if (!text) return '';
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 50000);
}

// 将视觉模型返回的 fields 清洗为固定结构：缺省补空串/空数组、去空白、数组去重截断
export function normalizeJobVisionFields(raw) {
  const source = unwrapFieldsSource(raw);
  const base = normalizeJobFields(source);
  return {
    title: base.title,
    company: base.company,
    location: base.location,
    salary: base.salary,
    jdText: cleanJdText(source.jdText),
    keywords: base.keywords,
    responsibilities: base.responsibilities,
    requirements: base.requirements,
    skills: base.skills
  };
}

// 判断视觉模型返回值是否为可用的岗位结构（fields 对象或直接的字段对象）
export function hasJobVisionFields(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  if (result.fields && typeof result.fields === 'object' && !Array.isArray(result.fields)) return true;
  return ['title', 'company', 'location', 'salary', 'jdText', 'keywords', 'responsibilities', 'requirements', 'skills'].some(
    (key) => key in result
  );
}

// 将 AIError 等异常归纳为脱敏后的中文原因摘要（岗位截图场景）
export function summarizeJobVisionError(err, secret = '') {
  const code = err && typeof err.code === 'string' ? err.code : '';
  const status = Number(err && err.status) || 0;
  let reason = '';
  if (status === 401 || status === 403) {
    reason = `模型服务拒绝访问（HTTP ${status}），Key 无效或没有图片理解模型（如 qwen-vl-plus）权限`;
  } else if (status === 404) {
    reason = '视觉模型不可用（HTTP 404），请确认模型名称正确且已开通';
  } else if (status === 400) {
    reason = '视觉模型拒绝了图片请求（HTTP 400），可能是当前模型不支持图片理解或请求格式不兼容';
  } else if (code === 'AI_TIMEOUT') {
    reason = '视觉模型请求超时，请检查网络或稍后重试';
  } else if (code === 'AI_BAD_JSON') {
    reason = '视觉模型返回的内容无法解析为合法的岗位 JSON';
  } else if (code === 'AI_BAD_RESPONSE') {
    reason = '视觉模型返回格式异常，缺少有效的消息内容';
  } else if (code === 'AI_NETWORK_ERROR') {
    reason = '无法连接视觉模型服务，请检查网络或接口地址';
  } else if (code === 'AI_HTTP_ERROR') {
    reason = `视觉模型服务返回错误（HTTP ${status || '未知'}）`;
  } else if (code === 'AI_NOT_CONFIGURED' || code === 'VISION_REQUIRED') {
    reason = '当前未配置可用的视觉模型';
  } else {
    const raw = err && err.message ? String(err.message).trim() : '';
    reason = raw ? raw.slice(0, 120) : '视觉模型调用失败';
  }
  reason = scrubVisionSecret(reason, secret).trim();
  if (!/[\u4e00-\u9fa5]/.test(reason)) {
    reason = `视觉模型调用失败：${reason || '未知错误'}`;
  }
  return reason;
}

export function jobVisionUnavailableMessage(reason, secret = '') {
  const clean = scrubVisionSecret(String(reason || '视觉模型调用失败'), secret)
    .trim()
    .replace(/[。.！!]+$/g, '');
  return `岗位截图识别失败：${clean || '视觉模型调用失败'}。请确认 Key 有图片理解模型（如 qwen-vl-plus）权限，或直接粘贴岗位 JD 文本。`;
}

export default {
  JOB_IMAGE_EXT_MIME,
  JOB_IMAGE_MIMES,
  SUPPORTED_IMAGE_LABEL,
  UNSUPPORTED_IMAGE_MESSAGE,
  JOB_VISION_REQUIRED_MESSAGE,
  JOB_VISION_SYSTEM_PROMPT,
  JOB_VISION_USER_PROMPT,
  buildJobVisionMessages,
  detectJobImage,
  normalizeJobVisionFields,
  hasJobVisionFields,
  summarizeJobVisionError,
  jobVisionUnavailableMessage
};
