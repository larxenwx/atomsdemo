---
last_updated: 2026-12-23T11:24:34Z
status: active
---

# Project Context

## Project Overview
atoms-smart-customer-service-generator：自然语言生成可对话的客服应用。


## Key Decisions
| Date | Decision | By | Rationale |
|------|----------|-----|-----------|
|2026-12-23|隐藏旧工作区入口，新版当前会话自动恢复|Alex|避免无旧归档或缺少旧密钥时显示无效入口|
|2026-12-23|新版接受密码派生；V1 仅用原格式密钥只读打开|Alex|Base64 不是密钥派生，不重置或改写旧记录|
|2026-12-23|原密钥遗失，用户同意全项目新建 V2 空白工作区，保留原记录和权益|Alex|独立密钥与版本化工作区，禁止覆盖旧数据|
|2026-12-23|仅模拟 VIP，账号隔离与资源限额由后端执行|Alex|笔试演示不收款，VIP 仍受系统护栏约束|

## Constraints


