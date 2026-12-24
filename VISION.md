# 视觉插件接入指南

[运行环境](GUIDE.md) · [完整示例](examples/checkout.vision.yaml) · [视觉验收脚本](tests/vision-acceptance.ts)

## 真实模型与自动切换

参考 [本地模型指南](LIVE.md)。`strategy: fallback` 优先使用稳定标识，只有控件不存在时才尝试已校验的缓存或视觉定位。该模式只请求定位。未指定策略或选用 `always` 时沿用原有视觉流程。下面的离线协议测试独立保留，可在没有模型权重时运行。

## 快速运行

在已安装依赖的项目根目录执行。只跑 Web 不需要模拟器。

```powershell
npm.cmd run build
npm.cmd run demo:py -- examples/checkout.vision.yaml --web
npm.cmd run demo:ts -- examples/checkout.vision.yaml --web
npm.cmd run test:vision:web
```

执行完整的 Web 和原生 Android 验收。

```powershell
powershell.exe -NoProfile -File .\scripts\accept.ps1 -Suite vision
```

脚本使用本地 SpecRoam28、Appium、Edge 和临时回环 HTTP 服务。`-Suite all` 同时运行第一阶段的严格模式验收。`npm.cmd test` 覆盖插件注册、输入校验、帧一致性、超时、HTTP 协议和旧用例回归。

| 场景 | Web 买家 | Android 买家 | 预期 |
| --- | --- | --- | --- |
| Mock | Python | TypeScript | 各有 2 次视觉点击，订单提交 1 次 |
| OpenAI 兼容服务 | TypeScript | Python | 每组 4 次 HTTP 请求，三方订单一致 |
| 兼容服务返回错误坐标 | Python | TypeScript | 每组 3 次 HTTP 请求，0 次点击，0 次提交 |

商家端始终为 Web。两种插件在自动验收中都使用示例按钮的青绿色像素定位，无法据此推断通用模型的识别率。Mock 的 SKU 与价格判定是预设响应。[本地协议服务](tests/vision-http.ts) 同样使用预设提取和断言值，会核对请求方法、鉴权、模型、JSON 模式、图像与尺寸。验收程序还会比对实际上传图像与落盘截图的摘要。用例不会调用外部模型。用 `-Suite custom` 单独切换到自有服务。

## 配置与执行边界

未声明 `vision` 或 `enabled: false` 时继续执行 STRICT。原始计划摘要不变。启用后由 SDK 选择 HYBRID，Runner 校验模式、能力和计划摘要，不会静默切换插件。

```yaml
vision:
  enabled: true
  provider: mock
  confidenceThreshold: 0.9
  timeoutMs: 8000
```

1. 买家预览时读取当前帧，分别调用 `extract` 提取 SKU、`assert` 判断价格、`locate` 定位预览。商家填入订单号后用 `locate` 定位查询按钮。
2. 运行器校验帧标识、置信度和归一化坐标。以屏幕左上角为原点，横纵坐标均须满足 `0 ≤ c < 1`。Web 映射到 CSS 视口，专用 Android 模拟器按截图物理像素换算。
3. 驱动在点击前复查截图、按钮和焦点。Android 复查像素时跳过顶部 4% 的系统时钟区域，并核对前台包、原生控件范围、文本、启用与显示状态。Web 通过 `elementFromPoint` 核对预期页面和按钮。
4. 下单仍由固定控件执行。写后核对坚持比对完整订单号、租户、SKU、金额、币种与操作 ID。模型没有收到设备句柄，插件接口不提供点击方法。
5. 单次视觉请求有独立超时，仍受步骤和运行总时限约束。超时、未知插件、非法响应、置信度不足或目标不匹配时停止，禁止自动切换到另一供应商。插件内的同步死循环需依靠进程隔离处理，当前未实现隔离。

## 接入自有 OpenAI 兼容模型

复制 [checkout.vision.yaml](examples/checkout.vision.yaml) 到项目根目录，命名为 `checkout.remote.yaml`。将末尾的视觉配置改为以下内容，并将模型名换成服务端实际可用的多模态模型。

```yaml
vision:
  enabled: true
  provider: openai-compatible
  model: your-vision-model
  confidenceThreshold: 0.9
  timeoutMs: 10000
```

