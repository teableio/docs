# Teable Help 仓库说明

新增或修改页面、SEO 元数据、内链或统计时，先阅读并遵循 [.github/SEO_AND_ANALYTICS.md](.github/SEO_AND_ANALYTICS.md)。图片处理与本地开发命令见 [README.md](README.md)。

Teable Next 文档以 `codex/teable-next-user-guide` 为主分支。写入此分支会触发 [Next 帮助站](https://next-help.teable.ai/) 的生产部署，包含定时任务写入的中文修订。现有帮助中心继续使用 `main`。

撰写 Teable Next 中文功能文档时，先读[搭建者文档写作规范](.github/TEABLE_NEXT_GUIDE.zh-CN.md)。推送前按 [Next 站点说明](README.md#teable-next-help) 构建并预览。现有自动修订脚本检查 [PR #342](https://github.com/teableio/docs/pull/342) 是否处于草稿状态。独立站发布无需合入这个 PR。

按独立修复分别提交，检查实际预览输出并安排独立子 agent review；将新发现的独立问题记录到当前修复计划。
