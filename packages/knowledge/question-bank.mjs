// 本地结构化中文面试知识库：纯数据 + 纯函数，无外部依赖。
// 供模拟面试出题（interview.start 的 knowledge 题目池）与本地兜底出题使用。

export const QUESTION_BANK = [
  // ---------- 通用行为面（12） ----------
  { id: 'qb-beh-01', topic: '通用行为面', kind: 'behavior', text: '请用 STAR 法则讲一个你最有成就感的项目：当时的背景是什么，你具体做了什么，结果如何？', tags: ['behavior', 'star', '项目', '成就'] },
  { id: 'qb-beh-02', topic: '通用行为面', kind: 'behavior', text: '请分享一次你与同事或上级意见不一致的经历，你是如何沟通并推动达成一致的？', tags: ['behavior', '冲突', '沟通', '协作'] },
  { id: 'qb-beh-03', topic: '通用行为面', kind: 'behavior', text: '讲一次你经历过的失败或明显的挫折，你从中复盘出了什么，后来又做了哪些改变？', tags: ['behavior', '失败', '复盘', '成长'] },
  { id: 'qb-beh-04', topic: '通用行为面', kind: 'behavior', text: '你认为自己最大的优势是什么？请结合一件具体的事说明，并坦诚说说你目前的短板。', tags: ['behavior', '优势', '劣势', '自我认知'] },
  { id: 'qb-beh-05', topic: '通用行为面', kind: 'behavior', text: '当你同时面对多项紧急任务、时间又不够时，你通常怎么判断优先级并安排节奏？', tags: ['behavior', '优先级', '时间管理', '压力'] },
  { id: 'qb-beh-06', topic: '通用行为面', kind: 'behavior', text: '请举一个你主动发现并解决“职责之外”问题的例子，你当时为什么愿意多做一步？', tags: ['behavior', '主动性', '责任心'] },
  { id: 'qb-beh-07', topic: '通用行为面', kind: 'behavior', text: '你有过在很短时间内快速学习一项新技能或新工具的经历吗？你是怎么学、怎么验证学会了的？', tags: ['behavior', '学习能力', '快速上手'] },
  { id: 'qb-beh-08', topic: '通用行为面', kind: 'behavior', text: '请讲一次你根据数据或用户反馈调整方案的经历，你参考了什么信息，最后效果怎么样？', tags: ['behavior', '数据', '反馈', '迭代'] },
  { id: 'qb-beh-09', topic: '通用行为面', kind: 'behavior', text: '在项目交付压力很大、甚至临近截止时，你有过一次差点“翻车”的经历吗？你是怎么补救的？', tags: ['behavior', '压力', '交付', '风险'] },
  { id: 'qb-beh-10', topic: '通用行为面', kind: 'behavior', text: '你收到过最让你不舒服的一条负面反馈是什么？你当时怎么想，之后又是怎么改进的？', tags: ['behavior', '反馈', '抗压', '成长'] },
  { id: 'qb-beh-11', topic: '通用行为面', kind: 'behavior', text: '请讲一次你推动跨部门或跨团队协作的经历，遇到的最大阻力是什么，你是如何推进落地的？', tags: ['behavior', '跨团队', '推进', '协作'] },
  { id: 'qb-beh-12', topic: '通用行为面', kind: 'behavior', text: '如果入职后发现工作内容与预期有落差，或者需要重复做一些基础工作，你会怎么调整自己？', tags: ['behavior', '心态', '适应', '期望管理'] },

  // ---------- 求职动机 / HR 面（8） ----------
  { id: 'qb-mot-01', topic: '求职动机', kind: 'job', text: '你为什么考虑这次换工作（或选择这个岗位方向）？最看重下一份工作的哪一点？', tags: ['motivation', '求职动机', '职业选择'] },
  { id: 'qb-mot-02', topic: '求职动机', kind: 'job', text: '你对我们公司以及这个岗位有多少了解？是什么吸引你来应聘？', tags: ['motivation', '公司', '岗位理解'] },
  { id: 'qb-mot-03', topic: '求职动机', kind: 'job', text: '你如何理解这个岗位的核心职责？你认为它最重要的产出是什么？', tags: ['motivation', '岗位理解', '职责'] },
  { id: 'qb-mot-04', topic: '求职动机', kind: 'job', text: '未来 1 到 3 年，你的职业规划是什么？你希望在这段经历里获得什么成长？', tags: ['motivation', '职业规划', '成长'] },
  { id: 'qb-mot-05', topic: '求职动机', kind: 'job', text: '对照岗位要求，你觉得自己最匹配的两三点是什么？哪一点还需要入职后补足？', tags: ['motivation', '匹配度', '自我评估'] },
  { id: 'qb-mot-06', topic: '求职动机', kind: 'job', text: '你更喜欢什么样的团队氛围和工作方式？如果团队节奏和你习惯的不一样，你会怎么办？', tags: ['motivation', '团队', '工作方式'] },
  { id: 'qb-mot-07', topic: '求职动机', kind: 'job', text: '你对薪资和汇报关系有什么期望？在最终决定时，你会优先考虑哪些因素？', tags: ['motivation', '薪资', '期望'] },
  { id: 'qb-mot-08', topic: '求职动机', kind: 'reverse', text: '面试接近尾声，你还有什么想问我们的吗？请结合岗位、团队或业务提出 1 到 2 个反问。', tags: ['motivation', '反问', 'reverse'] },

  // ---------- 产品（8） ----------
  { id: 'qb-pm-01', topic: '产品', kind: 'technical', text: '如果让你从零设计一款面向大学生的效率工具，你会怎么确定第一版要做的需求？', tags: ['产品', 'product', '需求', '优先级', '0到1'] },
  { id: 'qb-pm-02', topic: '产品', kind: 'technical', text: '面对一堆需求和有限的研发资源，你通常用什么标准判断一个功能“该不该做”？', tags: ['产品', 'product', '需求', '优先级', '价值评估'] },
  { id: 'qb-pm-03', topic: '产品', kind: 'technical', text: '某个核心功能上线后，你的核心指标反而下降了，你会如何一步步排查原因？', tags: ['产品', 'product', '指标', '数据分析', '排查'] },
  { id: 'qb-pm-04', topic: '产品', kind: 'technical', text: '你如何做用户访谈和需求验证，避免把用户“嘴上说的”直接当成真实需求？', tags: ['产品', 'product', '用户研究', '需求验证'] },
  { id: 'qb-pm-05', topic: '产品', kind: 'technical', text: '做竞品分析时，你会关注哪些维度？如何让竞品分析真正指导自己的产品决策？', tags: ['产品', 'product', '竞品分析', '决策'] },
  { id: 'qb-pm-06', topic: '产品', kind: 'technical', text: '一份让研发和设计都愿意照着做的 PRD 应该包含哪些内容？你怎么处理其中的边界情况？', tags: ['产品', 'product', 'prd', '文档', '需求'] },
  { id: 'qb-pm-07', topic: '产品', kind: 'technical', text: '0 到 1 的产品和 1 到 N 的产品，在思考方式和工作重点上有什么不同？', tags: ['产品', 'product', '0到1', '增长'] },
  { id: 'qb-pm-08', topic: '产品', kind: 'technical', text: '当用户体验目标和商业变现目标冲突时，你会如何做取舍并用数据验证？', tags: ['产品', 'product', '用户体验', '商业化'] },

  // ---------- 运营（8） ----------
  { id: 'qb-ops-01', topic: '运营', kind: 'technical', text: '请设计一个拉新活动的完整方案，并说明你会用哪些指标衡量活动效果。', tags: ['运营', 'operation', '拉新', '活动', '指标'] },
  { id: 'qb-ops-02', topic: '运营', kind: 'technical', text: '如果某产品的用户增长连续两个月放缓，你会从哪些角度拆解问题并提出动作？', tags: ['运营', 'operation', '用户增长', '增长', '拆解'] },
  { id: 'qb-ops-03', topic: '运营', kind: 'technical', text: '内容运营如何选题、排期和复盘？你怎样判断一篇内容的好坏而不只看阅读量？', tags: ['运营', 'operation', '内容运营', '复盘'] },
  { id: 'qb-ops-04', topic: '运营', kind: 'technical', text: '一个新社群从 0 到 1 冷启动，你会怎么设计入群门槛、日常促活和退出机制？', tags: ['运营', 'operation', '社群', '冷启动', '私域'] },
  { id: 'qb-ops-05', topic: '运营', kind: 'technical', text: '怎么计算一场活动的投入产出比（ROI）？如果 ROI 不达预期，你会怎么优化？', tags: ['运营', 'operation', 'roi', '活动', '成本'] },
  { id: 'qb-ops-06', topic: '运营', kind: 'technical', text: '当产品的新用户次日留存明显下降时，作为运营你会如何排查并设计召回或促活方案？', tags: ['运营', 'operation', '留存', '促活', '召回'] },
  { id: 'qb-ops-07', topic: '运营', kind: 'technical', text: '如果让你写一份季度运营方案，你会包含哪些部分？目标和资源不匹配时怎么办？', tags: ['运营', 'operation', '运营方案', '目标'] },
  { id: 'qb-ops-08', topic: '运营', kind: 'technical', text: '如何设计一条从公域引流到私域转化的用户路径？每个环节你会关注什么数据？', tags: ['运营', 'operation', '私域', '转化', '漏斗'] },

  // ---------- 数据分析（9） ----------
  { id: 'qb-da-01', topic: '数据分析', kind: 'technical', text: '某个核心指标突然下降了 15%，你会如何拆解定位原因？请说出你的分析步骤。', tags: ['数据分析', 'data', 'sql', '指标', '归因'] },
  { id: 'qb-da-02', topic: '数据分析', kind: 'technical', text: '如果需要你为一个业务从零搭建指标体系，你会遵循什么原则？如何区分核心指标和过程指标？', tags: ['数据分析', 'data', '指标体系', '指标', '北极星'] },
  { id: 'qb-da-03', topic: '数据分析', kind: 'technical', text: '请介绍一次你设计或分析过的 AB 实验：如何确定样本量、观察周期和判断显著性的标准？', tags: ['数据分析', 'data', 'ab测试', '实验', '统计'] },
  { id: 'qb-da-04', topic: '数据分析', kind: 'technical', text: '在 SQL 里，你如何计算用户的次日留存或连续登录天数？请讲讲你的思路或写法。', tags: ['数据分析', 'data', 'sql', '留存', '窗口函数'] },
  { id: 'qb-da-05', topic: '数据分析', kind: 'technical', text: '留存分析、漏斗分析和同期群分析分别适合回答什么问题？能各举一个业务例子吗？', tags: ['数据分析', 'data', '留存', '漏斗', '同期群'] },
  { id: 'qb-da-06', topic: '数据分析', kind: 'technical', text: '拿到一份包含缺失值、重复值和异常值的数据，你会按什么流程清洗并保证结论可信？', tags: ['数据分析', 'data', '数据清洗', '异常值', '质量'] },
  { id: 'qb-da-07', topic: '数据分析', kind: 'technical', text: '如何向不熟悉数据的业务同学讲清楚你的分析结论？你会怎么组织汇报结构？', tags: ['数据分析', 'data', '沟通', '汇报', '可视化'] },
  { id: 'qb-da-08', topic: '数据分析', kind: 'technical', text: '请举一个你用数据驱动决策、并最终改变了业务方案的真实经历。', tags: ['数据分析', 'data', '数据驱动', '决策', '案例'] },
  { id: 'qb-da-09', topic: '数据分析', kind: 'technical', text: '当两个部门对同一个指标的统计口径产生分歧时，你会怎么核对、定义并推动口径统一？', tags: ['数据分析', 'data', '口径', '指标', '协作'] },

  // ---------- 前端（9） ----------
  { id: 'qb-fe-01', topic: '前端', kind: 'technical', text: '从在地址栏输入 URL 到页面完整呈现，浏览器中间经历了哪些关键过程？', tags: ['前端', 'frontend', 'javascript', '浏览器', 'http', '渲染'] },
  { id: 'qb-fe-02', topic: '前端', kind: 'technical', text: '请解释 JavaScript 的事件循环，并说明宏任务和微任务的执行顺序，能举一个例子吗？', tags: ['前端', 'frontend', 'javascript', '事件循环', '异步'] },
  { id: 'qb-fe-03', topic: '前端', kind: 'technical', text: '什么是闭包？请结合实际代码说说闭包的应用场景，以及可能带来的内存问题。', tags: ['前端', 'frontend', 'javascript', '闭包', '内存'] },
  { id: 'qb-fe-04', topic: '前端', kind: 'technical', text: '前端跨域问题是怎么产生的？你用过或了解哪些解决方案，各自适用什么场景？', tags: ['前端', 'frontend', 'cors', 'http', '跨域'] },
  { id: 'qb-fe-05', topic: '前端', kind: 'technical', text: '你如何理解 Vue 或 React 的响应式/更新机制？列表渲染时 key 的作用是什么？', tags: ['前端', 'frontend', 'react', 'vue', '框架'] },
  { id: 'qb-fe-06', topic: '前端', kind: 'technical', text: '如果页面首屏加载很慢，你会如何定位瓶颈并做性能优化？请说出具体手段。', tags: ['前端', 'frontend', '性能优化', '首屏', '缓存'] },
  { id: 'qb-fe-07', topic: '前端', kind: 'technical', text: '请说明防抖和节流的区别，并手写或口述它们的实现思路与典型使用场景。', tags: ['前端', 'frontend', 'javascript', '防抖', '节流'] },
  { id: 'qb-fe-08', topic: '前端', kind: 'technical', text: '浏览器缓存有哪些类型和字段？强缓存和协商缓存分别是怎么生效的？', tags: ['前端', 'frontend', 'http', '缓存', '性能'] },
  { id: 'qb-fe-09', topic: '前端', kind: 'technical', text: '在移动端或小程序项目中，你如何做适配和响应式布局？遇到过哪些兼容性坑？', tags: ['前端', 'frontend', '小程序', '响应式', '适配', '跨端'] },

  // ---------- 后端（9） ----------
  { id: 'qb-be-01', topic: '后端', kind: 'technical', text: '从浏览器发起一次 HTTPS 请求到服务端返回响应，中间大致经历了哪些环节？', tags: ['后端', 'backend', 'http', 'https', '网络'] },
  { id: 'qb-be-02', topic: '后端', kind: 'technical', text: '数据库索引为什么能加快查询？请结合一个慢 SQL 说说你会如何分析和优化它。', tags: ['后端', 'backend', 'mysql', '索引', 'sql', '优化'] },
  { id: 'qb-be-03', topic: '后端', kind: 'technical', text: '数据库事务的隔离级别有哪些？脏读、不可重复读和幻读分别指什么？', tags: ['后端', 'backend', 'mysql', '事务', '隔离级别'] },
  { id: 'qb-be-04', topic: '后端', kind: 'technical', text: '使用 Redis 缓存时，缓存穿透、击穿和雪崩分别是什么？你会怎么解决？', tags: ['后端', 'backend', 'redis', '缓存', '高并发'] },
  { id: 'qb-be-05', topic: '后端', kind: 'technical', text: '消息队列在系统中解决什么问题？如何保证消息不丢失以及消费的幂等性？', tags: ['后端', 'backend', '消息队列', 'mq', '幂等', '分布式'] },
  { id: 'qb-be-06', topic: '后端', kind: 'technical', text: '如果接口突然承受十倍流量，你会从哪些层面做限流、降级和扩容设计？', tags: ['后端', 'backend', '高并发', '限流', '降级', '架构'] },
  { id: 'qb-be-07', topic: '后端', kind: 'technical', text: '请讲讲分布式锁的常见实现方式，以及使用 Redis 实现时需要注意哪些问题。', tags: ['后端', 'backend', 'redis', '分布式锁', '分布式'] },
  { id: 'qb-be-08', topic: '后端', kind: 'technical', text: '如何设计一个幂等的下单或支付接口？如果客户端超时重试，服务端要怎么处理？', tags: ['后端', 'backend', '幂等', '接口', '重试'] },
  { id: 'qb-be-09', topic: '后端', kind: 'technical', text: 'Node.js 的事件循环和浏览器有什么不同？你在服务端开发中如何处理 CPU 密集任务？', tags: ['后端', 'backend', 'node', 'nodejs', '事件循环', '性能'] },

  // ---------- 测试（8） ----------
  { id: 'qb-qa-01', topic: '测试', kind: 'technical', text: '针对“用户登录”这个功能，你会如何设计测试用例？请说明你覆盖的维度。', tags: ['测试', 'qa', 'test', '用例设计', '登录'] },
  { id: 'qb-qa-02', topic: '测试', kind: 'technical', text: '等价类划分、边界值和场景法分别在什么情况下使用？请举例说明。', tags: ['测试', 'qa', 'test', '用例设计', '边界值'] },
  { id: 'qb-qa-03', topic: '测试', kind: 'technical', text: '如何搭建一套接口自动化测试框架？你会如何管理测试数据、断言和持续集成？', tags: ['测试', 'qa', 'test', '自动化测试', '接口', 'ci'] },
  { id: 'qb-qa-04', topic: '测试', kind: 'technical', text: '做性能测试时你会重点关注哪些指标？如何判断瓶颈出现在前端、应用还是数据库？', tags: ['测试', 'qa', 'test', '性能测试', 'jmeter', '指标'] },
  { id: 'qb-qa-05', topic: '测试', kind: 'technical', text: '线上发现一个严重缺陷时，你的处理流程是什么？事后如何推动改进避免再次发生？', tags: ['测试', 'qa', 'test', '线上缺陷', '复盘'] },
  { id: 'qb-qa-06', topic: '测试', kind: 'technical', text: '你如何衡量自动化测试的投入产出？测试覆盖率能代表测试质量吗？为什么？', tags: ['测试', 'qa', 'test', '自动化测试', '覆盖率', 'roi'] },
  { id: 'qb-qa-07', topic: '测试', kind: 'technical', text: 'App 或小程序的兼容性测试你会怎么规划？资源有限时如何取舍测试机型？', tags: ['测试', 'qa', 'test', '兼容性', '小程序'] },
  { id: 'qb-qa-08', topic: '测试', kind: 'technical', text: '从测试角度，你会如何评估一个支付或权限相关功能的安全性？', tags: ['测试', 'qa', 'test', '安全测试', '权限'] },

  // ---------- 项目管理（6） ----------
  { id: 'qb-pj-01', topic: '项目管理', kind: 'behavior', text: '请讲一次你负责的项目延期风险比较大的经历，你是如何识别并化解风险的？', tags: ['项目管理', 'project', '风险', '排期', '交付'] },
  { id: 'qb-pj-02', topic: '项目管理', kind: 'technical', text: '在一个跨职能项目中，你会如何拆解里程碑、分配任务并跟踪进度？', tags: ['项目管理', 'project', '敏捷', 'scrum', '排期'] },
  { id: 'qb-pj-03', topic: '项目管理', kind: 'behavior', text: '需求中途频繁变更时，你会如何与业务方和研发沟通，重新对齐范围和排期？', tags: ['项目管理', 'project', '需求变更', '沟通', '范围'] },
  { id: 'qb-pj-04', topic: '项目管理', kind: 'technical', text: '敏捷开发和瀑布模型各适合什么样的项目？你更喜欢哪种协作方式，为什么？', tags: ['项目管理', 'project', '敏捷', '瀑布', '迭代'] },
  { id: 'qb-pj-05', topic: '项目管理', kind: 'behavior', text: '项目复盘时，你通常如何组织讨论，让团队真正找到可落地的改进项？', tags: ['项目管理', 'project', '复盘', '改进'] },
  { id: 'qb-pj-06', topic: '项目管理', kind: 'behavior', text: '当你没有直接汇报关系、却需要协调多方按时交付时，你会怎么建立影响力？', tags: ['项目管理', 'project', '影响力', '协作', '推进'] },

  // ---------- AI / 大模型（6） ----------
  { id: 'qb-ai-01', topic: 'AI/大模型', kind: 'technical', text: '你怎么理解大模型“幻觉”产生的原因？在应用层有哪些缓解手段？', tags: ['ai', '大模型', 'llm', '幻觉', '机器学习'] },
  { id: 'qb-ai-02', topic: 'AI/大模型', kind: 'technical', text: '请解释 RAG（检索增强生成）的基本流程，以及你会如何提升检索与回答质量？', tags: ['ai', '大模型', 'llm', 'rag', '检索', 'prompt'] },
  { id: 'qb-ai-03', topic: 'AI/大模型', kind: 'technical', text: '你在实际项目中使用过哪些提示词工程技巧？如何评估和迭代提示词效果？', tags: ['ai', '大模型', 'llm', 'prompt', '提示词'] },
  { id: 'qb-ai-04', topic: 'AI/大模型', kind: 'technical', text: '如果要把一个大模型能力接入现有业务系统，你会如何设计调用链路、失败兜底和成本控制？', tags: ['ai', '大模型', 'llm', 'agent', '架构', '成本'] },
  { id: 'qb-ai-05', topic: 'AI/大模型', kind: 'technical', text: 'AI 产品经理或算法工程师与传统岗位相比，最核心的能力差异是什么？', tags: ['ai', '大模型', '产品', 'llm', '岗位理解'] },
  { id: 'qb-ai-06', topic: 'AI/大模型', kind: 'behavior', text: '请介绍一个你使用大模型或自动化工具明显提升工作效率的真实案例，并说明效果。', tags: ['ai', '大模型', 'llm', '效率', '实践'] },
];

