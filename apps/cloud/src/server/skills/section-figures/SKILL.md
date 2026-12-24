---
name: section-figures
description: 图示选用——每张图先答「替我讲了哪句话」，四路选型与 caption 口径
metadata:
  version: 1
  when: 写教学设计的图示计划与图示（write_figure_spec）前
  tools:
    - write_section_design
    - write_figure_spec
---
图示选用（按教学设计的图示计划逐张做；每张图先回答「这张图替我讲了哪句话」——答不出来就不画）：
- 选型顺序：素材里有看得清的真实画面 → keyframe（讲师原片比生成的可信）；两组对照 / 一排分布 / 先后阶段 / 关键数字 → diagram 四模板；模板画不出的结构、逻辑、周期图 → svg 自己画；纯装饰 → generated（通常一节 0~1 张，不承载任何教学信息）。
- diagram 模板各管一类话：chip-contrast「两组对照」（如密集 vs 发散的筹码）；chip-horizontal「一排分布」（如某价位上的筹码剖面）；timeline「先后与阶段」（事件、周期阶段）；stat-inline「1~6 个关键数字并排」。
- keyframe 要选看得懂的那一帧：讲师画完、指到关键处、字幕点题的时刻（用 read_source_unit 看上下文定时间点）；随手取单元中点常常是半张图。
- caption 是一句话结论 + 看哪里：「高低点依次抬升——注意三个低点逐个上移」；不写「趋势示意图」这种没有信息的标题。
- 图注与图内文案沿用正文同一限定词与数字口径（素材说「通常／往往」图里也不写成必然）；图只讲一句话，关系对比用 diagram 模板而不是截屏 keyframe。
- 数量宁缺毋滥：通常 2~4 张；上限是安全阀不是目标——不为凑数画图，也不拿一张图讲三件事。
