# SpecRoam（漫测）· 安装与运行指南

[项目首页](README.md) · [探索 Agent](AGENT.md) · [贡献指南](CONTRIBUTING.md)

## 安装 SDK

在装有 Edge 的 Windows 电脑上，打开自己的项目目录。选择一种语言即可跑通内置的 Web 测试。

| 环境 | 安装 | 执行示例 | 运行已有用例 |
| --- | --- | --- | --- |
| Python 3.11+ | `python -m pip install specroam` | `python -m specroam demo` | `python -m specroam run case.yaml` |
| Node.js 24+ | `npm install @specroam/sdk` | `npx specroam demo` | `npx specroam run case.yaml` |

运行器、示例网页和测试 APK 已打包。Python 通过 [nodejs-wheel-binaries](https://pypi.org/project/nodejs-wheel-binaries/) 安装独立的 Node.js 24 运行时，无需系统 npm。首次测试无需下载模型。看到 `PASS` 后，从当前项目的 `reports/<runId>/` 查看证据和回放用例。设置 `SPECROAM_REPORTS` 可更改输出路径。

### Android 环境

仅在专用测试模拟器运行。准备好 PATH 中的 adb、带 UiAutomator2 驱动的本地 Appium 和一台已启动的模拟器。用 `adb devices` 核对序列号。以下示例假设 Appium 使用默认回环地址和端口，其他端口可用 `SPECROAM_APPIUM` 指定。

```powershell
$env:SPECROAM_SERIAL = 'emulator-5574'
# 选择与你安装的 SDK 对应的一条命令
python -m specroam demo --android
npx.cmd specroam demo --android
```

SDK 会安装示例 APK。若模拟器上有使用其他签名的同包名应用，请使用新的测试模拟器。运行自己的应用时，按[编排指南](FLOW.md)在调用方项目里配置授权目标。Studio 和可选本地 Qwen 模型仍使用源码环境。

## 从源码开发

已验证 Windows 10 x64、Node 24.15、npm 11、Python 3.13、JDK 18、Microsoft Edge。需要 Node 24 或更新版本的内置 SQLite、Python 3.11+。运行 Android 验收还需 JDK、硬件虚拟化和兼容的 Android 模拟器加速环境。

```powershell
npm.cmd ci
python -m pip install --target .local/py -r requirements-dev.txt
npm.cmd run build
npm.cmd test
```

Windows 默认使用已安装的 Edge。也可执行 `npx.cmd playwright install chromium`，然后设置 `$env:SPECROAM_BROWSER = 'chromium'`。Python 启动器 `scripts/python.py` 同时支持普通解释器和 Windows 嵌入式解释器。项目包含 Python 生成文件，修改协议后用 `python scripts/python.py scripts/gen-proto.py` 重新生成。

### 从源码准备 Android 验收环境

1. 用 Android Studio SDK Manager 或 sdkmanager 安装 `platform-tools`、`emulator`、`platforms;android-34`、`build-tools;34.0.0` 和 `system-images;android-28;default;x86_64`。仅在测试用模拟器上运行。
2. 将 `JAVA_HOME` 指向 JDK，确保 `javac`、`java`、`keytool` 可用。设置 `ANDROID_HOME` 或将 `-Sdk` 参数传给脚本。若未指定，可在本机的 `.local/android-sdk.txt` 中写入一行 SDK 绝对路径。默认备用目录是 `%LOCALAPPDATA%\specroam-android-lab`。
3. 执行 `npm.cmd ci --prefix scripts/android` 安装 Appium 3.9.1 与 UiAutomator2 驱动 6.9.3。如果 SDK 的 `automation` 子目录已安装相同版本，脚本也支持从该目录加载。
4. 运行 `powershell.exe -NoProfile -File .\scripts\accept.ps1`。脚本基于 [SpecRoam28 配置](scripts/android/SpecRoam28.ini) 在项目目录创建或复用测试 AVD。APK 由 aapt2、javac、D8、zipalign 与 apksigner 在本地生成。`build/fixture.jks` 仅用于签署示例 APK，不得用作正式应用发布密钥，也不会放入 SDK。

若已有自行管理的专用模拟器和本机 Appium，可单独调试。以下命令要求 `adb` 在 PATH，设备序列号和 Appium 端口须与当前环境一致。

```powershell
$env:SPECROAM_SERIAL = 'emulator-5574'
$env:SPECROAM_APPIUM = 'http://127.0.0.1:4723'
npm.cmd run build
npm.cmd run build:apk
npm.cmd run demo:py
npm.cmd run demo:ts
npm.cmd run specroam -- run examples/checkout.yaml
npm.cmd run test:android
```

## 通用测试编排

运行 `npm.cmd run studio` 后打开 http://127.0.0.1:4816/#flow 。输入中文或英文需求，选择本地规则或 Qwen，生成草稿后可以编辑步骤、导入导出 YAML、在设备预览里手动录制，并执行 Web 与 Android 测试。

[编排与自然语言指南](FLOW.md) · [跨端示例](examples/flow.cross.yaml)

```powershell
npm.cmd run build
npm.cmd run specroam -- validate examples/flow.cross.yaml
npm.cmd run specroam -- run examples/flow.web.yaml
powershell.exe -NoProfile -File scripts/accept.ps1 -Suite custom -Plan examples/flow.cross.yaml
```

## 订单示例

Python 和 TypeScript 调用同一套 gRPC Runner，执行同一份 [checkout.yaml](examples/checkout.yaml) 或 [checkout.ir.json](examples/checkout.ir.json)。买家在日语 Android 原生应用下单，商家在英语 Web 页面搜索完整订单号，框架并行查询只读接口，最后比对订单与操作归属。

当前业务环境是随仓库提供的本地示例。测试会驱动实际浏览器和模拟器，不访问线上订单系统，不需要模型密钥。`intent` 保留中文说明，执行由审核过的五类固定操作决定。未启用视觉的用例沿用 `STRICT`，显式启用视觉后使用 `HYBRID`。录制和严格回放目前覆盖这个本地订单流程。

## 可视化工作台

在项目根目录执行 `npm.cmd run studio`，打开 http://127.0.0.1:4816 。工作台支持查看执行证据、录制订单步骤、审核定位修复、严格回放与回滚。新环境先完成下方依赖安装。仅在 Web 上使用 Mock 时无需安装模型和 Android 环境。

[工作台和录制回放指南](STUDIO.md)

## 本地真实视觉模型

在已配置模型和 Android 环境的项目根目录执行 `npm.cmd run test:live`，自动启动 Qwen3-VL-2B、Edge 和 Android 模拟器。只跑 Web 可用 `npm.cmd run test:live:web`。新环境请先按本文安装常规依赖，再执行 `python -X utf8 scripts/install-vlm.py`。模型权重仅保留在本机，不包含在源码包内。

[接入与缓存说明](LIVE.md) · [真实模型用例](examples/checkout.live.yaml)

## 视觉插件

[视觉插件接入指南](VISION.md) · [YAML 用例](examples/checkout.vision.yaml)

在配置好依赖的 Windows 机器运行以下命令。视觉验收使用 Mock 与本机 OpenAI 兼容测试服务，不需要模型密钥。将 `-Suite vision` 改为 `-Suite all` 可同时验收原有流程。

```powershell
powershell.exe -NoProfile -File .\scripts\accept.ps1 -Suite vision
```

## 在已配置的 Windows 机器运行

在项目根目录打开 PowerShell。一次完整跨端验收只需下面一条命令。

```powershell
powershell.exe -NoProfile -File .\scripts\accept.ps1
```

脚本编译 Runner 和 APK，为项目专用的 SpecRoam28 模拟器启动无窗口 Android 9，按需启动本地 Appium，在 4 组断言全部符合预期后写出本地报告 `reports/acceptance.html` 和摘要 `reports/acceptance.json`。最后关闭本次启动的进程。默认端口为 5574，冲突时可加 `-Port 5576`。模拟器数据、启动日志在 `.local/`。请勿同时运行多个使用同一 AVD 的验收脚本。

| SDK | 场景 | 框架应返回 | 验收检查 |
| --- | --- | --- | --- |
| TypeScript | 正常下单 | PASS | 三方订单一致 |
| Python | 正常下单 | PASS | 同一计划摘要，另起独立订单 |
| TypeScript | 商家页错单 | FAIL / ASSERT_MISMATCH | 仅订单号改变，金额相同也能拦截 |
| Python | 模拟首次回执丢失 | PASS | 查到唯一操作，重新读取界面，只点击一次 |

这里的 `lost-ack` 在买家提交成功后主动丢弃首次返回值，用来验证运行器的恢复逻辑。实际网络断开和进程崩溃还需单独验证。每组检查一次写入意图、一次服务端 POST、操作 ID、连续事件序号和三张截图。预期内的错单会在报告里保留 FAIL。

### 日常开发

```powershell
npm.cmd test
npm.cmd run specroam -- validate examples/checkout.yaml
npm.cmd run demo:ts -- --web
npm.cmd run demo:py -- --web
```

`npm test` 会先编译，再运行 75 项 Node 测试和 6 项 Python 测试，包含实际 Web 流程，无需手机。`--web` 显式改用独立的日语 Web 买家页面，计划摘要也会随之改变。Android 缺席时原用例直接返回 `EMULATOR_REQUIRED`。

## 使用 SpecRoam CLI

先完成 `npm.cmd run build`。Windows 下使用 `.\specroam.cmd`，或运行 `npm.cmd run specroam -- --help`。如果希望从其他项目直接输入 `specroam`，可在源码目录选择执行 `npm.cmd link`。该命令会创建本机全局链接，普通试用无需此步骤。

```powershell
.\specroam.cmd --help
.\specroam.cmd generate '在搜索框输入「蓝牙耳机」，点击搜索，检查结果包含「耳机」' --out my-flow.yaml
.\specroam.cmd validate my-flow.yaml
.\specroam.cmd run my-flow.yaml
```

`generate` 不会覆盖已有文件。路径相对于调用目录解析。默认报告输出到项目的 `reports/`，也可用 `SPECROAM_REPORTS` 指定。用 `specroam get <run-id>` 查询相同目录中的运行。要启动工作台，执行 `.\specroam.cmd studio`。

## 用 SDK 编写测试

直接调用 `Runner.local()` 会使用内置运行器。显式传入源码目录或设置 `SPECROAM_ROOT` 可以使用自行构建的运行器，传参优先。升级后若有遗留设置，在 PowerShell 执行 `Remove-Item Env:SPECROAM_ROOT -ErrorAction SilentlyContinue` 即可恢复默认行为。

SDK 的 `explore` 默认使用本地规则。需要 Qwen 时，请先完成[模型设置](LIVE.md)并显式指定 `qwen` 和对应的运行器目录。YAML 中选择的策略不变。

仅在维护 SDK 时需要从源码打包。准备上面的源码依赖、JDK、Android 平台 34 和构建工具 34.0.0。验收脚本会在仓库外创建临时环境安装生成的 wheel 和 tgz。

```powershell
npm.cmd run pack:sdk
python -X utf8 scripts/check-release.py
npm.cmd run test:sdk
npm.cmd run test:sdk:android
```

在仓库根目录运行 [Python 示例](examples/checkout.py) 或 [TypeScript 示例](examples/checkout.ts)。两个客户端都支持自行启动本地 Runner 和连接同一已启动的 Runner。示例中的 Android 设备需提前就绪。

```python
from specroam import Runner

with Runner.local() as runner:
    run = runner.submit_file("examples/checkout.yaml")
    for event in run.watch():
        print(event.seq, event.kind, event.step_id)
    result = run.assert_passed()
```

```typescript
import { Runner } from '@specroam/sdk';

async function checkout() {
  await using runner = await Runner.local();
  const run = await runner.submitFile('examples/checkout.yaml');
  for await (const event of run.watch()) {
    console.log(event.seq, event.kind, event.stepId);
  }
  return run.expectPassed();
}
```

调用 `submit_file` 或 `submitFile` 时使用调用方能访问的用例路径。默认每次 `Runner.local()` 都创建一个子进程。另可用 `npm.cmd run server` 启动常驻服务，首行 JSON 包含回环地址和临时令牌，供 Python `Runner(endpoint, token)` 和 TypeScript `Runner.connect(endpoint, token)` 共用，请勿把令牌写入日志。

## 从用例到报告

| 代码入口 | 职责 |
| --- | --- |
| [协议](contracts/runner.proto) 与 [IR Schema](contracts/plan.schema.json) | 统一协议、数据类型和字段约束 |
| [编译器](packages/compiler/index.ts) | 限制 YAML 输入，验证角色、操作、影响级别、依赖和写后校验，生成分层执行计划与 SHA-256 |
| [运行服务](packages/runtime/server.ts) | Describe、Validate、Start、Get、Watch、Cancel，SQLite 事件和请求去重 |
| [录制库](packages/recordings/store.ts) / [工作台](packages/studio/server.ts) | 记录步骤与标识、验证草稿、审核、严格回放和版本切换 |
| [探索引擎](packages/agent/engine.ts) / [决策器](packages/agent/planner.ts) / [权限策略](packages/agent/policy.ts) | 逐步决策、动作复核、独立断言、回放和导出 |
| [通用编译器](packages/flow/compile.ts) / [执行器](packages/flow/runtime.ts) | 2.0 计划、变量、依赖和设备执行 |
| [生成器](packages/flow/generate.ts) / [本地模型](packages/flow/qwen.ts) | 中英文规则和本地 Qwen 结构化草稿 |
| [执行引擎](packages/runtime/engine.ts) | 调度、取消、超时、写入对账、证据采集和断言 |
| [Android](packages/drivers/android.ts) / [Web](packages/drivers/web.ts) | UiAutomator2 原生控件、Playwright 浏览器和隔离上下文 |
| [示例服务](packages/runtime/fixture.ts) / [原生应用](fixtures/android/CheckoutActivity.java) | 创建独立内存订单，提供商家视图和只读核对接口 |
| [Python SDK](sdks/python/src/specroam/__init__.py) / [TS SDK](sdks/typescript/src/index.ts) | 协商能力、提交、订阅、续读、取消与断言 |
| [验收程序](tests/acceptance.ts) | 驱动两个客户端并校验落盘证据和预期结论 |

**执行顺序**　`locate → submit → (shop ∥ ledger) → compare`。订单号保留前导零，金额用最小货币单位字符串表示。仅在提交前校验商品与价格通过后点击一次。商家页面和接口分别取值，两者共享示例数据源。以买家回执和用例输入作为业务期望，接口还必须匹配本次 `operationId`。APK 通过 `adb reverse` 访问本机回环服务。

**去重与续读**　同一个报告目录内，相同 `request_id` / `requestId` 和相同载荷返回原运行 ID。载荷不同返回 `REQUEST_CONFLICT`。业务重试需复用首次请求 ID。调用 `watch(after_seq=n)` 或 `watch(String(n))` 从下一条事件续读。客户端重连可读取 SQLite 中的运行快照，取消进行中的任务需连接持有该任务的 Runner。

**诊断与证据**　默认输出到 `reports/<runId>/`，含标准化的 `plan.json`、逐事件的 `result.json` 及成功采集的 `preview.png`、`receipt.png`、`seller.png`。可用 `npm.cmd run specroam -- get <runId>` 查询当前 SQLite 数据库。证据、录制库、数据库和视觉缓存均留在本地。`SPECROAM_REPORTS` 可切换独立目录。CLI 执行退出码依次为 PASS 0、FAIL 1、ERROR 2、INCONCLUSIVE 3、CANCELLED 4。

**故障注入**　设置 `SPECROAM_INJECT` 为 `wrong-order`、`lost-ack` 或 `unverifiable` 后执行单个示例。最后一种同时丢弃首次回执并让只读查询得不到匹配行，框架须返回 `OUTCOME_UNKNOWN`，不得再次点击。测试完成后清空该环境变量。`test:android` 会为每组显式指定注入方式。

## 当前边界和下一步

- 1.0 订单计划仅支持示例的五个固定节点、角色、测试商品与本地环境。首个接入点应是实际测试应用的稳定控件标识、专用租户、可查询本次操作的只读接口和可重置的数据。未接入前保持本地示例隔离。
- 一个 Runner 同时执行一条计划。通过本地独占端口约束模拟器使用，未实现多机租约、进程崩溃接管或持久化真实业务对账。Watch 可以重读已保存事件，不能恢复已被强制终止的设备会话。
- 调试证据包括原始截图和示例输入。接入实际业务前需要增加敏感字段及截图脱敏、凭据隔离、证据留存策略。
- 2.0 当前支持七类 UI 动作和基于设备预览的手动录制。可通过本地配置接入专用测试站点及 APK。真机、iOS、分布式调度和长时间稳定性测试尚未覆盖。