// 方向关键词：用于把岗位 JD / 标题 / 技能映射到题库主题。
const DIRECTION_KEYWORDS = {
  '产品': ['产品', 'product', 'pm', '需求分析', 'prd', '用户研究', '竞品', '原型', 'axure', '产品经理'],
  '运营': ['运营', 'operation', 'operations', '用户增长', '增长', '活动', '社群', '内容运营', '私域', '投放', '新媒体'],
  '数据分析': ['数据分析', '数据分析师', 'data', 'sql', 'tableau', 'bi', '统计', '指标', 'ab测试', 'a/b', '数据挖掘', 'excel', 'python', 'powerbi'],
  '前端': ['前端', 'frontend', 'front-end', 'javascript', 'typescript', 'vue', 'react', 'html', 'css', '小程序', '跨端', 'web', 'h5', 'flutter'],
  '后端': ['后端', 'backend', 'back-end', 'java', 'golang', 'spring', 'mysql', 'redis', 'node', 'nodejs', '服务端', '微服务', '分布式', '架构', 'php', 'c++'],
  '测试': ['测试', '测试工程师', 'qa', 'test', '自动化测试', '性能测试', 'selenium', 'jmeter', '质量保障', '质量'],
  '项目管理': ['项目管理', '项目经理', 'project', 'pmp', '敏捷', 'scrum', '交付', 'pmo'],
  'AI/大模型': ['ai', '大模型', 'llm', '算法', '机器学习', '深度学习', 'prompt', 'rag', 'agent', '自然语言', 'nlp', '人工智能'],
};

