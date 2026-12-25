// JobFlow W1 — 运行时依赖加载器：按需接入 W5 草稿引擎、W6 链接/分页、W2 Skill 与 G1 作品链接编辑器
// 不复制其他窗口领域代码；各窗口模块合并到 web/lib 后自动真实接入，缺失时安全降级不阻塞页面挂载。

let cachedDepsPromise = null;
let cachedG1Module = null;
let g1LoadAttempted = false;

async function tryImport(specifier) {
  try {
    if (typeof window !== 'undefined' && typeof fetch === 'function' && typeof URL === 'function') {
      const url = new URL(specifier, import.meta.url);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        const probe = await fetch(url.href, { method: 'HEAD', cache: 'no-store' });
        const ct = String((probe && probe.headers && probe.headers.get('content-type')) || '');
        if (!probe || !probe.ok || !/javascript|ecmascript/i.test(ct)) return null;
      }
    }
    return await import(specifier);
  } catch {
    return null;
  }
}

function getInjectedDeps() {
  if (typeof globalThis !== 'undefined' && globalThis.__JOBFLOW_W1_DEPS__ && typeof globalThis.__JOBFLOW_W1_DEPS__ === 'object') {
    return globalThis.__JOBFLOW_W1_DEPS__;
  }
  return null;
}

/** 异步加载 W5 / W6 / W2 浏览器模块（单例缓存） */
export async function loadResumeDeps({ force = false } = {}) {
  const injected = getInjectedDeps();
  if (injected && !force) {
    return {
      draft: injected.draft || null,
      draftStorage: injected.draftStorage || null,
      links: injected.links || null,
      pagination: injected.pagination || null,
      skills: injected.skills || null,
      status: {
        w5: Boolean(injected.draft),
        w5Storage: Boolean(injected.draftStorage),
        w6Links: Boolean(injected.links),
        w6Pagination: Boolean(injected.pagination),
        w2Skills: Boolean(injected.skills),
      },
    };
  }
  if (!cachedDepsPromise || force) {
    cachedDepsPromise = (async () => {
      const [draft, draftStorage, links, pagination, skills] = await Promise.all([
        tryImport('./resume-draft.js'),
        tryImport('./resume-draft-storage.js'),
        tryImport('./resume-links.js'),
        tryImport('./resume-pagination.js'),
        tryImport('./resume-skills.js'),
      ]);
      return {
        draft: draft && (draft.createSession ? draft : draft.default) || null,
        draftStorage: draftStorage || null,
        links: links && (links.normalizeLinks ? links : links.default) || null,
        pagination: pagination && (pagination.detectPagination ? pagination : pagination.default) || null,
        skills: skills && (skills.recommendSkills ? skills : skills.default) || null,
        status: {
          w5: Boolean(draft && (draft.createSession || (draft.default && draft.default.createSession))),
          w5Storage: Boolean(draftStorage && draftStorage.createDraftAutosave),
          w6Links: Boolean(links && (links.normalizeLinks || (links.default && links.default.normalizeLinks))),
          w6Pagination: Boolean(pagination && (pagination.detectPagination || (pagination.default && pagination.default.detectPagination))),
          w2Skills: Boolean(skills && (skills.recommendSkills || (skills.default && skills.default.recommendSkills))),
        },
      };
    })();
  }
  return cachedDepsPromise;
}

/** 按需加载 G1 独占模块 web/lib/resume-ui-links.js（命名导出 mountLinkEditor） */
export async function loadLinkEditorModule({ force = false } = {}) {
  const injected = getInjectedDeps();
  if (injected && injected.linkEditor && typeof injected.linkEditor.mountLinkEditor === 'function') {
    return injected.linkEditor;
  }
  if (g1LoadAttempted && !force) return cachedG1Module;
  g1LoadAttempted = true;
  const mod = await tryImport('./resume-ui-links.js');
  if (mod && typeof mod.mountLinkEditor === 'function') {
    cachedG1Module = mod;
    return mod;
  }
  if (mod && mod.default && typeof mod.default.mountLinkEditor === 'function') {
    cachedG1Module = mod.default;
    return mod.default;
  }
  cachedG1Module = null;
  return null;
}

export function resetResumeDepsCache() {
  cachedDepsPromise = null;
  cachedG1Module = null;
  g1LoadAttempted = false;
}
