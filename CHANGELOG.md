# 版本记录

## 0.7.0 · 安装 SDK 后直接运行

- 两个 SDK 内置编译好的 Runner、协议、校验规则、Web 页面和 Android 示例 APK。Python 自动安装 Node.js 24 运行时。
- 运行 `python -m specroam demo` 或 `npx specroam demo` 验证 Web 价格断言和回放。准备专用模拟器和本机 Appium 后可加 `--android`。
- `Runner.local()` 默认在调用方项目生成报告。显式传入源码根目录和 `SPECROAM_ROOT` 仍可覆盖内置 Runner，升级时注意清除旧设置。
- SDK 的 `explore()` 默认策略从 Qwen 改为本地规则。需要原行为时请显式选择 `qwen` 并使用已配置模型的源码运行器。YAML 计划解析保持不变。
- 新增独立安装验收，覆盖 Python、TypeScript、Web、Android 和跨端变量传递。

## 0.6.0 · SpecRoam（漫测）首次公开发行

- 项目统一使用 `specroam` CLI、`specroam` Python 包、`@specroam/sdk` TypeScript 包和 `SPECROAM_` 环境变量前缀。gRPC 服务使用 `specroam.v1`，请同步更新客户端和运行器。早期本地版本的环境变量和 SDK 导入路径需手动迁移。
- 加入 `explore/1` 任务、控件授权、动态决策、预算和循环检测。成功路径通过独立回放后导出普通 2.0 YAML。
- Python 与 TypeScript SDK 支持 `explore` 与 `exploration`。工作台可查看逐步证据、停止任务、下载用例并转入编排页。
- 内置 Web 和 Android 商品页面，包含额外提示页、搜索无结果、价格不符和购买拦截等场景。
- 增加 [免模型 Web 示例](examples/agent.offline.yaml) 和 [双端验收脚本](tests/agent_accept.py)。
- 探索决策读取结构化控件。当前未覆盖纯图片操作、真机和 iOS。

## 0.5.0

- 增加通用 2.0 编排、跨端变量传递、自然语言生成和手动录制。

## 0.4.0

- 增加本地工作台、订单录制、定位修复审核、严格回放和版本回滚。

## 0.3.0

- 增加本地视觉模型接入、主定位失败后的视觉回退、缓存与失效检测。

## 0.2.0

- 增加统一视觉插件接口、注册中心、Mock 和 OpenAI 兼容服务适配器。
