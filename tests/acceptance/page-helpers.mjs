// W4 E2E 页面辅助：文本选区、等待、临时服务 API 读写（仅临时实例）。
export async function apiJson(baseUrl, method, pathname, body) {
  const headers = { Accept: 'application/json' };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${pathname}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, ok: res.ok, text, json };
}

export async function apiState(baseUrl) {
  const r = await apiJson(baseUrl, 'GET', '/api/state');
  if (r.status !== 200) throw new Error(`GET /api/state 失败：${r.status} ${r.text}`);
  return r.json;
}

export function businessSnapshot(state) {
  return {
    profile: state.profile,
    resumes: state.resumes,
    jobs: state.jobs,
    applications: state.applications,
    interviews: state.interviews,
    reviews: state.reviews,
    greetingTemplates: state.greetingTemplates
  };
}

export async function selectTextInElement(page, selector, phrase, occurrence = 0) {
  return page.evaluate(({ selector, phrase, occurrence }) => {
    const root = document.querySelector(selector);
    if (!root) return { ok: false, reason: 'no root' };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let full = '';
    let node = walker.nextNode();
    while (node) {
      nodes.push({ node, start: full.length, end: full.length + (node.nodeValue || '').length });
      full += node.nodeValue || '';
      node = walker.nextNode();
    }
    const findHit = (target) => {
      let from = 0;
      let pos = -1;
      for (let i = 0; i <= occurrence; i += 1) {
        pos = full.indexOf(target, from);
        if (pos < 0) break;
        from = pos + 1;
      }
      return pos;
    };
    let effectivePhrase = phrase;
    let hit = findHit(effectivePhrase);
    if (hit < 0) {
      // 兼容预览排版对中英文/数字间空格的规范化（normalizeMarkedResumeText）
      const compactPhrase = phrase
        .replace(/([\u4e00-\u9fa5])\s+([A-Za-z0-9])/g, '$1$2')
        .replace(/([A-Za-z0-9])\s+([\u4e00-\u9fa5])/g, '$1$2');
      if (compactPhrase !== phrase) {
        hit = findHit(compactPhrase);
        if (hit >= 0) effectivePhrase = compactPhrase;
      }
    }
    if (hit < 0) return { ok: false, reason: 'phrase not found', full };
    const end = hit + effectivePhrase.length;
    const locateStart = (offset) => {
      for (let i = 0; i < nodes.length; i += 1) {
        const item = nodes[i];
        if (offset >= item.start && offset < item.end) return { node: item.node, offset: offset - item.start };
        if (offset === item.end && i + 1 < nodes.length && nodes[i + 1].start === offset) return { node: nodes[i + 1].node, offset: 0 };
        if (offset === item.end && i === nodes.length - 1) return { node: item.node, offset: offset - item.start };
      }
      const last = nodes[nodes.length - 1];
      return { node: last.node, offset: (last.node.nodeValue || '').length };
    };
    const locateEnd = (offset) => {
      for (let i = nodes.length - 1; i >= 0; i -= 1) {
        const item = nodes[i];
        if (offset > item.start && offset <= item.end) return { node: item.node, offset: offset - item.start };
        if (offset === item.start && i > 0 && nodes[i - 1].end === offset) return { node: nodes[i - 1].node, offset: offset - nodes[i - 1].start };
        if (offset === item.start && i === 0) return { node: item.node, offset: 0 };
      }
      const first = nodes[0];
      return { node: first.node, offset: 0 };
    };
    try {
      const range = document.createRange();
      range.setStart(locateStart(hit).node, locateStart(hit).offset);
      range.setEnd(locateEnd(end).node, locateEnd(end).offset);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      if (root.isContentEditable) {
        try { root.focus({ preventScroll: true }); } catch { /* ignore */ }
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.dispatchEvent(new Event('selectionchange'));
      return { ok: true, selected: range.toString(), full };
    } catch (err) {
      return { ok: false, reason: String(err && err.message ? err.message : err), full };
    }
  }, { selector, phrase, occurrence });
}

export async function waitFor(fn, { timeout = 8000, interval = 100, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) { lastErr = err; }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`等待超时：${label}${lastErr ? `（${lastErr.message}）` : ''}`);
}
