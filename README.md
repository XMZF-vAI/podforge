# 播客工坊 · PodForge

对话驱动的 AI 播客工作站：说想法、传资料，Agent 联网研究 → 产出文字播客稿 → 你确认 → 自动配音合成 → 试听 / 下载 MP3。

- 线上地址：<https://pf.xmzf.space>
- 产品与技术方案：[PODFORGE-PLAN.md](PODFORGE-PLAN.md)

## 功能

- **对话创作**：收集需求、上传参考资料（PDF / MD / TXT）
- **联网研究**：后端自建 `web_search` / `web_fetch` 工具，模型经 function calling 调用
- **结构化播客稿**：分段、口语化、带停顿标记，支持大纲与逐轮修改
- **确认门禁**：文字稿确认后才进入 TTS 合成，避免无效计费
- **TTS 分段合成**：MiniMax `speech-2.8-hd` 生成 MP3，浏览器端 ffmpeg.wasm 拼接
- **作品库**：历史播客管理，热土统一身份登录

## 技术栈

| 层 | 选型 |
|---|---|
| 边缘运行时 | Cloudflare Workers（`src/index.js`，无构建步骤） |
| 静态资源 | Workers Assets（`public/`，MD3 设计语言） |
| 状态同步 | Workers KV（`SYNC` namespace） |
| 大模型 | MiniMax `MiniMax-M3.1-Flash`（function calling） |
| 语音合成 | MiniMax `speech-2.8-hd`（`/v1/t2a_v2`） |
| 存储 | S3 兼容对象存储（MinIO，预签名 URL） |
| 账号体系 | 热土统一身份（`api.rengine.top`） |

音频拼接放在浏览器端（ffmpeg.wasm 单线程版），Worker 只负责 LLM 编排、TTS 代理、存储与状态机。

## 仓库结构

| 路径 | 说明 |
|---|---|
| `podforge/` | Worker 后端 + 浏览器 SPA（线上 `pf.xmzf.space`） |
| `podforge-site/` | 官网落地页静态原型 |
| `pf-deploy-test/` | 部署链路试验 |
| `s3test/` | S3 / MinIO 签名试验 |
| `PODFORGE-PLAN.md` | 产品与技术方案全文 |

## 本地开发

```bash
cd podforge
npm install
cp .dev.vars.example .dev.vars   # 填入真实密钥
npm run dev                      # http://localhost:8799
```

部署：

```bash
npm run deploy          # cf CLI 部署
# 或 npx wrangler deploy
```

## 密钥与安全

- `.dev.vars`、`.dev.vars.json` 已被 `.gitignore` 排除，**不要提交**。
- 生产环境密钥通过 `wrangler secret put` / `wrangler secret bulk` 上传。
- `node_modules/`、`.wrangler/`、`.cloudflare/`、`out/` 与日志均不入库。

## 开源协议

[MIT](LICENSE) © 2026 XMZF-vAI
