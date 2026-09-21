# 更新记录

> 每次 `npm run release` 自动追加一段；`--note "…"` 给人话说明，不给就按改动文件自动汇总。回滚：`node scripts/rollback.js <N>`。

## v170 — 2026-09-21 16:40 · 7ca8710
- 产业周报 v4 重做：①每个模块标题左侧「导出」勾选框（Floor cost/全年达成/重点关注/M4/系列/国家组/国家块/悬赏/新品，按产业记忆，去勾即不进邮件与 PDF）；②Outlook 版式根治——FONT 常量双引号把 style 属性静默打断（字体从未生效、单元格回落 16px 撑爆列宽），改单引号；每个 td/th 写微软雅黑；外层 colgroup=页宽；列宽用 canvas 真实量宽+6%；剩余宽等比分；9px 仍装不下整表转 2x PNG；去 nbsp 占位/多余换行；新品表名做小标题格；③新品↔路线图模糊匹配（Alder Tab ↔ Alder Tab 2026，型号层+传播名前缀/包含，歧义可手选）；首销目标等手填值按产品名归档，换产品/删卡重加/切产业不丢，缺省回退路线图目标；修路线图两视图写同一键互相抹掉；④AI 叙述：事实改用 report() 全量（累计SO/SI 与同比、近N周序列+WoW 两周、库存/DOS/全流程/国家仓、Top 明细、涨跌幅最大、连续N周、DOS 超阈值），新增拉美六国节假日/促销日历 + 每段「本周背景」输入 + 国家看板备注三处原因来源，提示词按「主要原因为…，预计…」写 3~6 句；编数校验白名单周号/年份/阈值/格式差；AI 段落整段替换；错误改状态条。新增 latam-holidays-core / newprod-core 及单测，cdp-weeklyv4 E2E 7/7（真调 DeepSeek）
- 改动文件 20：app/audio-export.js、app/audio-export.test.js、app/index.html、app/roadmap-launch-ui.js、app/roadmap-ui.js、app/views/audio-ind.js、app/views/audio-newprod.js、app/views/audio-view.js、app/weekly-ai.js、app/weekly-ai.test.js、app/weekly-narrative.js、scripts/ui-smoke/smoke-report.json 等

## v169 — 2026-09-21 15:53 · 59afc08
- 刷新卡顿根治 + 库龄表多期次：①整条 refresh（读缓存+合并去重+建仓+写快照）挪进解析子进程，主进程只装快照（毫秒级），合并阶段也可取消；②数据源面板源信息在刷新末尾算好进快照，不再每次刷新后主进程重读 6 个 xlsx（真实数据 7~15 秒）；③单源刷新/更换文件夹后遮罩必收、取消不再报「已刷新」、不再连跑两次合并；④库龄表按运行日保留全部期次（同运行日以最新文件为准），汇总表/国家看板拖周范围时库存/DOS/全流程/国家仓取该期快照并在口径说明写明；⑤刷新分阶段计时进日志。新增 worker-refresh 与 flow-history 单测、cdp-refreshone/cdp-flowhist E2E
- 改动文件 18：app/ai-context.js、app/app.js、app/views/country-view.js、app/views/report-view.js、app/views/source-view.js、engine-core.js、engine-report.js、engine-snapshot.js、main.js、parse-host.js、parse-worker.js、scripts/ui-smoke/cdp-worker.js 等

## v168 — 2026-09-21 10:12 · 030a058
- AI 面板三件事：①右侧对话框左缘可拖宽（--ai-w 驱动面板与看板推挤边距，持久化，双击复位，上限扣掉侧栏）；②Agent 产出文件在对话里落卡片，「预览」小窗直接渲染 Excel 页签/PPT 逐页/CSV/文本/图片（主进程 aiReadOutput 只读且限 销售团队-AI输出 与工作区，realpath 防 junction）；③提供方新增本机 Claude Code CLI（claude -p 免 Key：禁内置工具/MCP/技能/钩子、append-system-prompt 压人格、解析 .cmd 垫片直起 exe、非零退出即错、杀进程树）；Claude/OpenAI 组加 拉取模型列表+自定义模型+难度系数（reasoning_effort / output_config.effort）+Base URL；OpenAI 新款拒参按报错剥参重发（仅 OpenAI 端点）；Anthropic 不转发 temperature、max_tokens≥1024、空 assistant 轮占位。5 视角评审 37→26 确认→24 修；新增 ai-provider-core 单测 32 项 + cdp-aidock E2E 7 项
- 改动文件 14：app/ai-panel.js、app/i18n.js、app/index.html、app/settings-panel.js、app/views/agentchat-view.js、main.js、preload.js、scripts/ui-smoke/smoke-report.json、app/ai-output-preview.js、app/ai-provider-core.js、app/ai-provider-core.test.js、scripts/ui-smoke/cdp-aidock.js 等

## v167 — 2026-09-18 19:38 · efd8c09
- 进销存数据分析加 季/年 粒度：粒度段 日/周/月/季/年，季桶 YYYY-Qn（自然季度）、年桶 YYYY，日期范围下拉按季（带起止日）/按年；DOS 季按 91 天、年按 365 天，库存仍取桶末快照；AI 取数 query 与 自定义图表/数据设计器 期次粒度同步支持；新增 stockflow-gran 单测 10 项 + cdp-stockflowgran E2E 5 项
- 改动文件 12：app/ai-context.js、app/i18n.js、app/index.html、app/views/custom-view.js、app/views/designer-view.js、app/views/stockflow-view.js、engine-core.js、engine-stockflow.js、scripts/ui-smoke/smoke-report.json、app/stockflow-gran.test.js、scripts/ui-smoke/cdp-stockflowgran.js、scripts/ui-smoke/ui-stockflow-gran.png

