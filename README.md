# clash-rules

为 FlClash / Mihomo 发布公开规则集和客户端扩展脚本。机场订阅由客户端直接导入，仓库不接触机场链接或凭据。

```text
公开规则源 → GitHub Actions → release 分支（规则集 + 扩展脚本）
机场完整订阅 → FlClash → 绑定 flclash.js 覆写分流 → Mihomo
```

## 使用

扩展脚本（非订阅链接）：[flclash.js](https://raw.githubusercontent.com/yuanv4/clash-rules/release/scripts/flclash.js)

1. 在 FlClash 导入并选中机场提供的**完整配置订阅**。
2. 通过上方 URL 导入 `flclash.js` 到脚本列表，并在该订阅的扩展设置中绑定脚本。
3. 使用规则模式应用配置。

脚本仅完整替换 `rule-providers`、`proxy-groups` 和 `rules`，保留机场原有的 `proxies`、DNS、hosts、TUN、嗅探等配置。详细步骤、更新机制及旧 Worker 迁移见 [docs/flclash-extension.md](docs/flclash-extension.md)。

## 分流概览

| 分类 | 分组 / 目标 | 默认策略 |
| --- | --- | --- |
| 基础出口池 | `自动选择` / `美区故障转移` / `节点选择` | 自动测速（排除大陆）/ 美区 `fallback`（排除大陆、港澳）/ 手动全节点；均排除订阅信息，空池回退 `REJECT` |
| 内置直连 | `DIRECT` | 局域网、国内 AI（`cn_ai`）、Steam 国内 CDN（`steam_cn`）、国内服务（`cn_services`）直连，不建组 |
| 拦截 | `广告过滤`、`成人内容` | 默认 `REJECT` |
| 美区 AI | `Google`（含 Gemini）、`OpenAI`、`Anthropic` | 默认 `美区故障转移`，可手动固定美国单节点 |
| 其他代理 | `通用 AI` / `流媒体服务`、`Steam`、`国外服务` | `通用 AI` 默认 `节点选择`，其余默认 `自动选择` |
| 兜底 | `漏网之鱼`（`MATCH`） | 默认 `DIRECT` |

详见 [docs/ai-routing.md](docs/ai-routing.md) 和 [docs/custom-rules.md](docs/custom-rules.md)。

## 构建与发布

需要 Node.js 24 LTS：

```powershell
npm ci
npm test                        # 设置 MIHOMO_PATH 可启用真实内核测试
npm run build                   # 构建 dist/rules 和 dist/scripts
npm run build:scripts           # 仅生成扩展脚本（离线）
node scripts/verify-published-rules.mjs  # 发布后校验线上规则产物
```

[发布工作流](.github/workflows/release.yml)在源码变更、手动触发或每日北京时间 06:30 运行，测试与构建通过后同步到 `release` 分支。Fork 使用时需准备 `release` 分支、开启 Actions 写权限，并更新 [sources.json](sources.json) 中的 `release_base_url` 与自定义源 URL。

上游规则来源及许可证见 [sources.json](sources.json)，本地自定义规则见 [custom/foreign.txt](custom/foreign.txt)。
