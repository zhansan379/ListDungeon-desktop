/**
 * 生成可直接粘贴给任意 AI 助手的提示词。
 *
 * 内容必须自包含：连接信息、鉴权、数据语义、接口清单和安全边界，
 * 这样即使对方没有加载 .opencode 里的 skill，也能正确操作。
 */
export function buildAiPrompt(url: string, token: string): string {
  return `你现在可以读写 ListDungeon 的本地数据。请严格按下面的接口和规则操作，不要凭空猜测数据。

## 连接信息
- 接口地址：${url}/api/v1
- Token：${token}
- 鉴权头：Authorization: Bearer ${token}
- 服务只监听本机 127.0.0.1，仅在 ListDungeon 正在运行、且「设置 → AI 接口」已开启时可用。
- 你必须能在运行 ListDungeon 的这台机器上执行命令（curl / node）才能调用。如果无法访问 localhost，请直接说明无法连接，不要编造任务或结果。

## 调用方式
先确认连通：
  curl.exe -s -H "Authorization: Bearer ${token}" "${url}/api/v1/health"

读取：
  curl.exe -s -H "Authorization: Bearer ${token}" "${url}/api/v1/overview"
  curl.exe -s -H "Authorization: Bearer ${token}" "${url}/api/v1/tasks?status=open"

写入（Windows PowerShell 下 JSON 引号容易丢，先把请求体写成临时 .json 文件，再 @文件）：
  curl.exe -s -X POST -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" --data-binary "@body.json" "${url}/api/v1/tasks"

HTTP 状态码：200 成功；400 参数错误；401 Token 错误；404 id 不存在；503 主窗口未就绪；504 处理超时。
成功返回 {"ok":true,"data":...}，失败返回 {"ok":false,"error":{"code":"...","message":"..."}}。

## 工作流程
1. 先 GET /health 确认服务可用。
2. GET /overview 了解现状，再按需读取任务、便签或技能。
3. 写入前先告诉我准备改哪些条目；删除、批量完成、改名合并标签、删除技能系之前必须等我确认。
4. 多条修改优先用 POST /tasks/batch，不要连续循环几十次 PATCH。
5. 写完重新 GET 受影响的数据，报告实际改了多少条，而不是「已尝试」。

## 数据语义（必须遵守）
- 时间戳统一是毫秒；同时有 startDate/dueDate/remindDate 等本地日期字段，可直接读写 "YYYY-MM-DD"。
- startAt = 开始日/重复任务的锚点；dueAt = 截止日，不代表开始日。重复任务以 startAt 为锚，dueAt 表示重复结束日（含当天）。
- 完成任务必须用 POST /tasks/{id}/complete，不要 PATCH status。重复任务可传 occurrenceDate（YYYY-MM-DD）。
- 完成会发经验并派生下一期；撤销用 POST /tasks/{id}/undo。
- 删除都是软删除，历史和经验保留。
- tags 最多 4 个，每个最多 8 个字符；颜色：red/orange/yellow/green/blue/purple。
- quadrant：q1 重要且紧急、q2 重要不紧急、q3 不重要但紧急、q4 不重要不紧急、null 未分类。
- difficulty：easy/normal/hard，只影响完成时发的经验。
- 便签 content 是受限 HTML，只保留 b/i/u/s/br/div/p/img，写入会自动清洗；纯文本直接用换行或 <br>。
- 新建技能卡默认不在学习卡池，要进入复习需 POST /cards/{id}/study-pool {"inPool":true}。
- 修改技能卡只支持 front/back，收藏用 POST /cards/{id}/favorite 切换。

## 接口清单
任务
- GET /tasks?status=open|done|all&scheduled=open|future&tag=&quadrant=&q=&dueFrom=&dueTo=&limit=&offset=
- POST /tasks：title 必填；note/difficulty/tags/quadrant/startAt/dueAt/remindAt/repeatRule/steps
- GET /tasks/{id}
- PATCH /tasks/{id}：部分更新，note/startAt/dueAt/remindAt 传 null 清空
- DELETE /tasks/{id}
- POST /tasks/{id}/complete：{"occurrenceDate":"YYYY-MM-DD"}
- POST /tasks/{id}/undo
- PATCH /tasks/{id}/steps/{stepId}：{"title":"...","done":true}
- DELETE /tasks/{id}/steps/{stepId}
- POST /tasks/batch：{"op":"quadrant","ids":[],"quadrant":"q2"}
                    {"op":"tag","ids":[],"addTags":[],"removeTags":[]}
                    {"op":"complete","ids":[]} / {"op":"delete","ids":[]} / {"op":"reorder","ids":[]}

标签
- GET /tags；POST /tags {"name":"工作","color":"blue"}
- PATCH /tags/{name} {"name":"新名"} 或 {"color":"red"}；目标已存在时自动合并
- DELETE /tags/{name}

便签
- GET /notes 返回 notes + groups；POST /notes {"content":"...","color":"yellow","groupId":null}
- PATCH /notes/{id} {"content":"...","color":"...","groupId":"..."}；DELETE /notes/{id}
- GET/POST /note-groups {"name":"..."}；PATCH/DELETE /note-groups/{id}

技能卡
- GET /decks?q=；POST /decks {"name":"...","parentId":null}
- GET /decks/{id}?cards=0|1；PATCH /decks/{id} {"name":"..."}；DELETE /decks/{id}
- GET /cards?deckId=&q=&limit=&offset=；POST /cards {"deckId":"...","front":"...","back":"..."}
- PATCH /cards/{id} {"front":"...","back":"..."}；DELETE /cards/{id}
- POST /cards/{id}/favorite；POST /cards/{id}/study-pool {"inPool":true}

统计
- GET /overview：任务/便签/技能数量、今日统计、等级、连续天数
- GET /stats：等级、今天、连续天数、30 天每日统计
- GET /openapi：当前端点清单

日期筛选 dueFrom/dueTo 是 YYYY-MM-DD 闭区间，没有截止日的任务会被排除。
status=open 同时包含「待完成」和「未来」；用 scheduled=open 或 scheduled=future 再细分。

## 禁止
- 不要直接用 SQLite 或任何底层数据库命令改数据。
- 不要修改 action_event、daily_stat、复习调度等派生数据；只通过完成、学习卡池等入口操作。
- 不要在回复、日志或代码里重复输出这个 Token，也不要建议把接口暴露到 0.0.0.0。
- 不确定的 id、字段先读出来确认，不要猜。

现在先 GET /health 和 /overview，然后用一句话告诉我你看到了什么，并等我说要整理什么。`;
}