## v166 — 2026-09-17 12:26 · a451e8c
- 修复冻结列透光：汇总表冻结首列在 hover 行/合计行/表头横向滚动时数字叠在下面（半透明令牌 → 不透明底+叠层）；同型问题一并修：SO 推演型号子行冻结格与表头、所有 rep-table 表头与表头 hover、经营分析表头暗色、库存看板角格；国家看板/周报/新品表带 ✕ 列时改为钉住维度名列；新增全看板冻结列透光扫描（亮/暗主题）
- 改动文件 10：app/app.css、app/views/audio-newprod.js、app/views/audio-view.js、app/views/country-view.js、app/views/inventory-view.js、scripts/ui-smoke/smoke-report.json、scripts/ui-smoke/ui-cbnotes.png、scripts/ui-smoke/ui-forecast.png、scripts/ui-smoke/ui-repsort.png、scripts/ui-smoke/cdp-sticky.js

## v165 — 2026-09-17 11:40 · ee75e2c
- SO 推演：期次列头加起止日期（周=周一到周日，如 5/11–5/17；月=1 日到月末），悬停显示完整日期
- 改动文件 7：app/app.css、app/views/forecast-view.js、scripts/ui-smoke/cdp-forecast.js、scripts/ui-smoke/smoke-report.json、scripts/ui-smoke/ui-forecast.png、app/forecast-range.test.js、scripts/ui-smoke/ui-forecast-dates.png

## v164 — 2026-09-16 18:06 · d3a49f1
- Floor FOB 看板加 RAM / ROM / 配置 三列（型号与系列之间）：可手填、可粘贴、可隐藏；与路线图管理打通——型号在路线图里精确对上（SKU名/内部代号/进销存关联/认证型号）就自动带出 RAM、ROM、雾面屏、Inbox 键盘、芯片（紫底，RAM/ROM 只读去路线图改，配置列可补备注）；只按前缀推测的淡紫可改；没对上显示「手动填写」；路线图保存后自动刷新；导出不带颜色与占位符
- 改动文件 13：app/fob-reports.js、app/fob-store.js、app/fob-store.test.js、app/index.html、app/roadmap-ui.js、app/views/fob-view.js、scripts/ui-smoke/smoke-report.json、scripts/ui-smoke/ui-roadmap-audio.png、app/fob-config-core.js、app/fob-config-core.test.js、app/fob-config-int.test.js、scripts/ui-smoke/cdp-fobcfg.js 等

## v163 — 2026-09-15 21:43 · f2a5538
- 意图识别三层（正则快速路径→小模型固定 JSON→代码校验，模型只补空不新增意图）；派生数（占比/倍数/达成率）由代码挂回工具返回进溯源池；真实数据本机回归 run-real-local（独立重算口径、脱敏、只许本地模型）；判卷器两处误判修正
- 改动文件 18：app/ai-orchestrator.js、app/ai-orchestrator.test.js、app/ai-panel.js、app/ai-trace.js、app/conclusion-check.js、app/conclusion-check.test.js、app/index.html、eval/README.md、eval/run-30.js、eval/run-composite.js、eval/run-strategy.js、app/derived-core.js 等

## v162 — 2026-09-15 20:55 · 497c7cf
- 视图生命周期注册表（init/render/destroy，各看板自己注册，switchView 不再摸看板全局，一个看板炸不拖死其它）；跨视图读全局 lint（基线只许减不许增）；index.html 内联 CSS 拆成 app.css（逐字节一致）
- 改动文件 27：app/app.js、app/index.html、app/pricing-lib.js、app/pricing-ui.js、app/roadmap-ui.js、app/ux-guide.js、app/views/agentchat-view.js、app/views/audio-view.js、app/views/country-view.js、app/views/custom-view.js、app/views/designer-view.js、app/views/finance-view.js 等

## v161 — 2026-09-15 20:42 · 216d368
- 解析挪到 utilityProcess 子进程：大表解析不再卡主进程，可取消（保留上一次数据）；解析逻辑一字未动，字节级比对（快照 sha256 / 每个缓存文件 / meta / 质量报告）全等；子进程异常自动回退老路径
- 改动文件 12：app/app.js、app/index.html、engine-core.js、main.js、package.json、preload.js、scripts/release.js、scripts/ui-smoke/smoke-report.json、parse-host.js、parse-worker.js、scripts/ui-smoke/cdp-worker.js、scripts/worker-parse.test.js

## v160 — 2026-09-15 19:58 · aabc3f1
- 发布脚本：CHANGELOG 改动文件名首字母被吃掉（porcelain 首行 trim）修复
- 改动文件 4：CHANGELOG.md、scripts/release-core.js、scripts/release-core.test.js、scripts/release.js

## v159 — 2026-09-15 19:56 · 6cc0809
- 修复 v158 打包版启动崩溃：logger.js/zip-store.js 补进 files 白名单；发版新增「包内 require 自检」闸门
- 改动文件 2：package.json、scripts/release.js

## v158 — 2026-09-15 19:53 · b45267e
- 数据契约与入库校验（数据质量报告）、可观测性（结构化日志/AI 追踪/诊断包）、用户数据统一仓（备份/恢复/迁移）、动作守卫（用户动作失败必 toast 必记日志）、发布管理（内容提交+标签+CHANGELOG+历史包回滚）
- 改动文件 93：.gitignore、app/ai-context.js、app/ai-orchestrator.js、app/ai-orchestrator.test.js、app/ai-panel.js、app/app.js、app/audio-export.js、app/common.js、app/export-util.js、app/forecast-core.js、app/forecast-core.test.js、app/index.html 等