export const FOLLOW_UP_TEMPLATES = [
  '你刚才提到「{phrase}」，能具体说说你个人在其中做了哪些关键动作吗？',
  '关于「{phrase}」，有可以量化的结果或数据吗？比如规模、比例或耗时变化。',
  '如果让你重新做一次，你会保留哪一点、改进哪一点？为什么？',
  '当时有没有遇到什么阻力或取舍？你是怎么权衡的？',
  '能再展开讲讲这件事带来的长期影响，以及你从中总结的方法论吗？',
];

export const TOPIC_LABELS = ['通用行为面', '求职动机', ...Object.keys(DIRECTION_KEYWORDS)];

/** 返回题库覆盖的全部主题（字符串数组）。 */
export function getTopics() {
  return [...new Set(QUESTION_BANK.map((q) => q.topic))];
}

function haystackOf(job) {
  if (!job) return '';
  const parsed = job.parsed || {};
  const parts = [
    job.title,
    job.company,
    job.jdText,
    ...(Array.isArray(parsed.skills) ? parsed.skills : []),
    ...(Array.isArray(parsed.keywords) ? parsed.keywords : []),
    ...(Array.isArray(parsed.responsibilities) ? parsed.responsibilities : []),
    ...(Array.isArray(parsed.requirements) ? parsed.requirements : []),
  ];
  return parts.map((x) => String(x || '')).join(' ').toLowerCase();
}

