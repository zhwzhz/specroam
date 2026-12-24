# 真实模型定位与缓存

[验收脚本](tests/live.ts) · [示例计划](examples/checkout.live.yaml) · [插件接口](VISION.md)

## 快速开始

在已配置的 Windows 项目根目录运行。模型、Appium 和 Android 模拟器由脚本按需启动并在结束后关闭。

```powershell
npm.cmd run test:live
```

只需要浏览器时执行 `npm.cmd run test:live:web`。完整验收有 Android 买家和 Web 买家各四组，并额外测试一次商家查询按钮变更。各组调用 Python 或 TypeScript SDK。每次执行验收都使用独立批次，保证初次推理不会受到上次缓存影响。

| 场景 | 真实界面变化 | 应观察到的行为 |
| --- | --- | --- |
| 常规定位 | 标识可用 | 直接使用控件，无需模型和缓存 |
| 标识变更 | 预览按钮的 DOM ID 或 Android accessibility ID 改变 | 主定位失败，模型分析当前截图，核对目标后点击 |
| 跨进程复用 | 同一界面，切换 SDK 并新建运行器进程 | 命中 SQLite，点击前复查，不再调用模型 |
| 按钮移动 | 同一标识缺失，控件移动到另一处 | 像素指纹不符，淘汰旧点，模型重新定位 |
| 商家按钮变更 | 商家搜索按钮更换 ID | 卖家页面独立定位，不使用买家缓存 |

查看 `reports/live/acceptance.html`。场景名可跳转到原始截图与点击位置，订单号可打开包含事件和证据引用的 JSON。`reports/live/<批次>/runtime-timings.txt` 记录从本地推理服务日志筛选的计时。完整验收为每组校验恰好一次 POST、同一订单、操作归属、调用次数与缓存事件，验收失败时不覆盖上次报告。

## 单条用例

请先按下文安装权重。以下示例使用同一组普通运行缓存，首次运行将定位结果保存到 `reports/vision-cache.sqlite`，第二次即使推理端口改变，也会在相同模型版本下尝试复用。模型加载和校验时间不包含在用例计时内。

```powershell
powershell.exe -NoProfile -File .\scripts\live.ps1 -WebOnly -Plan examples/checkout.live.yaml -Layout renamed
powershell.exe -NoProfile -File .\scripts\live.ps1 -WebOnly -Plan examples/checkout.live.yaml -Layout renamed
powershell.exe -NoProfile -File .\scripts\live.ps1 -WebOnly -Plan examples/checkout.live.yaml -Layout moved
```

去掉 `-WebOnly` 即可使用 Android 买家与 Web 商家。`-Layout` 选择测试应用的布局变体，可用值为 `normal`、`renamed`、`moved` 和 `seller-renamed`。这些变体真实改变本地示例页面或原生控件。脚本会为单项计划输出事件列表和最终结果。

## 新机器安装

先按 [安装指南](GUIDE.md) 安装 Node、Python 和 Android 依赖。模型安装脚本需要 Python 3.11 以上。首次下载约 1.95 GB，预留至少 3 GB 磁盘空间及足够的运行内存。

```powershell
python -X utf8 scripts/install-vlm.py
npm.cmd run test:live
```

安装器固定 [Qwen3-VL-2B-Instruct GGUF](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF) 的 Q4_K_M 权重和 F16 视觉投影，以及 [llama.cpp b13665 Windows x64 CPU 版](https://github.com/ggml-org/llama.cpp/releases/tag/b13665)。下载自 Qwen 的 ModelScope 或 Hugging Face 仓库以及 GitHub Releases。逐文件核对 SHA-256 后放到 `.local/vlm`，不修改全局 PATH。已存在的权重校验通过后直接复用。模型、调试签名和本机数据库不随源码分发。

`scripts/live.ps1` 通过随机端口启动本机 llama-server，仅监听 `127.0.0.1`，使用临时令牌，测试结束后关闭。使用 [llama.cpp 多模态服务](https://github.com/ggml-org/llama.cpp/blob/master/tools/mtmd/README.md) 的兼容接口。日常本地运行不需要云端密钥。默认图像预算为 1024 Token。资源有限时可使用 `-ImageTokens 768`，推理引擎对低于 1024 的定位精度有提示，建议先用本机截图验证。

## 策略与失效规则

```yaml
vision:
  enabled: true
  strategy: fallback
  provider: openai-compatible
  model: qwen3-vl-2b-local
  grounding: qwen
  confidenceThreshold: 0.90
  timeoutMs: 60000
  cache:
    enabled: true
    ttlMs: 86400000
```

- **常规定位**　Web 使用 `#preview` 和 `#search`，Android 使用预览按钮的 accessibility ID。只在找不到控件时切换。控件被禁用、重复、焦点丢失、会话故障和点击后异常不能触发补点。订单提交仍走固定控件。
- **定位协议**　`grounding: qwen` 将真实截图送入兼容接口，要求返回一对千分制整数坐标及置信度，支持单点列表。拒绝多点、越界、额外字段和低于门槛的结果。`grounding: normalized` 保留原来的归一化协议。置信度是模型自报数值，不代表实测准确率。
- **缓存隔离**　[SQLite 缓存](packages/perception/cache.ts) 以模型、适配器版本、提示、操作、角色、租户、语言、平台及服务修订标识等生成摘要。缓存仅保存摘要、尺寸、坐标、置信度和时间，最多保留 2048 条。单次成功确认后写入，默认有效 24 小时，命中不续期。
- **画面校验**　比较解码后的像素指纹和尺寸。专用 Android 模拟器忽略顶部 4% 系统时钟区域。影响画面的动态内容也可能导致失效，这是当前保守策略的成本。切换模型权重、提示或环境应更新 `SPECROAM_VISION_REVISION`，内置脚本会加入权重与图像预算。
- **点击保护**　[运行器](packages/runtime/checkout-vision.ts) 发现过期、时间倒退、尺寸或像素变化、阈值提高或非法坐标时淘汰记录。命中的点仍要通过当前控件的文字、位置、可用性与画面复核。命中后的目标验证失败时只允许在点击前追加一次推理。提交动作不会由视觉插件发起或重试。
- **证据与边界**　`locator.hit/miss`、`cache.miss/hit/stored/invalidated` 及 `vision.*` 记录每次选择。当前适用于本地示例中的预览和商家查询按钮，尚未覆盖业务应用、真机、复杂动态页面或任意自然语言动作。实际项目接入时要提供自己的主定位规则、状态确认和可点击目标白名单，并为原始截图设置脱敏与保留策略。
