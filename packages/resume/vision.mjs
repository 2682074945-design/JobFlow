// 图片简历（视觉模型）解析相关常量、提示词与错误摘要
// 说明：本模块保持纯函数，不依赖 server 层，便于路由与单元测试复用。

export const IMAGE_EXT_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

export const VISION_REQUIRED_MESSAGE =
  '图片简历需要配置支持图片理解的模型（如 qwen-vl-plus）后才能解析；当前为模拟模式（未配置 API Key）。也可以上传 PDF / Word / TXT 简历，或直接粘贴简历文本。'

export const VISION_SYSTEM_PROMPT = [
  '你是严谨的中文简历图片识别与结构化引擎。你只能提取图片中真实出现的信息，严禁编造姓名、单位、学校、时间、职位、技能、结果或数字。',
  '只返回合法 JSON，不要输出任何解释文字或 Markdown 代码块。'
].join('')

export const VISION_USER_PROMPT = [
  '请识别这张图片中的简历内容，并结构化输出 JSON，输出格式必须为：',
  '{"profile":{"basic":{"name":"","title":"","email":"","phone":"","location":"","summary":""},"customFields":[{"label":"","value":""}],"skills":["技能"],"items":[{"type":"education","title":"专业或项目/岗位名称","org":"学校或公司","role":"学历或岗位角色","start":"2019.09","end":"2023.06","bullets":["图片中的原文要点"],"tags":[]}]}}',
  '规则：',
  '1. 只提取图片中真实出现的内容；图片模糊或缺失的字段一律用空字符串或空数组，不得猜测或编造。',
  '2. items.type 只能是 education（教育）、experience（工作/实习/校园经历）、project（项目）之一。',
  '3. 图片中的个人情况 / 基本信息 / 页头自定义字段必须逐项保留：已知字段放入 basic，其余字段（如性别、出生年月、政治面貌、籍贯等）按原顺序放入 customFields 的 label/value，不得合并或遗漏。',
  '4. basic.summary 只在图片中有自我评价/个人简介/个人优势时填写；分条的个人优势每条一行用 \\n 保留，不得合并成一条。',
  '5. bullets 尽量保留图片中的原文措辞，每条一行并按原顺序保留，不要添加图片中没有的数字或成果。',
  '6. skills 只列图片中出现过的技能或工具。',
  '7. 日期尽量规范为 YYYY.MM 或 YYYY，结束时间可用「至今」。',
  '8. 只返回 JSON 对象，且顶层必须包含 profile 字段。'
].join('\n')

export function buildVisionMessages({ dataUrl } = {}) {
  const userParts = [
    { type: 'text', text: VISION_USER_PROMPT },
    { type: 'image_url', image_url: { url: String(dataUrl || '') } }
  ]
  return {
    system: VISION_SYSTEM_PROMPT,
    user: userParts
  }
}

// 脱敏：既替换已知密钥，也兜底处理 Bearer / sk- 形式的密钥片段
export function scrubVisionSecret(text, secret = '') {
  let out = String(text === undefined || text === null ? '' : text)
  const key = typeof secret === 'string' ? secret : ''
  if (key.length >= 4) out = out.split(key).join('***')
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
  out = out.replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, 'sk-***')
  return out
}

// 将 AIError 等异常归纳为脱敏后的中文原因摘要
export function summarizeVisionError(err, secret = '') {
  const code = err && typeof err.code === 'string' ? err.code : ''
  const status = Number(err && err.status) || 0
  let reason = ''
  if (status === 401 || status === 403) {
    reason = `模型服务拒绝访问（HTTP ${status}），Key 无效或没有图片理解模型（如 qwen-vl-plus）权限`
  } else if (status === 404) {
    reason = '视觉模型不可用（HTTP 404），请确认模型名称正确且已开通'
  } else if (status === 400) {
    reason = '视觉模型拒绝了图片请求（HTTP 400），可能是当前模型不支持图片理解或请求格式不兼容'
  } else if (code === 'AI_TIMEOUT') {
    reason = '视觉模型请求超时，请检查网络或稍后重试'
  } else if (code === 'AI_BAD_JSON') {
    reason = '视觉模型返回的内容无法解析为合法的简历 JSON'
  } else if (code === 'AI_BAD_RESPONSE') {
    reason = '视觉模型返回格式异常，缺少有效的消息内容'
  } else if (code === 'AI_NETWORK_ERROR') {
    reason = '无法连接视觉模型服务，请检查网络或接口地址'
  } else if (code === 'AI_HTTP_ERROR') {
    reason = `视觉模型服务返回错误（HTTP ${status || '未知'}）`
  } else if (code === 'AI_NOT_CONFIGURED' || code === 'VISION_REQUIRED') {
    reason = '当前未配置可用的视觉模型'
  } else {
    const raw = err && err.message ? String(err.message).trim() : ''
    reason = raw ? raw.slice(0, 120) : '视觉模型调用失败'
  }
  reason = scrubVisionSecret(reason, secret).trim()
  if (!/[\u4e00-\u9fa5]/.test(reason)) {
    reason = `视觉模型调用失败：${reason || '未知错误'}`
  }
  return reason
}

export function visionUnavailableMessage(reason) {
  const clean = String(reason || '视觉模型调用失败')
    .trim()
    .replace(/[。.！!]+$/g, '')
  return `图片简历解析失败：${clean || '视觉模型调用失败'}。请确认 Key 有图片理解模型（如 qwen-vl-plus）权限，或改用 PDF / Word / 粘贴文本。`
}

export default {
  IMAGE_EXT_MIME,
  VISION_REQUIRED_MESSAGE,
  VISION_SYSTEM_PROMPT,
  VISION_USER_PROMPT,
  buildVisionMessages,
  scrubVisionSecret,
  summarizeVisionError,
  visionUnavailableMessage
}