在同一 PowerShell 会话配置地址。示例中端口仅用于说明。需要鉴权时，通过运行器环境注入 `VISION_API_KEY`，禁止写入 YAML。

```powershell
$env:VISION_BASE_URL = 'http://127.0.0.1:8000/v1'
npm.cmd run specroam -- validate checkout.remote.yaml
npm.cmd run demo:ts -- checkout.remote.yaml --web
powershell.exe -NoProfile -File .\scripts\accept.ps1 -Suite custom -Plan .\checkout.remote.yaml
```

`validate` 只做本地校验，不会发起推理。服务地址须包含版本前缀，适配器自动追加 `/chat/completions`。本机直连仅认 `127.0.0.1` 和 `[::1]`。外部服务需同时配置 HTTPS 地址、`VISION_API_KEY` 和 `SPECROAM_ALLOW_REMOTE_VISION=1`。禁用 HTTP 跳转和带用户信息、查询参数的地址。发送前确认服务可接收测试截图，商家查询截图含本地订单号。不要在未脱敏的生产页面启用。

适配器采用 [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/)，将 PNG 按 [图像输入格式](https://developers.openai.com/api/docs/guides/images-vision/) 编码为 data URL，使用 `response_format.type=json_object`。服务端必须支持非流式多模态输入、JSON 输出以及 `finish_reason=stop`。每次只收一个候选。适配器会拒绝工具调用、额外字段和超过 64 KiB 的响应。兼容服务需要在 `choices[0].message.content` 内返回 JSON 字符串。

| 操作 | JSON 内容示例 |
| --- | --- |
| 定位 | `{"x":0.34,"y":0.52,"confidence":0.96}` |
| 无法定位 | `{"x":null,"y":null,"confidence":0}` |
| 提取 | `{"value":"A7","confidence":0.98}` |
| 断言 | `{"passed":true,"confidence":0.97}` |

## 注册额外插件

[统一类型](packages/perception/types.ts) 定义 `VisionProvider`，包含 `name`、`version`、`capabilities()` 和三个只读方法。由 [注册中心](packages/perception/registry.ts) 绑定工厂。内置的 [Mock](packages/perception/mock.ts) 可注入测试答案，[OpenAI 兼容适配器](packages/perception/openai-compatible.ts) 封装 HTTP 请求。

外部插件导出同步函数 `register(registry)`。参考 [示例插件](examples/vision-plugin.cjs)，将配置中的 `provider` 换为 `sample` 并启动新的 Runner。

```powershell
$env:SPECROAM_VISION_PLUGIN = (Resolve-Path .\examples\vision-plugin.cjs).Path
```

只加载可信本地模块。它与 Runner 在同一进程中执行，可访问本机环境变量。YAML 不能指定模块路径、密钥或服务地址。工厂在校验和启动时可能被调用多次，构造函数应无网络或设备副作用。插件必须响应 `AbortSignal`，回传本次 `frame.id`，不得记录原始密钥或返回设备命令。重复名称、缺少任一能力或无效插件都会被拒绝。

## 证据与排查

完整视觉验收保存在 `reports/vision/acceptance.html`，Web 专项保存在 `reports/vision/web.html`。单独执行示例使用 `reports/<runId>/`。记录的事件有 `vision.frame`、`vision.result`、`vision.candidate`、`vision.verified`、`vision.clicked`。结果中记录供应商、版本、帧摘要、置信度、延迟和可用的 Token 用量。原始截图单独保存，不写入事件流。提前失败的运行只包含已完成步骤的证据。

| 错误码 | 检查项 |
| --- | --- |
| VISION_UNKNOWN_PROVIDER / VISION_CAPABILITY | 核对插件名称、加载路径和声明的方法 |
| VISION_REMOTE_DISABLED / VISION_HTTPS_REQUIRED | 核对目的地址及远程授权 |
| VISION_BAD_RESPONSE / VISION_HTTP_401 | 核对模型返回结构或鉴权 |
| VISION_LOW_CONFIDENCE / VISION_NO_TARGET | 检查截图可见区域与模型结果 |
| VISION_STALE_FRAME / VISION_TARGET_DENIED | 画面发生变化，或候选位置没有命中预期控件 |
| VISION_TIMEOUT / STEP_TIMEOUT | 检查单次推理与整步的预算 |
