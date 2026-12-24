---
last_updated: 2026-12-23
status: active
---
# Architecture

## System Overview
React 通过云 SDK 调用 Atoms 登录保护的 FastAPI；PostgreSQL 保存工作区、消息、任务与流水。预览只执行固定模板。

## Tech Stack
React、Vite、FastAPI、SQLAlchemy、AES-256-GCM、AIHub。

## Module Design
账号行锁串行化权益与租约；请求指纹防重，失败回补。应用和会话由服务端派生。每进程优先队列限制生成 4、聊天 8，数据库共享计量。仅零金额模拟 VIP，不接支付。

## Tech Decisions
每账号一个当前应用；旧数据按绑定工作区转换。模拟网关价格，模型调用前提交事务。任务状态持久化，处理仍依附请求生命周期。

## File Tree Plan
前端 pages/Index、components/Preview、TracePanel；后端 routers/studio、membership 和 services/agent_*。

## Implementation Guide
使用隔离的内存库与替代模型验证业务语义，真实登录、模型和多实例容量另验。
