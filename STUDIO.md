# SpecRoam Studio（漫测）· 订单录制与审核

通用 2.0 用例请阅读 [编排与手动录制指南](FLOW.md)。本页只介绍 1.0 内置的日语买家、英语商家、只读 API 订单流程。买家可选 Web 或原生 Android 模拟器。录制从执行引擎获取结构化步骤、动态变量和实际命中的控件标识。它不会监听系统键鼠、录制任意应用，也不会自动更新业务代码。

## 第一次使用

在 [安装指南](GUIDE.md) 的依赖安装完成后，从项目根目录执行 `npm.cmd run studio`。使用浏览器打开 http://127.0.0.1:4816 。终端按 Ctrl+C 停止。工作台只监听本机回环地址，使用随机会话值保护写请求。同一服务一次仅运行一项任务。不要把它转发到公网。

- 首次启动时录制库为空。用 Mock 在 Web 录制一个订单流程，查看步骤和截图，验证通过后再批准回放。
- 从空目录开始时，先在同一个 PowerShell 窗口设置 `$env:SPECROAM_STUDIO_DIR = Join-Path (Get-Location) 'reports/my-studio'`，然后启动服务。端口可用 `SPECROAM_STUDIO_PORT` 指定。清除变量并重启即可回到默认目录。
- Mock 在示例截图上查找指定颜色，无需模型。Qwen3-VL 2B 使用 [本地模型](LIVE.md)，首次安装执行 `python -X utf8 scripts/install-vlm.py`。页面上的已安装表示找到所需文件，执行时另行校验权重。回放和正反例验证不加载模型。
- Android 任务由脚本启动项目专用 SpecRoam28 模拟器和 Appium，结束时回收进程。请避免同时运行占用该模拟器的脚本。运行器只向本地示例订单服务写入测试订单。

## 复现一次修复

**已有示例时**　点击最近修复中的 Web 或 Android 卡片，打开录制证据。预览步骤的红圈标出模型在点击前截图上的落点，下一张截图是点击后的预览。返回版本详情，点击严格回放，选择“改名后移动”。通过后在运行详情核对两次 `replay.bound`、零次模型调用、一次写入和本次订单号。

**从空目录开始时**　使用相同的平台和视觉插件执行以下步骤。

1. 新建录制，选择“原始界面”。执行成功后点击“验证正反例”。正例应通过，故意注入的错单应得到 `FAIL / ASSERT_MISMATCH`。检查两份证据，再点击“批准生效”。
2. 在 v1 上选择严格回放，把测试界面改成“买家控件改名”。旧的 `preview` 失效，回放返回 `REPLAY_STALE`，此时尚未提交订单。
3. 在“买家控件改名”界面新建录制。旧标识未命中，视觉插件给出候选位置。驱动检查按钮语义、状态和画面有效性，读取 Web 元素 ID 或 Android 的 content-desc。查看 `preview → review-v2` 提案并完成相同的验证与审核。
4. 在 v2 上选择“改名后移动”，确认新版按稳定标识回放。到录制版本页面选择历史版本可以回滚。选择“商家控件改名”还可以检查查询按钮 `search → lookupV2` 的变化。商家查询发生在提交后，回放遇到商家控件失效会停止，不会重新下单。

## 运行契约

- `record` 和 `replayRevision` 互斥。未指定时沿用普通执行。只有录制模式使用已批准的匹配定位器并保存新草稿。严格回放只允许当前生效版本。验证工作进程可以对指定草稿执行隔离回放。
- 录制保存经标准化的步骤、依赖、读写类型、目标及计划摘要。每次回放都执行计划，商家和接口按 `submit.orderId` 取新订单，绝不重放旧坐标或旧回执。模型仅参与预览和查询。提交始终使用固定标识。重复或禁用的控件不会触发盲点。
- 工作台录制关闭视觉缓存，以采集新的候选证据。常规视觉执行仍支持 [视觉缓存](LIVE.md)。录制只有在流程通过后才产生草稿。批准只更新录制版本，不覆盖 YAML 或视觉缓存。
- 每次批准和回滚都会核对原始计划、录制绑定、正反例的订单明细、单次写入、操作 ID、严格模式事件及三张结果截图是否存在。测试中的错单只有订单号发生变化。版本按用例、租户和参与端隔离，验证计划摘要和兼容标识。切换版本时通过 SQLite 事务和版本代次防止旧草稿覆盖新版本。
- `recordings.sqlite` 存储版本和操作日志。`<runId>/` 存储计划、事件和截图。`runs.sqlite` 用于运行器去重及续读。校验和用于检测意外更改。这里没有多用户身份、不可篡改审计和敏感截图脱敏。请勿导入不可信的录制目录或使用真实用户数据。

## 两种 SDK 共用录制

在启动本地 Runner 前令 `SPECROAM_REPORTS` 指向与工作台相同的绝对目录。示例使用 Web，保存为 `checkout-web.yaml` 的文件可由 [checkout.yaml](examples/checkout.yaml) 将买家平台改成 `web` 得到。也可以直接使用工作台录制目录中的 `plan.json`。回放需要与录制完全相同的标准化计划和对应的界面布局。

```powershell
$env:SPECROAM_REPORTS = (Resolve-Path reports/studio).Path
$env:SPECROAM_LAYOUT = 'normal'
```

```python
from specroam import Runner

with Runner.local() as runner:
    capture = runner.submit_file("checkout-web.yaml", record=True)
    capture.assert_passed()
    print(capture.run_id)
```

在工作台刷新后，进入录制版本，查看草稿的正反例验证并批准。从版本详情复制版本 ID，设置环境变量 `SPECROAM_REVISION`。另一个客户端可直接回放。

```ts
import { Runner } from '@specroam/sdk';

async function replay() {
  await using runner = await Runner.local();
  const run = await runner.submitFile('checkout-web.yaml', {
    replayRevision: process.env.SPECROAM_REVISION ?? '',
  });
  await run.expectPassed();
}
replay().catch((e) => { console.error(e); process.exitCode = 1; });
```

反方向使用 TypeScript 的 `{record: true}` 和 Python 的 `replay_revision=revision_id`。在服务端与客户端同时支持 `recording-v1` 时可用。[跨语言回放用例](tests/verified_replay.py) 展示了如何读取 TypeScript 已批准的记录并用 Python 回放。

## 验收

| 命令 | 覆盖内容 |
| --- | --- |
| `npm.cmd test` | SDK、编译器、运行器、视觉插件、缓存及录制库 |
| `npm.cmd run test:studio` | Edge 实际操作页面，独立目录，Web Mock 录制、审核、拒绝错误证据、回放、回滚、驳回、搜索和窄屏 |
| `npm.cmd run test:healing` | 本地 Qwen 和 Android 模拟器。两端各 8 次执行，含预期拦截、标识过期、移动回放和回滚 |
| `npm.cmd run test:replay:python` | 复制示例录制库，由 Python 在 Web 和 Android 严格回放已批准的 TypeScript v2 |

`test:healing` 默认创建独立目录。回放前请将 `SPECROAM_STUDIO_DIR` 设为该命令输出的验收目录，再运行 `npm.cmd run test:replay:python`。自动批准仅用于验收脚本创建的测试版本。

验收后可在该目录的 `acceptance.json` 查看两端的录制和最终运行 ID。
