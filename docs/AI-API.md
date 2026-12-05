# 本地 AI 数据接口

ListDungeon 内置一个只监听 `127.0.0.1` 的 HTTP 接口，供 AI 助手读取和整理应用数据。接口走界面同一套业务命令，完成任务会正常发经验、派生重复任务，写入后界面和悬浮窗会立即刷新。

## 开启

**设置 → AI 接口**：

- 打开「开放本地读写接口」；
- 端口默认 `46321`，可改（1024–65535）；
- 「复制 Token」后提供给 AI 助手，可随时重置。

接口仅在应用运行时可用；主窗口最小化或藏在托盘都可以。关闭开关会立即停止监听。

## 给 AI 助手

设置页的 **复制提示词** 会生成一段自包含的提示词，包含接口地址、当前 Token、数据语义、接口清单和安全边界，直接粘贴给 AI 助手即可开始整理数据。

- 适合能在本机执行命令的助手（opencode、codex 等）。
- 纯网页聊天窗口无法访问 `127.0.0.1`，只能由本机 agent 调用。
- 提示词里含 Token，等同于本机数据钥匙；不要转发给不需要的人。

仓库里也带了配套 skill：

- 说明：`.opencode/skills/listdungeon-data-api/SKILL.md`
- 命令行：`.opencode/skills/listdungeon-data-api/scripts/ld-api.mjs`

```bash
set LISTDUNGEON_API_TOKEN=设置页里的Token
node .opencode/skills/listdungeon-data-api/scripts/ld-api.mjs GET /overview
node .opencode/skills/listdungeon-data-api/scripts/ld-api.mjs GET "/tasks?status=open&quadrant=unclassified"
node .opencode/skills/listdungeon-data-api/scripts/ld-api.mjs POST /tasks/batch "{\"op\":\"quadrant\",\"ids\":[\"id1\"],\"quadrant\":\"q2\"}"
```

也可以用任意 HTTP 客户端：

```bash
curl -s http://127.0.0.1:46321/api/v1/health \
  -H "Authorization: Bearer $LISTDUNGEON_API_TOKEN"
```

## 接口范围

- 任务：列表/详情/新建/修改/删除、完成与撤销、子任务、批量整理（象限/标签/完成/删除/排序）
- 标签：列表、新建、改名合并、改色、删除
- 便签：列表、新建、改正文/颜色/分组、删除；分组增删改
- 技能卡：技能系与章节新建/改名/删除、卡片增删改、收藏、学习卡池
- 统计：成长快照、任务/便签/技能总览
- `GET /api/v1/openapi` 返回完整端点清单

## 语义要点

- 时间统一毫秒时间戳；响应同时给 `startDate/dueDate` 等本地日期。
- `startAt` 是开始日/重复锚点，`dueAt` 只是截止日。
- 完成任务用 `POST /tasks/{id}/complete`，不要 PATCH `status`。重复任务可传 `occurrenceDate`。
- 删除都是软删除，历史与经验保留。
- 便签正文是受限 HTML（`b/i/u/s/br/div/p/img`），写入时自动清洗。
- 新建卡片默认不在学习卡池，需要 `study-pool` 才会进入复习队列。

## 安全

- 服务只绑定 `127.0.0.1`，不对外网开放；每次请求都校验 Token。
- Token 存在本地数据库 `meta` 表，不包含在导出/云同步数据里。
- 重置 Token 后，正在使用旧 Token 的客户端需要重新读取。
- 端口被占用时，设置页会显示 `AI_API_BIND_FAILED`，换一个端口即可。

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 连接被拒绝 | 应用未运行，或设置里的开关未打开 |
| `401 UNAUTHORIZED` | Token 不一致，重新复制或重置 |
| `503 APP_NOT_READY` | 主窗口尚未初始化完成，稍后重试 |
| `504 APP_TIMEOUT` | 主窗口卡住或请求过重，稍后重试 |
| 设置页显示 `AI_API_BIND_FAILED` | 端口被占用，换端口 |
