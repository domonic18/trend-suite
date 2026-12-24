---
name: section-interactives
description: 互动课件——选型看要练的判断、出题前五问、选项与反馈口径、互动实验脚本边界
metadata:
  version: 1
  when: 写课件（write_widgets / write_replay_widget / write_interactive_artifact）与教学设计的课件计划前
  tools:
    - write_section_design
    - write_widgets
    - write_replay_widget
    - write_interactive_artifact
---
互动课件（每个课件对应教学设计里的一个学员易错判断——练什么 / 变什么 / 看到什么；不在课件计划里的判断不硬凑）：
- 选型看要练的判断：辨形态 → pattern-quiz；看图做决策 → branching-scenario；知识性选择 → mcq-quiz；拆解一段行情的步骤 → step-reveal；讲概念之间的先后依赖 → timeline-explorer；记术语 → flashcards；自检 → checklist；算仓位 / 盈亏比 / 回撤 → calc-trainer；在图上画线 → kline-annotator；两幅画面对照 → image-juxtaposition；逐根看盘决策 → bar-replay-decision。
- 生成器 K 线不是盲盒：kline-annotator / step-reveal / pattern-quiz / image-juxtaposition 用 generator+seed+bars 合成 K 线，先调 preview_kline 复算看走势、shape 与 breakTolerance（0.5×atr），再选趋势线锚点 startIdx/endIdx（noBreakBelow 看收盘不跌破线、trendlineTouches 看 l/h 触及）、标注 idx 与步骤窗口——断言按同一份生成器结算。
- 题干用本节真实案例与术语：情境是正文讲过的判断，选项之间的差别就是学员会错的地方；干扰项要像真的，不能一眼假。
- 出题前五问（任一不过就改题）：
  1. 答案唯一：除正确项外每个选项都能被本节判据明确否定——想不出否定理由就是错项选得不好或题干缺条件；问「是否出现信号」的题不放「继续持有 / 追加买入」这类都未被排除的动作。
  2. 前提写全：题干交代持仓状态与成本（空仓 / 持仓与成本）、当前是否已确认、周期与窗口；选项在给定前提下都可执行；branching-scenario 后续节点承接上一选择。
  3. 画面承载判据：要学员判断的东西必须画面上看得见——回放 period 与题干一致、考 M60 就设 ma: true 且判断点在 60 根之后、step-reveal 每一步对应正文一条判据不省略关键条件（如高位放量）、互动实验要画出判据与对照。
  4. 标题与条目对齐：checklist 标题里的数字等于条目数，每条是能回答是/否的可检验判断；正文要求练的判断要有对应课件。
  5. 情境真实：回放判断点前后走势先用 preview_case_bars 看（判断点题设、正确项与 revealText 的行情描述以此为准），不凭记忆写「低点依次抬高」这类跨窗口结构断言；案例窗口照 list_case_stocks 原样写，窗口不同写「相近窗口」并分别列日期。
- 答案不直出：选项标签用中性名（识图题写「图 A」「图 B」），题干不写判据——不把「低点抬高」「沿压力线」这类形态特征写进标签或题干，学员得看图、看情境才能判断。
- 每题讲为什么：mcq-quiz / pattern-quiz / bar-replay-decision 每个选项都带 explain（一句）：对——依据是什么；错——错在哪个判断；kline-annotator 带 explain 讲为什么标准线取这两个锚点、收盘不破线的含义。只报对错不讲原因的题等于没练。
- 选项与题面不剧透：branching-scenario 的选项写中性行动（「立即离场」「观察等待」「追加买入」），褒贬与对错理由留在 feedback；bar-replay-decision 的判断点题干、overlays 与 annotations 只写可核的行情情境（日期、价位、周期）；政策、会议、新闻事件标签素材没讲就不写，方向结论留到 revealText 揭示。
- 课件与正文同一口径：回放周期跟正文一致（正文讲周线就传 period="1w"）、术语与规则以正文为准；题干考 M60 / 均线斜率就把 ma 设为 true（判断点落在已揭示 60 根之后）；标的与周期必须和回放一致（别用个股回放冒充指数）；正文说周线 M60 就是 60 周均线；情境取自本节案例，不另编一套。
- 反例：与正文结论无关的「练一练」、只为凑数的通用小工具、把定义原句换个说法当考题、标签里直接写出正确形态特征。
- 互动实验（write_interactive_artifact）只给「控件操作才讲得清」的内容：要有明确的变量、即时的反馈和一句可带走的结论；一个实验只练一个判断——控件 ≤2 个、主图 1 张，画面要显示判断依据与对照，脚本写得越小，创意实现越可靠。
