# ListDungeon 文档

| 文档 | 内容 |
| --- | --- |
| [实施记录](IMPLEMENTATION.md) | 桌面端落地结构、复用率与偏差 |
| [UI 审计](UI-AUDIT.md) | 页面截图、可访问性与样式检查 |
| [UI/UX 评审](UI-UX-PRO-MAX-REVIEW.md) | 界面问题的外部视角记录 |
| [本地 AI 数据接口](AI-API.md) | 127.0.0.1 HTTP 接口、Token、端点与故障排查 |
| [AI 复述教练](AI-COACH.md) | 闪卡口述作答、本地表达标注与 AI 点评的设计和实现 |
| [增量云同步](SYNC.md) | WebDAV 远端布局、增量流程与冲突规则 |
| [发版与在线更新](RELEASE.md) | GitHub Actions 发版、签名、latest.json 与客户端更新源 |
| [界面截图与演示](screenshots/) | 中英文 Mock 数据的截图与 GIF |

截图由 `node scripts/capture-docs.mjs` 生成，默认使用 1320×860 视口和冒险模式；GIF 由 `node scripts/capture-gifs.mjs all zh` / `all en` 生成。中文素材在 `screenshots/zh/`，英文素材在 `screenshots/en/`。
