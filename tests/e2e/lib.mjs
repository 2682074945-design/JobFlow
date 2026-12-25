// JobFlow E2E 公共工具：Chrome 启动探测、响应等待、步骤报告与失败截图
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';

// 1x1 透明 PNG 的最小合法内容（用于上传截图测试）
export const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/* ------------------------------ 报告器 ------------------------------ */
export function createReporter() {
  const results = [];
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobflow-e2e-shots-'));
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  function log(line) {
    console.log(line);
  }

  return {
    shotDir,
    get passed() { return passed; },
    get failed() { return failed; },
    get skipped() { return skipped; },
    get total() { return passed + failed + skipped; },
    results,
    log,
    pass(name) {
      passed += 1;
      results.push({ name, ok: true });
      log(`✓ ${name}`);
    },
    fail(name, err) {
      failed += 1;
      const message = err && err.message ? err.message : String(err);
      results.push({ name, ok: false, message });
      log(`✗ ${name} — ${message}`);
    },
    skip(name) {
      skipped += 1;
      results.push({ name, ok: null, skipped: true });
      log(`- 跳过 ${name}（前序步骤失败）`);
    },
    async saveScreenshot(page, name) {
      if (!page || (typeof page.isClosed === 'function' && page.isClosed())) return '';
      const safe = String(name).replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 60) || 'failure';
      const file = path.join(shotDir, `${Date.now()}-${safe}.png`);
      try {
        await page.screenshot({ path: file, fullPage: true });
        return file;
      } catch {
        return '';
      }
    },
    cleanupShots() {
      // 没有失败时不保留空目录
      if (failed === 0) {
        try { fs.rmSync(shotDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    },
  };
}

/* ------------------------------ 场景步骤执行器 ------------------------------ */
export function createScenario({ reporter, title }) {
  let page = null;
  let failed = false;
  let skipped = 0;

  return {
    setPage(next) { page = next; },
    get page() { return page; },
    get failed() { return failed; },
    get skipped() { return skipped; },
    async step(name, fn) {
      const full = `[${title}] ${name}`;
      if (failed) {
        reporter.skip(full);
        return false;
      }
      try {
        await fn();
        reporter.pass(full);
        return true;
      } catch (err) {
        failed = true;
        const message = err && err.message ? err.message : String(err);
        reporter.fail(full, err);
        if (page) {
          const shot = await reporter.saveScreenshot(page, `${title}-${name}`);
          if (shot) reporter.log(`  截图已保存：${shot}`);
        } else {
          reporter.log(`  错误详情：${message}`);
        }
        return false;
      }
    },
  };
}

/* ------------------------------ 浏览器启动 ------------------------------ */
export function chromeCandidates() {
  const candidates = [];
  if (process.env.JOBFLOW_CHROME_PATH) candidates.push(process.env.JOBFLOW_CHROME_PATH);
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    );
  } else if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium'
    );
  }
  return candidates.filter((file) => {
    try { return fs.statSync(file).isFile(); } catch { return false; }
  });
}

export async function launchBrowser() {
  const headless = process.env.JOBFLOW_E2E_HEADLESS !== '0';
  const args = process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
  const errors = [];
  for (const executablePath of chromeCandidates()) {
    try {
      const browser = await chromium.launch({ executablePath, headless, args });
      return { browser, info: `本机 Chrome（${executablePath}）headless=${headless}` };
    } catch (err) {
      errors.push(`${executablePath}: ${err.message}`);
    }
  }
  for (const channel of ['chrome', 'msedge']) {
    try {
      const browser = await chromium.launch({ channel, headless, args });
      return { browser, info: `channel=${channel} headless=${headless}` };
    } catch (err) {
      errors.push(`channel ${channel}: ${err.message}`);
    }
  }
  try {
    const browser = await chromium.launch({ headless, args });
    return { browser, info: `playwright 默认 Chromium headless=${headless}` };
  } catch (err) {
    errors.push(`默认 Chromium: ${err.message}`);
  }
  throw new Error(`未能启动可用浏览器，请安装 Google Chrome 或设置 JOBFLOW_CHROME_PATH：\n${errors.join('\n')}`);
}

