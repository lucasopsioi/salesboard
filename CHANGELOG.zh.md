# 更新记录

> 每次 `npm run release` 自动追加一段；`--note "…"` 给人话说明，不给就按改动文件自动汇总。回滚：`node scripts/rollback.js <N>`。

## v160 — 2026-09-15 19:58 · aabc3f1
- 发布脚本：CHANGELOG 改动文件名首字母被吃掉（porcelain 首行 trim）修复
- 改动文件 4：CHANGELOG.md、scripts/release-core.js、scripts/release-core.test.js、scripts/release.js

## v159 — 2026-09-15 19:56 · 6cc0809
- 修复 v158 打包版启动崩溃：logger.js/zip-store.js 补进 files 白名单；发版新增「包内 require 自检」闸门
- 改动文件 2：package.json、scripts/release.js

## v158 — 2026-09-15 19:53 · b45267e
- 数据契约与入库校验（数据质量报告）、可观测性（结构化日志/AI 追踪/诊断包）、用户数据统一仓（备份/恢复/迁移）、动作守卫（用户动作失败必 toast 必记日志）、发布管理（内容提交+标签+CHANGELOG+历史包回滚）
- 改动文件 93：.gitignore、app/ai-context.js、app/ai-orchestrator.js、app/ai-orchestrator.test.js、app/ai-panel.js、app/app.js、app/audio-export.js、app/common.js、app/export-util.js、app/forecast-core.js、app/forecast-core.test.js、app/index.html 等
