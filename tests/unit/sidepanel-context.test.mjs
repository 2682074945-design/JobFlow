// 侧边栏岗位身份守卫纯函数单测：URL 归一化、页面身份比较、连接胶囊短地址
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeContextUrl,
  compareJobContext,
  displayBaseShort,
  sanitizeJobUrl
} from '../../apps/extension/sidepanel-lib.js';

test('normalizeContextUrl：忽略查询串、hash 与末尾斜杠', () => {
  assert.equal(
    normalizeContextUrl('https://www.zhipin.com/job_detail/a.html?ka=secret&lid=1#top'),
    'https://www.zhipin.com/job_detail/a.html'
  );
  assert.equal(
    normalizeContextUrl('https://www.zhipin.com/job_detail/a.html/'),
    'https://www.zhipin.com/job_detail/a.html'
  );
  assert.equal(normalizeContextUrl(''), '');
});

test('compareJobContext：同一岗位通过，换标签/换 URL/站内换岗均阻止', () => {
  const expected = {
    tabId: 7,
    url: 'https://www.zhipin.com/job_detail/a.html',
    pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
    title: 'AI 产品经理',
    company: '澄光智能科技有限公司'
  };
  assert.equal(compareJobContext(expected, {
    tabId: 7,
    url: 'https://www.zhipin.com/job_detail/a.html?ka=temporary',
    pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
    title: 'AI 产品经理',
    company: '澄光智能科技有限公司'
  }).ok, true);

  const tabSwitched = compareJobContext(expected, {
    tabId: 8,
    url: 'https://www.zhipin.com/job_detail/a.html',
    pageTitle: 'AI 产品经理_澄光智能科技有限公司招聘-BOSS直聘',
    title: 'AI 产品经理',
    company: '澄光智能科技有限公司'
  });
  assert.equal(tabSwitched.ok, false);
  assert.equal(tabSwitched.reason, 'tab-switched');

  const urlChanged = compareJobContext(expected, {
    tabId: 7,
    url: 'https://www.zhipin.com/job_detail/b.html',
    pageTitle: '增长产品经理_青柚互动科技有限公司招聘-BOSS直聘',
    title: '增长产品经理',
    company: '青柚互动科技有限公司'
  });
  assert.equal(urlChanged.ok, false);
  assert.equal(urlChanged.reason, 'url-changed');

  // 同标签、同 URL 的站内动态换岗：标题/公司变化必须阻止
  const spaChanged = compareJobContext(expected, {
    tabId: 7,
    url: 'https://www.zhipin.com/job_detail/a.html',
    pageTitle: '增长产品经理_青柚互动科技有限公司招聘-BOSS直聘',
    title: '增长产品经理',
    company: '青柚互动科技有限公司'
  });
  assert.equal(spaChanged.ok, false);
  assert.equal(spaChanged.reason, 'job-changed');

  // 只读不到标题/公司时，用页面标题确认
  const titleOnly = compareJobContext(
    { tabId: 7, url: 'https://example.com/job/1', pageTitle: '示例岗位 - 示例公司', title: '', company: '' },
    { tabId: 7, url: 'https://example.com/job/1', pageTitle: '示例岗位 - 示例公司', title: '', company: '' }
  );
  assert.equal(titleOnly.ok, true);

  // 探测不到任何身份信息时不能确认
  const unconfirmed = compareJobContext(
    { tabId: 7, url: 'https://example.com/job/1', pageTitle: '', title: 'AI 产品经理', company: '澄光智能' },
    { tabId: 7, url: 'https://example.com/job/1', pageTitle: '', title: '', company: '' }
  );
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.reason, 'unconfirmed');

  const noObserved = compareJobContext(expected, null);
  assert.equal(noObserved.ok, false);
  assert.equal(noObserved.reason, 'unconfirmed');
});

test('displayBaseShort：连接胶囊只显示端口或主机，避免截断关键端口', () => {
  assert.equal(displayBaseShort('http://127.0.0.1:4173'), ':4173');
  assert.equal(displayBaseShort('http://127.0.0.1:4180'), ':4180');
  assert.equal(displayBaseShort('https://workbench.example.com'), 'workbench.example.com');
  assert.equal(displayBaseShort('not-a-url'), 'not-a-url');
});

test('sanitizeJobUrl：保留岗位 URL 路径并去掉追踪参数（既有行为回归）', () => {
  assert.equal(
    sanitizeJobUrl('https://www.zhipin.com/job_detail/a.html?ka=secret&lid=1&utm_source=x'),
    'https://www.zhipin.com/job_detail/a.html'
  );
});
