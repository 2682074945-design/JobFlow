// JobFlow W3 · S08 个性化话术模板（Node 入口；纯逻辑与浏览器镜像 web/lib/greeting-template.js 同源同 API）
// 必需导出（W0/契约.md §9.2）：DYNAMIC_FIELDS / DEFAULT_GREETING_TEMPLATE / parseGreetingTemplate /
// fillGreetingTemplate / validateFilledGreeting / detectSampleLeak / fromTextToTemplate / mergeTemplateContext
import { mergeGreetingProfile } from './greeting.mjs';
import { mergeCustomFields } from '../../web/lib/greeting-template.js';

export * from '../../web/lib/greeting-template.js';

// 复用既有 mergeGreetingProfile：身份取经历库非空覆盖；经历字段来源（简历）非空优先、空则回退经历库
export function mergeTemplateContext(profile, sourceProfile) {
  const merged = mergeGreetingProfile(sourceProfile || {}, profile || {});
  return {
    ...merged,
    customFields: mergeCustomFields(profile || {}, sourceProfile || {})
  };
}

export default {
  mergeTemplateContext
};