/* ------------------------------ 页面错误收集 ------------------------------ */
export function attachErrorCollectors(page, sink) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      let url = '';
      try {
        const loc = typeof msg.location === 'function' ? msg.location() : null;
        url = loc && loc.url ? String(loc.url) : '';
      } catch {
        url = '';
      }
      const text = msg.text();
      sink.push(url ? `console.error: ${text} [${url}]` : `console.error: ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    sink.push(`pageerror: ${err && err.message ? err.message : String(err)}`);
  });
}

/** 列出「预期中的资源级 console 错误」（如 fetch 返回 400 时 Chrome 输出的 Failed to load resource），不修改原数组 */
export function listExpectedResourceErrors(errors, matcher) {
  const re = matcher instanceof RegExp ? matcher : new RegExp(String(matcher));
  return errors.filter((entry) => /^console\.error: Failed to load resource:/i.test(entry) && re.test(entry));
}

/** 仅移除匹配 matcher 的资源级 console 错误，返回被移除项；其它 console/page 错误原样保留 */
export function takeExpectedResourceErrors(errors, matcher) {
  const re = matcher instanceof RegExp ? matcher : new RegExp(String(matcher));
  const matched = [];
  const rest = [];
  for (const entry of errors) {
    const isResourceError = /^console\.error: Failed to load resource:/i.test(entry);
    if (isResourceError && re.test(entry)) matched.push(entry);
    else rest.push(entry);
  }
  if (matched.length) {
    errors.length = 0;
    errors.push(...rest);
  }
  return matched;
}

export function assertNoNewErrors(errors, fromIndex, contextLabel) {
  if (errors.length > fromIndex) {
    const list = errors.slice(fromIndex).join(' | ');
    throw new Error(`${contextLabel || '页面'}出现报错：${list}`);
  }
}

export function clearErrors(errors) {
  errors.length = 0;
}

/* ------------------------------ 等待与断言帮助 ------------------------------ */
export async function waitVisible(page, selector, timeout = 15000) {
  return page.waitForSelector(selector, { state: 'visible', timeout });
}

export function waitResponse(page, method, pathMatcher, timeout = Number(process.env.JOBFLOW_E2E_WAIT_RESPONSE || 45000)) {
  const re = pathMatcher instanceof RegExp ? pathMatcher : null;
  const exact = typeof pathMatcher === 'string' ? pathMatcher : null;
  return page.waitForResponse((resp) => {
    if (resp.request().method() !== method) return false;
    let pathname = '';
    try {
      pathname = new URL(resp.url()).pathname;
    } catch {
      return false;
    }
    return re ? re.test(pathname) : pathname === exact;
  }, { timeout });
}

export async function waitResponseOk(promise, label) {
  const resp = await promise;
  if (!resp.ok()) {
    throw new Error(`${label || '接口'} 返回 HTTP ${resp.status()}`);
  }
  return resp;
}

export async function waitForText(page, selector, pattern, timeout = 15000) {
  const source = pattern instanceof RegExp ? pattern.source : String(pattern);
  const flags = pattern instanceof RegExp ? (pattern.flags.includes('g') ? pattern.flags : pattern.flags) : '';
  await page.waitForFunction(({ selector, source, flags }) => {
    const el = document.querySelector(selector);
    if (!el) return false;
    const text = el.textContent || '';
    try {
      return new RegExp(source, flags).test(text);
    } catch {
      return text.includes(source);
    }
  }, { selector, source, flags }, { timeout });
}

export async function countOf(page, selector) {
  return page.locator(selector).count();
}

export async function bodyText(page) {
  return page.evaluate(() => document.body ? document.body.innerText : '');
}

export async function getFreePort() {
  const net = await import('node:net');
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** 解析 Playwright page.pdf() 输出：页数、A4 页面尺寸、文本与图片对象标记 */
export async function inspectPdf(buffer) {
  const raw = buffer.toString('latin1');
  const hasImageObject = /\/Subtype\s*\/Image\b/.test(raw) || /\/XObject\b/.test(raw);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, isEvalSupported: false }).promise;
  try {
    const pages = doc.numPages;
    const page = await doc.getPage(1);
    const view = Array.isArray(page.view) && page.view.length === 4 ? page.view : [0, 0, 0, 0];
    const parts = [];
    for (let i = 1; i <= pages; i += 1) {
      const pg = await doc.getPage(i);
      const content = await pg.getTextContent();
      parts.push(content.items.map((item) => item && item.str ? item.str : '').join(' '));
    }
    const text = parts.join(' ');
    const normalized = text.normalize('NFKC');
    return {
      pages,
      text,
      normalizedText: normalized.replace(/\s+/g, ''),
      width: Math.round((view[2] - view[0]) * 100) / 100,
      height: Math.round((view[3] - view[1]) * 100) / 100,
      hasImageObject,
    };
  } finally {
    try { await doc.destroy(); } catch { /* ignore */ }
  }
}

/* ------------------------------ 简历导入测试夹具 ------------------------------ */
function pngCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}
const PNG_CRC_TABLE = pngCrcTable();
function pngCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = PNG_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 生成指定尺寸的纯色 PNG（虚构测试用证件照） */
export function makeSolidPng(width, height, rgb = [210, 140, 110]) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      const i = y * (width * 4 + 1) + 1 + x * 4;
      raw[i] = rgb[0];
      raw[i + 1] = rgb[1];
      raw[i + 2] = rgb[2];
      raw[i + 3] = 255;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(pngCrc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 构造最小 DOCX：中文段落 + 内嵌图片（用于带图/无图/四项/低置信证件照 E2E） */
export async function buildResumeDocx({ paragraphs = [], images = [] } = {}) {
  const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const zip = new JSZip();
  const rels = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'];
  const drawings = [];
  const media = [];
  images.forEach((img, index) => {
    const rid = `rId${10 + index}`;
    const name = `media/photo${index + 1}.png`;
    rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${name}"/>`);
    media.push({ name: `word/${name}`, data: img.buffer });
    drawings.push(`<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${img.cx}" cy="${img.cy}"/><a:graphic><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
  });
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${esc(p)}</w:t></w:r></w:p>`).join('')}${drawings.join('')}</w:body></w:document>`);
  for (const item of media) zip.file(item.name, item.data);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
