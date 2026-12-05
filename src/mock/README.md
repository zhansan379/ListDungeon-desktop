# 临时 Mock 数据

开发时用来看页面效果和边界情况（长标题、长备注、URL、emoji、未来任务、跨周/跨月的已完成档案、空状态等）。

不预置真实牌组：内置技能系仍从空开始，需要时在「内置技能系」里添加。

另外会写入一个假的「Mock 闪卡练习」牌组（36 张卡、最近 21 天的复习记录、未来 7 天到期预测），用来给成长页的「闪卡学习」堆叠柱状图提供数据；单独删除时按 `mock-card-`、`mock-deck-`、`mock-review-` 前缀清理即可。

## 行为

- 只在开发模式（`import.meta.env.DEV`）启用；生产构建自动关闭。
- 使用独立的数据库：
  - 浏览器预览：IndexedDB `listdungeon-browser` / `snapshots` 里的 `listdungeon.listdungeon-mock.sqlite`
  - 桌面端：`app_data_dir/listdungeon-mock.db`
- 不会碰真实库 `listdungeon`。
- 第一次打开会写入一次；之后由 `meta.mock_seed_version` 判断是否已经写过。
- 数据 ID 全部以 `mock-` 开头，方便整体删除。

## 文件

- `config.ts`：开关、数据库名、种子版本。
- `seed.ts`：任务 / 步骤 / 完成记录 / 30 天事件 / 每日统计 / 待同步队列，以及 Mock 闪卡牌组与复习记录；另预置「灵感收集 / 工作记录 / 读书摘抄 / 未分组」的中英文示例便签，覆盖格式、空便签和分组看板。
- `index.ts`：对外导出。

## 强制重灌

把 `config.ts` 里的 `MOCK_SEED_VERSION` +1，重新进入页面即可。

或者在浏览器控制台删掉 mock 库（浏览器预览用 IndexedDB 快照）：

```js
indexedDB.deleteDatabase('listdungeon-browser');
```

## 删除 Mock

1. 删除整个 `src/mock` 目录。
2. 打开 `src/platform/db.ts`：
   - 删掉 `import { MOCK_DATABASE_NAME, maybeSeedMockData } from '../mock';`
   - 把 `createDriver(MOCK_DATABASE_NAME)` 改回 `createDriver('listdungeon')`
   - 删掉 `await maybeSeedMockData(db);`
3. 清掉上面提到的 mock 数据库。
