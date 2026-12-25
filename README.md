<img src="docs/brand/specroam.svg" width="76" height="76" alt="SpecRoam" />

# SpecRoam（漫测）

**面向 Web 与 Android 的 AI 原生跨端测试框架**

描述测试目标，让 AI 探索操作路径。独立回放通过后，将路径导出为可重复执行的 YAML 用例。

[官网与互动演示](https://zhwzhz.github.io/specroam/) · [English](README.en.md) · [安装指南](GUIDE.md) · [自主探索](AGENT.md) · [贡献指南](CONTRIBUTING.md) · [Apache-2.0](LICENSE)

输入「查找“蓝牙耳机”，打开商品详情，验证价格等于“299.00”」。Agent 观察当前页面，在已授权控件中选择动作。运行器独立读取价格，再用新会话回放。成功后可以把路径保存为普通 2.0 用例，后续回归无需调用模型。

![SpecRoam Studio 的自主探索页，展示蓝牙耳机的查找路径、价格断言和回放结果](docs/images/studio.png)

## 安装后跑第一个测试

在装有 Edge 的 Windows 电脑上，打开自己的项目目录，选择下面一种方式。两个 SDK 都内置了 Runner 和示例应用，无需克隆仓库、手动构建或设置环境变量。

**[Python 3.11+](sdks/python/README.md)** · [PyPI](https://pypi.org/project/specroam/)

```sh
pip install specroam
python -m specroam demo
```

**[TypeScript · Node.js 24+](sdks/typescript/README.md)** · [npm](https://www.npmjs.com/package/@specroam/sdk)

```sh
npm install @specroam/sdk
npx specroam demo
```

如果 `npm ls @specroam/sdk` 仍显示 0.6.0，可直接从 GitHub 安装同一份 0.7.0 发布包，再运行示例。

```sh
npm install https://github.com/zhwzhz/specroam/releases/download/v0.7.0/specroam-sdk-0.7.0.tgz
npx specroam demo
```

Python 会自动安装 Node.js 运行时。Windows PowerShell 也可以用 `npm.cmd` 和 `npx.cmd`。从 0.6.0 升级请执行 `python -m pip install -U specroam` 或 `npm install @specroam/sdk@latest`，并清除旧的 `SPECROAM_ROOT` 设置。

示例用本地规则查找蓝牙耳机，验证价格为 `299.00`，再打开新会话重跑。看到 `"verdict":"PASS"` 后，在当前项目的 `reports/<runId>/` 中查看截图、`agent.json` 和 `regression.yaml`。复用导出的用例时，执行 `python -m specroam run case.yaml` 或 `npx specroam run case.yaml`，将文件名换成实际路径。

**Android** 需要专用模拟器、adb 和带 UiAutomator2 的本地 Appium。[配置好设备](GUIDE.md#android-环境)后，在上述 `demo` 命令末尾加 `--android`。SDK 已附测试 APK。两个安装包也可从 [GitHub Release v0.7.0](https://github.com/zhwzhz/specroam/releases/tag/v0.7.0) 下载。

## 从源码启动工作台

在 Windows 上安装 Node.js 24 和 Microsoft Edge。在仓库根目录打开 PowerShell，运行以下命令。该示例使用本地规则选择动作，只访问内置商品页面，无需 Python、Android、模型或 API 密钥。

```powershell
npm.cmd ci
npm.cmd run demo:agent
```

终端应输出 `"verdict":"PASS"`。打开 `reports/<runId>/`，可查看 `agent.json`、逐步截图和 `regression.yaml`。将 [免模型任务](examples/agent.offline.yaml) 中的 `299.00` 改为 `999.00` 并重跑，预期得到 `FAIL / ASSERT_MISMATCH` 和 `issue.md`。失败路径不能导出回归用例。

喜欢图形界面可以运行 `npm.cmd run studio`，打开 [本地工作台](http://127.0.0.1:4816/#agent)。首次启动没有历史记录，选择「本地规则」就能试用。上图展示安装模型后的一次真实推理。

## CLI 和 SDK

完成首次运行后，在 PowerShell 使用仓库根目录的命令行入口。无需全局安装。

```powershell
.\specroam.cmd --version
.\specroam.cmd validate examples/agent.offline.yaml
.\specroam.cmd run examples/agent.offline.yaml
.\specroam.cmd studio
```

## 使用本地大模型

在完成上面的安装后，准备 Python 3.11+，按 [本地模型指南](LIVE.md) 安装 Windows x64 CPU 运行时和 Qwen3-VL-2B。首次下载约 1.95 GB。

```powershell
python -X utf8 scripts/install-vlm.py
.\specroam.cmd run examples/agent.web.yaml
```

Agent 把 DOM 或 Android 无障碍控件树整理成候选列表，模型每次选择一个动作。截图作为证据保存。1.0 订单示例另有基于截图的视觉定位回退和缓存，可参阅 [视觉插件指南](VISION.md)。

## 选择测试方式

| 想完成的任务 | 入口 |
| --- | --- |
| 用自然语言探索一条可重复的操作路径 | [探索指南](AGENT.md) · [Web](examples/agent.web.yaml) · [Android](examples/agent.android.yaml) |
| 编写固定步骤、跨端传值或生成草稿 | [通用编排](FLOW.md) · [跨端示例](examples/flow.cross.yaml) |
| 在浏览器录制订单步骤、审核修复和回滚 | [Studio 指南](STUDIO.md) |
| 用 Python 或 TypeScript 调用同一套运行器 | [安装和 SDK 示例](GUIDE.md) · [gRPC 协议](contracts/runner.proto) |
| 接入自定义站点或 APK | [配置测试目标](FLOW.md) · [配置探索权限](AGENT.md) |

## 验证与边界

`npm.cmd test` 运行 Node 和 Python 测试，需先按 [安装指南](GUIDE.md) 安装 Python 依赖。`npm.cmd run test:studio` 驱动真实浏览器检查工作台。`npm.cmd run test:agent` 需要本地模型、专用 Android 模拟器和 Appium。

本版已在 Windows 的 Edge 和 Android 9 模拟器上验证。内置示例中，Web 用 4 次模型决策到达商品页，Android 因提示页多用 1 次，两端都通过了价格断言和独立回放。具体检查见 [双端验收脚本](tests/agent_accept.py)。这些结果仅覆盖示例应用。真机、iOS 和其他宿主操作系统尚未验证。

探索操作限于点击、填写和读取断言。成功路径会再次执行，请使用隔离的测试账号与可重复的数据。工作台仅供本机使用。运行日志、截图和录制文件可能包含敏感内容，分享前请查看 [安全说明](SECURITY.md)。

## 参与项目

欢迎提交可复现的问题和改进建议。详见 [贡献指南](CONTRIBUTING.md) 与 [版本记录](CHANGELOG.md)。

框架和两个 SDK 采用 [Apache License 2.0](LICENSE)。第三方依赖、模型和运行时的来源见 [第三方组件](THIRD_PARTY.md)。
