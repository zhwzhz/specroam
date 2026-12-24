# 版本记录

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
