// 注入当前页面读取「可见」岗位信息（只在用户点击「读取当前岗位」时执行一次）。
// 通过 globalThis.__jobflowExtraction 返回结果，popup.js 使用 chrome.scripting.executeScript({ files }) 注入。
globalThis.__jobflowExtraction = (() => {
  const clean = (value) => String(value || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const isVisible = (element) => {
    try {
      if (!element || !element.getClientRects || !element.getClientRects().length) return false;
      if (element.closest('[aria-hidden="true"], [inert], [hidden]')) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
    } catch {
      return false;
    }
  };

  const visibleText = (element) => {
    if (!element || !isVisible(element)) return '';
    return clean(element.innerText || element.textContent || '');
  };

  const firstText = (selectors) => {
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        const text = visibleText(node);
        if (text) return text;
      }
    }
    return '';
  };

  const firstAttr = (selectors, attr) => {
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        if (!isVisible(node)) continue;
        const value = clean(node.getAttribute(attr) || '');
        if (value) return value;
      }
    }
    return '';
  };

  const metaContent = (names) => {
    for (const name of names) {
      const node = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
      const value = node ? clean(node.getAttribute('content') || '') : '';
      if (value) return value;
    }
    return '';
  };

  const jobPath = (href) => {
    try {
      return new URL(href, location.href).pathname;
    } catch {
      return '';
    }
  };

  /* ------------------------- 结构化数据（JSON-LD JobPosting） ------------------------- */
  function readJobPosting() {
    const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')];
    for (const script of scripts) {
      let data;
      try {
        data = JSON.parse(script.textContent || '');
      } catch {
        continue;
      }
      const list = Array.isArray(data) ? data : (Array.isArray(data['@graph']) ? data['@graph'] : [data]);
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const type = entry['@type'];
        const isJob = type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'));
        if (!isJob) continue;
        const org = entry.hiringOrganization || {};
        const locationInfo = entry.jobLocation || {};
        const address = locationInfo.address || {};
        const loc = [address.addressLocality, address.addressRegion].filter(Boolean).join(' ');
        const salary = entry.baseSalary && typeof entry.baseSalary === 'object'
          ? [entry.baseSalary.value && entry.baseSalary.value.value, entry.baseSalary.currency]
            .filter(Boolean).join(' ')
          : '';
        return {
          title: clean(entry.title || ''),
          company: clean(typeof org === 'string' ? org : (org.name || '')),
          location: clean(loc),
          salary: clean(salary),
          jdText: clean(entry.description || '').replace(/<[^>]+>/g, ' '),
          url: clean(entry.url || '')
        };
      }
    }
    return null;
  }

  /* ------------------------- BOSS 直聘页面识别（容错） ------------------------- */
  function extractZhipin() {
    // 搜索页右侧详情：URL 仍是 /web/geek/jobs，通过「查看更多信息」定位当前选中的岗位
    const isSearchPage = location.pathname === '/web/geek/jobs';
    const moreInfoLink = isSearchPage
      ? [...document.querySelectorAll('a[href*="/job_detail/"]')]
        .find((link) => isVisible(link) && visibleText(link).includes('查看更多信息'))
      : null;
    const selectedPath = moreInfoLink ? jobPath(moreInfoLink.href) : '';
    const selectedListLink = selectedPath
      ? [...document.querySelectorAll('a[href*="/job_detail/"]')]
        .find((link) => link !== moreInfoLink && isVisible(link) && jobPath(link.href) === selectedPath &&
          !visibleText(link).includes('查看更多信息'))
      : null;

    let selectedCard = selectedListLink ? selectedListLink.parentElement : null;
    while (selectedCard && selectedCard !== document.body) {
      const companyLink = [...selectedCard.querySelectorAll('a[href*="/gongsi/"]')].find((link) => visibleText(link));
      if (companyLink && selectedCard.querySelectorAll('a[href*="/job_detail/"]').length === 1) break;
      selectedCard = selectedCard.parentElement;
    }
    if (selectedCard === document.body) selectedCard = null;

    const url = selectedPath ? `${location.origin}${selectedPath}` : location.href;

    const title = visibleText(selectedListLink) || firstText([
      '.job-primary .name h1',
      '.job-banner .name h1',
      '.job-detail .job-name',
      '.job-detail-box .job-name',
      '[class*="job-detail"] h1',
      'h1'
    ]);

    const cardCompany = selectedCard
      ? [...selectedCard.querySelectorAll('a[href*="/gongsi/"]')].find((link) => visibleText(link))
      : null;
    const company = clean(cardCompany ? cardCompany.getAttribute('title') || visibleText(cardCompany) : '') || firstText([
      '.sider-company .company-info a[title]',
      '.sider-company .company-info a',
      '.company-info .company-name',
      '.job-detail .company-name',
      '.job-boss-info .name'
    ]) || firstAttr(['.sider-company .company-info a[title]', '.company-info a[title]'], 'title');

    const locationText = firstText([
      '.job-area',
      '.job-primary .job-area',
      '.job-banner .job-area',
      '.job-detail .job-area',
      '.job-location',
      '[class*="job-area"]'
    ]);

    const salary = firstText([
      '.job-salary',
      '.job-primary .salary',
      '.job-banner .salary',
      '.job-detail .salary',
      '[class*="salary"]'
    ]);

    // JD：优先定位可见的「职位描述」标题，再读取其所在区块的正文，避免读到公司介绍或隐藏的旧节点
    const descriptionHeading = [...document.querySelectorAll('h2, h3, h4')]
      .find((element) => isVisible(element) && /^(职位描述|岗位描述|职位详情|岗位详情)$/.test(visibleText(element)));
    const descriptionSection = descriptionHeading
      ? descriptionHeading.closest('.job-detail-section, section, article')
      : null;
    const followingSiblings = [];
    for (let sibling = descriptionHeading && descriptionHeading.nextElementSibling;
      sibling && followingSiblings.length < 4;
      sibling = sibling.nextElementSibling) {
      followingSiblings.push(sibling);
    }
    const descriptionCandidates = [
      descriptionSection && descriptionSection.querySelector('.job-sec-text, .description-text, [class*="desc-text"]'),
      ...followingSiblings,
      descriptionHeading && descriptionHeading.parentElement &&
        descriptionHeading.parentElement.querySelector('.job-sec-text, .description-text, [class*="desc-text"]'),
      ...document.querySelectorAll('.job-detail > .job-detail-section .job-sec-text, .position-description .description-text')
    ];
    const descriptionElement = descriptionCandidates.find((candidate) =>
      candidate && isVisible(candidate) && visibleText(candidate).length >= 20 &&
      !candidate.matches('.job-label-list, .job-boss-info, .job-location, .company-info'));

    let jdText = descriptionElement ? visibleText(descriptionElement) : '';
    if (!jdText) {
      // 容错：没有明确标题时，取包含「岗位职责 / 任职要求」的可见区块
      const fallback = [...document.querySelectorAll('.job-sec-text, [class*="description"], [class*="job-detail"]')]
        .filter((node) => isVisible(node))
        .map((node) => visibleText(node))
        .filter((text) => text.length >= 40 && /(岗位职责|工作职责|任职要求|职位描述|岗位要求)/.test(text))
        .sort((a, b) => b.length - a.length)[0];
      jdText = fallback || '';
    }
    jdText = jdText.slice(0, 8000);

    const bodyText = visibleText(document.body);
    const warnings = [];
    if (!title || !company || jdText.length < 20) {
      warnings.push('未能完整识别岗位信息，请确认已选中具体岗位，或在下方手动补全标题、公司与 JD。');
    }
    if (isSearchPage && selectedPath) {
      warnings.push('搜索页右侧详情可能不是全文，请核对 JD，必要时打开「查看更多信息」后重新读取。');
    } else if (/登录查看完整内容|登录后查看完整内容|登录查看全部内容/.test(bodyText)) {
      warnings.push('职位描述可能被网站截断，请登录后重新读取或手动补全 JD。');
    }

    return {
      url,
      pageTitle: document.title,
      title,
      company,
      location: locationText.split('\n')[0] || locationText,
      salary: salary.split('\n')[0] || salary,
      jdText,
      warnings
    };
  }

  /* ------------------------- 通用页面兜底 ------------------------- */
  function extractGeneric() {
    const posting = readJobPosting() || {};
    const title = firstText(['h1', '[class*="job-title"]', '[class*="jobTitle"]', '[class*="position-name"]']) ||
      clean(document.title.split(/[-_|·—]/)[0] || '');
    const company = posting.company || firstText([
      '[class*="company-name"]',
      '[class*="companyName"]',
      '[class*="company"] [class*="name"]',
      'meta[name="author"]'
    ]) || metaContent(['og:site_name']);
    const locationText = posting.location || firstText([
      '[class*="job-location"]',
      '[class*="jobLocation"]',
      '[class*="location"]',
      '[class*="city"]'
    ]);
    const salary = posting.salary || firstText([
      '[class*="salary"]',
      '[class*="job-salary"]',
      '[class*="pay"]'
    ]);
    const jdCandidates = [
      posting.jdText,
      firstText([
        '[class*="job-description"]',
        '[class*="jobDescription"]',
        '[class*="job-detail"]',
        '[class*="jd"]',
        '[class*="description"]',
        'article',
        'main'
      ]),
      metaContent(['description', 'og:description', 'twitter:description'])
    ].filter(Boolean);
    const jdText = clean(jdCandidates.find((t) => t.length >= 40) || jdCandidates[0] || '').slice(0, 8000);
    const warnings = [];
    if (!title || !company || jdText.length < 20) {
      warnings.push('当前页面可能不是岗位详情页，已尽力读取可见内容，请在保存前手动补全信息。');
    }
    return {
      url: posting.url || location.href,
      pageTitle: document.title,
      title: clean(title),
      company: clean(company),
      location: clean(locationText).split('\n')[0] || '',
      salary: clean(salary).split('\n')[0] || '',
      jdText,
      warnings
    };
  }

  try {
    const host = String(location.hostname || '').toLowerCase();
    const result = /(^|\.)zhipin\.com$/.test(host) ? extractZhipin() : extractGeneric();
    // 通用字段为空时用 JSON-LD / 通用选择器补齐
    const posting = readJobPosting() || {};
    if (!result.title) result.title = posting.title || '';
    if (!result.company) result.company = posting.company || metaContent(['og:site_name']);
    if (!result.location) result.location = posting.location || '';
    if (!result.salary) result.salary = posting.salary || '';
    if (!result.jdText) result.jdText = posting.jdText || metaContent(['description', 'og:description']);
    return result;
  } catch (err) {
    return {
      url: location.href,
      pageTitle: document.title,
      title: '',
      company: '',
      location: '',
      salary: '',
      jdText: '',
      warnings: [`读取页面失败：${(err && err.message) || '未知错误'}，请手动填写岗位信息。`]
    };
  }
})();
