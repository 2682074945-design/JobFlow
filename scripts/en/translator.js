/* JobFlow English demo UI translator (independent resource for GitHub Pages demo).
 * Translates rendered Chinese DOM text and accessible attributes using the bundled
 * English pattern map. The local Chinese workbench does not load this file. */
(function () {
  'use strict';
  var DATA = window.__JF_EN__ || {};
  var MAP = DATA.map || {};
  var TOK = /[A-Za-z0-9][A-Za-z0-9@._&()'’/+\-:%, ]*/g;
  var CJK = /[\u4e00-\u9fff]/;
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'content'];
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1 };
  var missing = [];
  var missingSeen = {};
  var translating = false;
  window.__JOBFLOW_EN__ = true;
  var SPECIAL = [
    {
      re: /^简历：([\s\S]+?)（发送快照）\s*· 面试 (\d+) 轮\s*· 更新于 ([\s\S]+)$/,
      fn: function (m) { return 'Resume: ' + m[1] + ' (sent snapshot) · Interviews: ' + m[2] + ' · Updated ' + m[3]; }
    },
    {
      re: /^简历：([\s\S]+?)\s*· 面试 (\d+) 轮\s*· 更新于 ([\s\S]+)$/,
      fn: function (m) { return 'Resume: ' + (m[1] === '未绑定简历' ? 'No resume linked' : m[1]) + ' · Interviews: ' + m[2] + ' · Updated ' + m[3]; }
    },
    {
      re: /^整体匹配度(较高|中等|良好)：已匹配 (\d+)\/(\d+) 个关键词（([^）]*)）(?:，差距主要在 ([^。]+))?。$/,
      fn: function (m) {
        var level = m[1] === '较高' ? 'Strong' : (m[1] === '良好' ? 'Good' : 'Moderate');
        return level + ' match: matched ' + m[2] + '/' + m[3] + ' keywords (' + m[4] + ')' + (m[5] ? '; main gaps: ' + m[5] : '') + '.';
      }
    },
    {
      re: /^您好！我是([\s\S]+?)，看到([\s\S]+?)正在招聘([\s\S]+?)，非常感兴趣。我曾在([\s\S]+?)担任([\s\S]+?)，积累了一定的实操经验。我具备 ([\s\S]+?) 等相关能力，与岗位要求比较匹配。附件是我的简历，期待有机会和您进一步沟通，谢谢！$/,
      fn: function (m) { return 'Hello! I\'m ' + m[1] + ' and I\'m very interested in the ' + m[3] + ' opening at ' + m[2] + '. I worked at ' + m[4] + ' as ' + (/^[aeiou]/i.test(m[5]) ? 'an ' : 'a ') + m[5] + ' and built practical experience. I have hands-on skills in ' + cleanList(m[6]) + ' that fit the role. My resume is attached; I\'d welcome the chance to talk further. Thank you!'; }
    },
    {
      re: /^补充或强化与「([^」]+)」相关的真实经历或技能说明$/,
      fn: function (m) { return 'Add or strengthen real experience or skill details related to “' + cleanList(m[1]) + '”.'; }
    },
    {
      re: /^在摘要中明确写出应聘「([^」]+)」的意愿与匹配点$/,
      fn: function (m) { return 'State your interest in the “' + m[1] + '” role and your fit clearly in the summary.'; }
    },
    {
      re: /^有 (\d+) 条补充建议：([\s\S]+)$/,
      fn: function (m) { return m[1] + ' suggested addition(s): ' + translateText(m[2]); }
    },
    {
      re: /^\[建议补充：([\s\S]+)\]$/,
      fn: function (m) { return '[Suggested addition: ' + translateText(m[1]) + ']'; }
    },
    {
      re: /^整体优化（本地规则）已直接进入草稿 · 改动 (\d+) 处$/,
      fn: function (m) { return 'Full optimization (local rules) applied directly to the draft · ' + m[1] + ' changes'; }
    },
    {
      re: /^(.+?)（优化简历）$/,
      fn: function (m) { return m[1] + ' (Optimized)'; }
    },
    {
      re: /^(.+?)（定制简历）$/,
      fn: function (m) { return m[1] + ' (Tailored)'; }
    },
    {
      re: /^确定删除「([\s\S]+?)」的投递记录吗？阶段历史与面试轮次将一并删除，且不可恢复。$/,
      fn: function (m) { return 'Delete the application for “' + m[1] + '”? Stage history and interview rounds will also be deleted and cannot be recovered.'; }
    },
    {
      re: /^进度：第 ([\d\s/]+) 题 · (?:本场使用|出题依据)：(.*?)(?:（本场锁定）)?$/,
      fn: function (m) { return 'Progress: question ' + m[1].trim() + ' · ' + (m[2].indexOf('个人经历库') >= 0 ? 'Using: experience library' : m[2].indexOf('本场使用') >= 0 ? m[2] : 'Question source: ' + m[2]); }
    },
    {
      re: /^进度：第 ([\d\s/]+) 题 · 本场使用：(.*)$/,
      fn: function (m) { return 'Progress: question ' + m[1].trim() + ' · Using: ' + m[2]; }
    },
    {
      re: /^结束时间：([\s\S]+?) · 已作答 (\d+) 题 · (?:出题依据|本场使用)：([\s\S]+)$/,
      fn: function (m) { return 'Ended: ' + m[1] + ' · Answered: ' + m[2] + ' · Question source: ' + m[3]; }
    },
    {
      re: /^你好，欢迎参加(.+?)「(.+?)」岗位的(.+?)模拟面试。请先用 (\d+) 分钟做个自我介绍，重点讲讲你的经历以及与这个岗位的匹配点。$/,
      fn: function (m) { return 'Hello, welcome to the ' + m[3] + ' mock interview for the ' + m[2] + ' role at ' + m[1] + '. Please start with a ' + m[4] + '-minute self-introduction focusing on your experience and fit for this role.'; }
    },
    {
      re: /^你好，欢迎参加本次(.+?)模拟面试。请先用 (\d+) 分钟做个自我介绍，重点讲讲你的经历、优势和求职方向。$/,
      fn: function (m) { return 'Hello, welcome to this ' + m[1] + ' mock interview. Please start with a ' + m[2] + '-minute self-introduction covering your experience, strengths, and target direction.'; }
    },
    {
      re: /^在([\s\S]+?)的经历中，你提到「([\s\S]+?)」，你承担了哪些核心职责？哪一项成果最能代表你的能力？$/,
      fn: function (m) { return 'In your role as ' + m[1] + ', you mentioned “' + m[2] + '”. What were your core responsibilities, and which result best shows your ability?'; }
    },
    {
      re: /^在([\s\S]+?)的经历中，「([\s\S]+?)」，你承担了哪些核心职责？哪一项成果最能代表你的能力？$/,
      fn: function (m) { return 'In your role as ' + m[1] + ', you mentioned “' + m[2] + '”. What were your core responsibilities, and which result best shows your ability?'; }
    },
    {
      re: /^请具体讲讲([\s\S]+?)这个项目：([\s\S]*?)你个人负责哪部分？遇到的最大困难是什么，最后结果如何？$/,
      fn: function (m) { return 'Tell me about the ' + m[1] + ' project. ' + m[2] + 'Which part did you own? What was the hardest challenge, and what was the final result?'; }
    },
    {
      re: /^你的简历摘要提到「([\s\S]+?)」，请举一个具体例子来证明这一点。$/,
      fn: function (m) { return 'Your resume summary says “' + m[1] + '”. Give one concrete example that proves it.'; }
    },
    {
      re: /^结合([\s\S]+?)「([\s\S]+?)」的要求，你认为自己在 ([\s\S]+?) 方面最匹配的地方是什么？能用一个具体例子说明吗？$/,
      fn: function (m) { return 'Given the requirements for ' + m[2] + ' at ' + m[1] + ', where do you fit best in ' + cleanList(m[3]) + '? Give one concrete example.'; }
    },
    {
      re: /^岗位职责中提到「([\s\S]+?)」。如果入职后由你负责这部分工作，你会如何入手？$/,
      fn: function (m) { return 'The responsibilities mention “' + m[1] + '”. If you owned this work after joining, how would you approach it?'; }
    },
    {
      re: /^针对「([\s\S]+?)」日常工作中常见的一个难点，请结合你的经验讲讲你的分析思路和解决过程。$/,
      fn: function (m) { return 'Pick a common day-to-day challenge for a ' + m[1] + '. Based on your experience, explain your analysis and how you would solve it.'; }
    },
    {
      re: /^你的经历里有一些与「([\s\S]+?)」并不直接相关的地方，我们为什么要录用你，而不是背景更匹配的候选人？$/,
      fn: function (m) { return 'Some of your experience is not directly related to the ' + m[1] + ' role. Why should we hire you over a candidate with a closer background?'; }
    },
    {
      re: /^已进入原题复练，仅独立作答计入进步对比$/,
      fn: function () { return 'Original-question retry started; only independent answers count toward progress comparison'; }
    },
    {
      re: /^已解析：姓名「([\s\S]+?)」 · (\d+) 项技能 · (\d+) 段经历 · 已自动适配排版(?: · (\d+) 条核对提示)?$/,
      fn: function (m) { return 'Parsed: name “' + m[1] + '” · ' + m[2] + ' skills · ' + m[3] + ' experience items · layout auto-fitted' + (m[4] ? ' · ' + m[4] + ' note(s) to check' : ''); }
    },
    {
      re: /^章节「([\s\S]+?)」的条目起始行前存在未识别归属的正文，已保留在首条中，请核对。$/,
      fn: function (m) { return 'Text with no clear section was found before the first item in section “' + m[1] + '”; it was kept in the first item—please check.'; }
    },
    {
      re: /^已解析并填入经历库，有 (\d+) 条核对提示，请查看$/,
      fn: function (m) { return 'Parsed and filled into the experience library with ' + m[1] + ' item(s) to check'; }
    },
    {
      re: /^已自定义顺序 · ([\s\S]+?)…$/,
      fn: function (m) { return 'Custom order · ' + m[1] + '…'; }
    },
    {
      re: /^删除岗位 ([\s\S]+)$/,
      fn: function () { return 'Delete job'; }
    },
    {
      re: /^确定删除岗位「([\s\S]+?)」吗？该操作不可撤销。该岗位的投递记录会保留在投递看板（显示为「未知岗位」），关联的定制简历会归入「岗位已删」；如需一并清理，请先在投递看板删除对应投递记录。$/,
      fn: function (m) { return 'Delete the job “' + m[1] + '”? This cannot be undone. Its application stays on the board (shown as “Unknown role”), and linked tailored resumes move to “Role deleted.” To remove it completely, delete the application first.'; }
    },
    {
      re: /^草稿已修改（累计 (\d+) 处未保存）$/,
      fn: function (m) { return 'Draft changed (' + m[1] + ' unsaved edits)'; }
    },
    {
      re: /^全部链接 \((\d+)\)$/,
      fn: function (m) { return 'All links (' + m[1] + ')'; }
    },
    {
      re: /^草稿与基线一致 · 锁定 (\d+) 处$/,
      fn: function (m) { return 'Draft matches baseline · ' + m[1] + ' locked'; }
    },
    {
      re: /^请先在左侧预览或右侧编辑区选中同一行正文文字（支持自动折行），再点击 B \/ U$/,
      fn: function () { return 'Select text on the same line in the left preview or right editor (wrapped lines supported), then click B / U.'; }
    },
    {
      re: /^已锁定该范围，后续 AI 改写与压缩会自动跳过$/,
      fn: function () { return 'Scope locked; future AI rewrites and compression will skip it automatically.'; }
    },
    {
      re: /^已添加一行，直接输入文字即可；选中文字后可用 B \/ U 设置格式$/,
      fn: function () { return 'Line added—just type; select text to format it with B / U.'; }
    },
    {
      re: /^当前编辑对象：简历「([\s\S]+)」$/,
      fn: function (m) { return 'Editing: resume “' + m[1] + '”'; }
    },
    {
      re: /^简历 · 已保存 · ([\s\S]+)$/,
      fn: function (m) { return 'Resume · Saved · ' + m[1]; }
    },
    {
      re: /^当前预览：主简历「([\s\S]+)」$/,
      fn: function (m) { return 'Previewing: master resume “' + m[1] + '”'; }
    },
    {
      re: /^当前预览：定制版「([\s\S]+)」 · ([\s\S]+)$/,
      fn: function (m) { return 'Previewing: tailored “' + m[1] + '” · ' + m[2]; }
    },
    {
      re: /^当前预览：优化版「([\s\S]+)」 · ([\s\S]+)$/,
      fn: function (m) { return 'Previewing: optimized “' + m[1] + '” · ' + m[2]; }
    },
    {
      re: /^作用对象：简历「([\s\S]+?)」(（将参考关联岗位关键词）)?$/,
      fn: function (m) { return 'Applies to: resume “' + m[1] + '”' + (m[2] ? ' (will use the linked role keywords)' : ''); }
    },
    {
      re: /^主简历 · (v\d+) · 上次更新 ([\s\S]+)$/,
      fn: function (m) { return 'Master Resume · ' + m[1] + ' · Updated ' + m[2]; }
    },
    {
      re: /^定制版 · (v\d+) · 上次更新 ([\s\S]+)$/,
      fn: function (m) { return 'Tailored · ' + m[1] + ' · Updated ' + m[2]; }
    },
    {
      re: /^优化版 · (v\d+) · 上次更新 ([\s\S]+)$/,
      fn: function (m) { return 'Optimized · ' + m[1] + ' · Updated ' + m[2]; }
    },
    {
      re: /^([\s\S]+?) · ([\s\S]+?) · 共 (\d+) 版$/,
      fn: function (m) { return m[1] + ' · ' + m[2] + ' · ' + m[3] + ' version(s)'; }
    },
    {
      re: /^未归类 · 共 (\d+) 版$/,
      fn: function (m) { return 'Uncategorized · ' + m[1] + ' version(s)'; }
    },
    {
      re: /^导出\s*([\x20-\x7e\u00b7]+)$/,
      fn: function (m) { return 'Export ' + m[1].trim(); }
    },
    {
      re: /^单段经历 · ([\s\S]+)$/,
      fn: function (m) { return 'Single experience · ' + m[1]; }
    },
    {
      re: /^定制简历 · ([\s\S]+?)（([\s\S]+?)）$/,
      fn: function (m) { return 'Tailored resume · ' + m[1] + ' (' + m[2] + ')'; }
    },
    {
      re: /^已生成定制简历「定制简历 · ([\s\S]+?)（([\s\S]+?)）」，可点击「到简历页查看」继续编辑$/,
      fn: function (m) { return 'Tailored resume “Tailored resume · ' + m[1] + ' (' + m[2] + ')” created. Click “View on Resume page” to keep editing.'; }
    },
    {
      re: /^点击阶段卡片可筛选看板；再次点击已选阶段恢复全部。当前筛选：([\s\S]+)$/,
      fn: function (m) { return 'Click a stage card to filter the board; click the selected stage again to show all. Current filter: ' + m[1]; }
    },
    {
      re: /^。核心优势：([\s\S]+)。$/,
      fn: function (m) { return '. Core strengths: ' + cleanList(m[1]) + '.'; }
    },
    {
      re: /^\[Suggested addition: ([\s\S]+)\]$/,
      fn: function (m) { return '[Suggested addition: ' + translateText(m[1]) + ']'; }
    },
    {
      re: /^(\d+) 题$/,
      fn: function (m) { return m[1] + (m[1] === '1' ? ' question' : ' questions'); }
    },
    {
      re: /^共 (\d+) 个岗位$/,
      fn: function (m) { return m[1] + (m[1] === '1' ? ' job' : ' jobs'); }
    },
    {
      re: /^已作答 (\d+) 题$/,
      fn: function (m) { return m[1] + ' answered'; }
    },
    {
      re: /^上传后仅保存在该简历版本；不单独上传时预览默认沿用个人经历库证件照。建议 (\d+) 寸\/(\d+) 寸证件照，([^，]+)，≤([^。]+)。$/,
      fn: function (m) { return 'Uploaded photos are kept with this resume version only; if you do not upload one, the preview uses the experience library photo. Recommended: ' + m[1] + '-inch/' + m[2] + '-inch ID photo, ' + m[3] + ', ≤' + m[4] + '.'; }
    }
  ];
  function cleanList(s) { return String(s || '').replace(/、/g, ', '); }
  var TERMS = [
    ['个人经历库', 'experience library'],
    ['（本场锁定）', ' (locked for this session)'],
    ['HR面', 'HR round'],
    ['二面', 'Round 2'],
    ['一面', 'Round 1'],
    ['综合练习', 'General practice'],
    ['综合', 'General'],
    ['旧版评分', 'legacy scoring'],
    ['模板：', 'Template: '],
    ['求职者', 'Applicant'],
    ['贵公司', 'your company'],
    ['该岗位', 'this role'],
    ['待投递', 'To apply'],
    ['已沟通', 'Contacted'],
    ['已发简历', 'Resume sent'],
    ['面试中', 'Interviewing'],
    ['未通过', 'Rejected'],
    ['未归类', 'Uncategorized'],
    ['主简历', 'Master Resume'],
    ['优化版', 'Optimized'],
    ['定制版', 'Tailored']
  ];
  function applyTerms(s) {
    var out = String(s || '');
    for (var i = 0; i < TERMS.length; i++) {
      if (out.indexOf(TERMS[i][0]) >= 0) out = out.split(TERMS[i][0]).join(TERMS[i][1]);
    }
    return out;
  }
  var WEEKDAYS_EN = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  var DATE_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})日\s*(?:星期[一二三四五六日天])?$/;

  function recordMissing(text) {
    if (!CJK.test(text)) return;
    if (missingSeen[text]) return;
    missingSeen[text] = 1;
    missing.push(text);
    if (typeof console !== 'undefined') console.warn('[i18n] untranslated:', text);
  }

  function tokenize(s) {
    var out = '';
    var params = [];
    var last = 0;
    var m;
    TOK.lastIndex = 0;
    while ((m = TOK.exec(s)) !== null) {
      out += s.slice(last, m.index);
      var tok = m[0];
      var trimmed = tok.replace(/ +$/, '');
      var trail = tok.slice(trimmed.length);
      params.push(trimmed);
      out += '{' + params.length + '}';
      if (trail) out += trail;
      last = m.index + tok.length;
    }
    out += s.slice(last);
    return { key: out, params: params };
  }

  function fill(template, params) {
    return template.replace(/\{(\d+)\}/g, function (m, n) {
      var idx = Number(n) - 1;
      return idx >= 0 && idx < params.length ? params[idx] : m;
    });
  }

  function translateText(raw) {
    if (typeof raw !== 'string' || !raw || !CJK.test(raw)) return raw;
    var m = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!m) return raw;
    var core = m[2];
    if (!core) return raw;
    for (var si = 0; si < SPECIAL.length; si++) {
      var sm = core.match(SPECIAL[si].re);
      if (sm) return m[1] + applyTerms(SPECIAL[si].fn(sm)) + m[3];
    }
    var dm = core.match(DATE_RE);
    if (dm) {
      var d = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]));
      if (!isNaN(d.getTime())) {
        var months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
        return m[1] + WEEKDAYS_EN[d.getDay()] + ', ' + months[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() + m[3];
      }
    }
    var t = tokenize(core);
    var hit = MAP[t.key];
    if (hit === undefined) {
      recordMissing(core);
      return raw;
    }
    var translated = applyTerms(fill(hit, t.params));
    if (!translated) return raw;
    return m[1] + translated + m[3];
  }

  function skipElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (SKIP_TAGS[el.tagName]) return true;
    if (el.getAttribute && el.getAttribute('contenteditable') === 'true') return true;
    if (el.closest && el.closest('[data-no-i18n]')) return true;
    return false;
  }

  function skipAttrs(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'NOSCRIPT') return true;
    if (el.closest && el.closest('[data-no-i18n]')) return true;
    return false;
  }

  function translateTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    var parent = node.parentElement;
    if (!parent || skipElement(parent)) return;
    var old = node.nodeValue;
    if (!old || !CJK.test(old)) return;
    var next = translateText(old);
    if (next !== old) {
      try { node.nodeValue = next; } catch (e) { /* ignore */ }
    }
  }


  function translateValue(el) {
    if (!el || el.nodeType !== 1) return;
    var tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
    if (document.activeElement === el) return;
    var v = el.value;
    if (typeof v !== 'string' || !CJK.test(v)) return;
    var next = translateText(v);
    if (next !== v) {
      try { el.value = next; } catch (e) { /* ignore */ }
    }
  }

  function translateAttrs(el) {
    if (!el || el.nodeType !== 1 || skipAttrs(el)) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var name = ATTRS[i];
      if (name === 'content' && (!el.tagName || el.tagName !== 'META')) continue;
      var val = el.getAttribute && el.getAttribute(name);
      if (!val || !CJK.test(val)) continue;
      var next = translateText(val);
      if (next !== val) el.setAttribute(name, next);
    }
  }

  function translateTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { translateTextNode(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      translateAttrs(root);
      translateValue(root);
      if (skipElement(root)) return;
    }
    if (root.querySelectorAll) {
      var controls = root.querySelectorAll('input, textarea');
      for (var ci = 0; ci < controls.length; ci++) translateValue(controls[ci]);
    }
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === 3) translateTextNode(node);
      else if (node.nodeType === 1) translateAttrs(node);
    }
  }

  function run() {
    if (translating) return;
    translating = true;
    try {
      document.documentElement.setAttribute('lang', 'en');
      var meta = document.querySelector('meta[name="description"]');
      if (meta) {
        var desc = meta.getAttribute('content') || '';
        if (CJK.test(desc)) meta.setAttribute('content', translateText(desc));
      }
      translateTree(document.head);
      translateTree(document.body);
    } finally {
      translating = false;
    }
  }

  function observe() {
    var mo = new MutationObserver(function (records) {
      if (translating) return;
      translating = true;
      try {
        for (var i = 0; i < records.length; i++) {
          var r = records[i];
          if (r.type === 'characterData') {
            translateTextNode(r.target);
          } else if (r.type === 'attributes') {
            translateAttrs(r.target);
          } else if (r.type === 'childList') {
            for (var j = 0; j < r.addedNodes.length; j++) {
              var n = r.addedNodes[j];
              if (n.nodeType === 3) translateTextNode(n);
              else if (n.nodeType === 1) translateTree(n);
            }
          }
        }
      } finally {
        translating = false;
      }
    });
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS
    });
    window.addEventListener('DOMContentLoaded', run);
    window.addEventListener('load', run);
    run();
  }

  window.__JF_MISSING__ = missing;
  window.__JF_TRANSLATE__ = translateText;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', observe, { once: true });
  } else {
    observe();
  }
})();
