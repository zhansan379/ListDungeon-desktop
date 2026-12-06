# 发版与在线更新

发版走 GitHub Actions：推一个 `v*` tag，CI 构建 NSIS 安装包、签名、生成 `latest.json`，并把三个文件挂到同一个 Release 上。客户端把更新源指向 `latest.json` 即可在线更新。

## 一次性配置

### 1. 上传签名私钥

本地私钥在 `src-tauri/.keys/listdungeon.key`（已 gitignore）。把它的内容存成仓库 Secret：

```powershell
Get-Content src-tauri/.keys/listdungeon.key -Raw |
  gh secret set TAURI_SIGNING_PRIVATE_KEY --repo zhansan379/ListDungeon-desktop
```

如果私钥带密码，再加一个：

```powershell
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo zhansan379/ListDungeon-desktop
```

私钥丢了就无法给已安装的客户端发更新（公钥写死在内嵌的 `tauri.conf.json` 里），务必备份。

### 2. 客户端更新源

App 内置了默认更新源（GitHub 最新 Release 的 `latest.json`），安装后开箱即可检查更新，无需手动配置：

```
https://github.com/zhansan379/ListDungeon-desktop/releases/latest/download/latest.json
```

需要走自建/镜像地址时，在设置 → 系统 → 软件更新 → 更新源里覆盖；清空后恢复默认。地址必须是 HTTPS。

## 每次发版

1. 同步版本号（四处都要改）：
   - `package.json`
   - `src-tauri/tauri.conf.json`
   - `src-tauri/Cargo.toml`
   - `src/platform/appContext.ts` 的 `APP_VERSION`
2. 可选：写 `release-notes.md`（更新说明，会同时进 Release 和 App 的更新弹窗）。
3. 提交并打 tag，tag 必须和版本一致（`1.0.1` → `v1.0.1`，脚本会校验）：

```powershell
git add -A
git commit -m "chore(release): v1.0.1"
git tag v1.0.1
git push origin main --tags
```

CI 完成后会创建 Release，包含：

- `ListDungeon_1.0.1_x64-setup.exe`
- `ListDungeon_1.0.1_x64-setup.exe.sig`
- `latest.json`（`platforms["windows-x86_64"]` 指向该 Release 的 exe）

`releases/latest/download/latest.json` 只跟踪最新的正式 Release，所以**每个 Release 都必须带 latest.json**；重新跑同 tag 的流程会用 `--clobber` 覆盖资产。

## 本地发版

```powershell
npm run tauri:build -- --bundles nsis
node scripts/make-latest-json.mjs
```

`make-latest-json.mjs` 用 `GITHUB_REPOSITORY` / `GITHUB_REF_NAME` 拼下载地址，本地跑时默认仓库为 `zhansan379/ListDungeon-desktop`、tag 为 `v<version>`。生成后手动把 exe、sig、latest.json 传到 Release。

## 升级与数据安全

- 结构迁移前会自动备份数据库：Rust 用 `VACUUM INTO` 生成一致性快照（包含 WAL 中已提交的数据），存到 `%APPDATA%\com.listdungeon.desktop\backups`，只保留最近 5 份。
- 备份失败会中止迁移并弹窗说明，数据库保持原样。
- 版本不再「对不上就重建」：由更新版本创建的库（降级）或 23 之前的未知旧库会拒绝打开并提示，原文件保留。
- 以后改表结构：改 `src/data/sqlite/schema.ts` → `SCHEMA_VERSION + 1` → 在 `src/data/sqlite/migrate.ts` 的 `MIGRATIONS` 里追加 `{ to: 新版本, run }`。旧表的新列用 `addColumnIfMissing` 补，新表/索引交给 `SCHEMA`。

## 常见问题

- **检查更新失败**：先确认 latest.json 地址能直接打开且返回 JSON；GitHub 在国内可能访问慢，可换自建 HTTPS 静态目录，只改客户端更新源，签名校验不受影响。
- **签名校验失败**：Release 里的 exe 和 latest.json 中的 signature 必须来自同一次构建；不要手工改写 `.sig` 内容。
- **没有弹出更新**：版本号必须大于当前安装版本；`tauri.conf.json` 的 version 决定安装包版本。
- **预发布测试**：用 `v1.0.1-beta.1` 这类 tag 时，`releases/latest` 不会指向它，测试端把更新源改成固定地址 `https://github.com/zhansan379/ListDungeon-desktop/releases/download/v1.0.1-beta.1/latest.json`。