/** 进行关键词匹配：英文/数字关键词要求词边界（避免 java 命中 javascript、go 命中 google 等）。 */
function keywordHit(text, keyword) {
  const kw = String(keyword || '').toLowerCase().trim();
  if (!kw) return false;
  if (/^[a-z0-9+#./ -]+$/i.test(kw)) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text);
  }
  return text.includes(kw);
}

function stableHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 根据岗位文本给各方向打分，返回按分数从高到低的方向列表。 */
export function matchDirections(job) {
  const hay = haystackOf(job);
  const title = String(job?.title || '').toLowerCase();
  const skills = (Array.isArray(job?.parsed?.skills) ? job.parsed.skills : []).map((s) => String(s || '').toLowerCase());
  const scores = {};
  for (const [direction, keywords] of Object.entries(DIRECTION_KEYWORDS)) {
    let score = 0;
    for (const kw of keywords) {
      const k = kw.toLowerCase();
      if (!k) continue;
      if (keywordHit(title, k)) score += 6;
      if (skills.some((s) => s && (s === k || keywordHit(s, k) || (k.length >= 2 && /[\u4e00-\u9fa5]/.test(k) && s.includes(k))))) score += 4;
      if (keywordHit(hay, k)) score += 2;
    }
    const shortKey = direction === '数据分析' ? '数据' : direction === 'AI/大模型' ? 'ai' : direction;
    if (keywordHit(hay, shortKey.toLowerCase())) score += 1;
    if (score > 0) scores[direction] = score;
  }
  return Object.entries(scores)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
    .map(([direction, score]) => ({ direction, score }));
}

function rotate(arr, offset) {
  if (!arr.length) return arr;
  const n = ((offset % arr.length) + arr.length) % arr.length;
  return [...arr.slice(n), ...arr.slice(0, n)];
}

/**
 * 根据岗位匹配方向题目并返回本地题目池（纯本地、确定性）。
 * @param {{ job?: object|null, count?: number, round?: string }} opts
 * @returns {Array<{id:string,topic:string,kind:string,text:string,tags:string[]}>}
 */
export function pickQuestionsFor({ job = null, count = 5, round = '综合' } = {}) {
  const want = Math.max(1, Math.min(30, Number(count) || 5));
  const matched = matchDirections(job);
  const seed = stableHash(`${job?.id || ''}|${job?.title || ''}|${job?.company || ''}|${round || ''}`);
  const roundText = String(round || '');
  const isHrRound = /hr|HR|人力|综合/.test(roundText);
  const isTechRound = /一面|二面|技术|专业/.test(roundText);

  const byTopic = (topic) => QUESTION_BANK.filter((q) => q.topic === topic);
  const picked = [];
  const seen = new Set();
  const add = (q) => {
    if (!q || seen.has(q.id)) return;
    seen.add(q.id);
    picked.push(q);
  };

  // 1. 通用行为面 / 求职动机（所有岗位通用）
  const behavior = rotate(byTopic('通用行为面'), seed % 12);
  const motivation = rotate(byTopic('求职动机'), seed % 8);
  const primaryDirections = matched.slice(0, 2).map((m) => m.direction);

  // 首题留一个通用行为题（便于面试官从项目/行为切入）
  add(behavior[0]);
  // 用户要求：轮次影响权重；HR 面多行为/动机，技术面多方向题
  if (isHrRound) {
    add(motivation[0]);
    add(behavior[1]);
  }

  // 2. 方向题：主方向 60%，次方向少量
  const directionQueues = primaryDirections.map((dir, idx) => ({
    dir,
    queue: rotate(byTopic(dir), seed + idx * 3),
  }));
  let dirCursor = 0;
  let safety = 0;
  while (picked.length < want && directionQueues.length && safety < 80) {
    safety += 1;
    const target = Math.ceil(want * 0.55);
    for (const dq of directionQueues) {
      if (picked.length >= target) break;
      const next = dq.queue.find((q) => !seen.has(q.id));
      if (next) add(next);
    }
    if (picked.length >= want) break;
    const dq = directionQueues[dirCursor % directionQueues.length];
    dirCursor += 1;
    const next = dq.queue.find((q) => !seen.has(q.id));
    if (next) add(next);
    else if (directionQueues.every((d) => d.queue.every((q) => seen.has(q.id)))) break;
  }

  // 3. 若未指定方向或方向题不足，用通用行为 + 跨方向题补齐（保证不重复）
  const fillOrder = [];
  if (isTechRound) {
    fillOrder.push(...motivation.slice(0, 1));
    fillOrder.push(...behavior);
  } else {
    fillOrder.push(...motivation);
    fillOrder.push(...behavior);
  }
  const extraTopics = ['产品', '数据分析', '前端', '后端', '测试', '运营', 'AI/大模型', '项目管理'];
  for (const t of extraTopics) fillOrder.push(...rotate(byTopic(t), seed % 7));
  for (const q of fillOrder) {
    if (picked.length >= want) break;
    add(q);
  }

  return picked.slice(0, want).map((q) => ({ ...q, tags: [...q.tags] }));
}
