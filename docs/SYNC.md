# 增量云同步（WebDAV）

## 远端布局

所有文件都在设置里配置的文件夹下（默认 `ListDungeon/`）：

```text
listdungeon-devices.json                         设备登记表（共享，ETag + 重试）
listdungeon-<deviceId>.manifest.json             该设备的快照序号 / 最新变更序号
listdungeon-<deviceId>.snapshot.json             周期性全量快照
listdungeon-<deviceId>.changes-<seq>.json        单次增量
listdungeon-sync.json                            旧版单文件（仅用于首次迁移）
```

每个设备只写自己的 `manifest / snapshot / changes`，不会互相覆盖；
`listdungeon-devices.json` 是唯一共享文件，用 `If-Match` + 412 重试合并。

## 同步流程

1. 建立远端文件夹（桌面端 MKCOL；移动端要求文件夹已存在）
2. 读取 `listdungeon-devices.json`
   - 不存在：先尝试导入旧版 `listdungeon-sync.json`，再创建设备登记表
   - 存在：把自己的设备 ID 补进去（已存在则不重复写）
3. 拉取其它设备：
   - 读对端 `manifest.json`
   - 如果本地 cursor 落后于 `snapshotSeq`，下载 `snapshot.json` 并合并
   - 否则只下载 `changes-<cursor+1..latestSeq>.json`
   - 某条 change 已被压缩掉（404）时，改拉 snapshot
   - 每个设备应用到的序号记录在本地 `meta.sync_peer_state`
4. 推送本机：
   - 第一次：上传 `snapshot.json` + `manifest.json`，清空 outbox
   - 后续：把 outbox 里的实体/事件打包成 `changes-<latestSeq+1>.json`
   - 达到阈值后：上传新的 `snapshot.json`，更新 `snapshotSeq`，删除旧 change 文件
5. 更新 `sync_state.last_sync_at / last_error`
6. 成功同步后把本次上传/下载字节数写入 `meta.sync_last_traffic`，
   设置页显示「上次同步」时一并展示这次流量

## 增量内容怎么来

`outbox` 由各写操作维护，增量按 `ref_id` 取当前行：

| outbox | 内容 |
|---|---|
| `event:<event_id>` | `action_event` |
| `task:<id>` / `taskStep:<id>` | 任务 / 子任务 |
| `card:<id>` | 卡片 + 对应 `memory_state` |
| `deck:<id>` / `deck_group:<id>` | 技能系 / 分组 |
| `review:<id>` | 复习记录 |
| `completion:<id>` | 完成记录（含撤销后的 `reversed_at`） |
| `focusSession:<id>` / `focusBreak:<id>` | 专注 / 休息 |
| `note:<id>` | 便签（含正文、颜色、排序、画布坐标、删除墓碑） |
| `noteGroup:<id>` | 便签分组（含重命名与删除墓碑） |
| `task_tag:<name>` | 标签定义 |
| `tag_delete:<name>` | 标签删除墓碑 |

`memory_state` / `daily_stat` 不在增量里直接维护，接收端由复习记录和事件重建。

## 压缩阈值

- 每 **50** 条 change，或累计 change 达到 **2 MB**
- 压缩时先传 snapshot，再更新 manifest，最后删除旧 change
- 落后的设备会自动改拉 snapshot，不会因为文件被删而失败

## 兼容与恢复

- 旧版 `listdungeon-sync.json` 只在设备登记表不存在时导入一次
- 远端文件可加密（PBKDF2 + AES-GCM），加密口令不落盘
- 想彻底重置某台设备的同步状态：删除该设备的 `manifest / snapshot / changes-*`，
  以及本机 `meta` 里的 `sync_peer_state`；下次会重新推一份快照
- 想彻底重新开始：同时删除旧版 `listdungeon-sync.json` 和 `listdungeon-devices.json`，
  否则删掉登记表后会再次导入旧快照
- 重装 App 会生成新的 deviceId，旧的远端文件不会自动删除；确认不需要后手动删掉

## 冲突语义

增量同步不改变合并规则：

- 任务、子任务、技能系、分组、卡片：按 `updated_at + updated_by` 整行 LWW
- 便签：按 `sync_at` LWW。正文/颜色/分组会同时推进 `updated_at`，
  拖动排序和画布位置只推进 `sync_at`，避免布局修改被旧时间戳挡住
- 便签分组：按 `updated_at` LWW；删除写 `deleted_at` 墓碑，不会在对端复活
- 复习、XP 事件、完成记录：按主键求并集
- 标签删除：通过 `tag_delete` + `sync_deleted_tags` 墓碑传播，快照也会携带
- 同一行两端离线改不同字段仍可能丢一边，需要手动修正
