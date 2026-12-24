# Security policy

## Reporting a security issue

Please keep sensitive details out of public issues and pull requests. If the repository offers **Security → Report a vulnerability**, use that private channel. If no private channel is available, ask the maintainer for one without disclosing details. Include the affected version, environment, impact and a minimal reproduction with synthetic data. Omit tokens, private URLs, raw device logs and unredacted screenshots.

## 运行环境

- 维护范围为当前开发线。发现安全问题时，优先使用 GitHub 仓库 Security 页提供的私密报告入口。若入口尚未开放，可先向维护者询问私密联系方式，公开内容仅说明需要联系方式。
- Studio、Runner 和本地模型服务仅供受信任的本机用户使用。不要把监听端口、令牌或模型服务转发到公网。插件和构建脚本会执行本地代码，请先审阅来源。
- 使用专用模拟器和隔离账号。在 `.local/targets.json` 中逐项授权可点击、可输入和可读的控件。成功路径会在新会话再次执行，重启应用不会还原服务器数据。普通 YAML 回归用例需单独审核。
- 远程视觉服务可能接收屏幕内容，请先获得数据授权。默认示例只需本地数据。不要将生产凭据、客户记录、签名密钥或真实付款操作引入探索任务。
- `.local/`、`reports/`、`build/` 和自定义输出目录可能含敏感数据。分享前请检查输入、屏幕截图、日志和数据库副本。误提交凭据后应及时撤销并替换。
