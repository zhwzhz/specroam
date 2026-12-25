# SpecRoam（漫测）· AI 自主探索测试 Agent

输入一个目标和可验证的结果，Agent 在每一步读取页面，选择下一项动作。任务成功后，运行器会关闭探索会话，重新打开被测页面或应用，按刚才的路径执行一次。只有新会话也通过断言，才导出可编辑的 2.0 YAML。

[工作台预览](docs/images/studio.png) · [免模型示例](examples/agent.offline.yaml) · [Web 任务](examples/agent.web.yaml) · [Android 任务](examples/agent.android.yaml)

## 首次使用

按 [环境说明](GUIDE.md) 配置项目。模型模式使用本机的 Qwen3-VL-2B 和 llama.cpp，首次安装执行 `python -X utf8 scripts/install-vlm.py`。Android 示例还需要 Appium、SDK 和测试模拟器。仅在隔离的测试环境使用。每次成功探索都会再执行一次已选路径，请确保动作可以重复。

运行 `npm.cmd run studio`，打开 [自主探索](http://127.0.0.1:4816/#agent)。选择 Web 的「商品目录」或 Android 的「商品目录 · 含提示页」，保留 Qwen 和 8 次决策上限，输入以下目标，点击「开始探索」。

> 查找“蓝牙耳机”，打开商品详情，验证价格等于“299.00”

另一种目标是「查找“机械键盘”，打开商品详情，验证价格等于“459.00”」。可以查看逐步截图、候选动作、已选控件和断言，运行中可以停止。通过后可下载 `regression.yaml` 或送到「用例编排」继续编辑。失败时可下载诊断，查看实际值和最后一步。

### 命令行

在项目根目录的 PowerShell 中按需执行。两条 Android 命令分别运行一个示例和整套验收，请勿并发占用同一个模拟器。

```powershell
npm.cmd run build
npm.cmd run specroam -- validate examples/agent.web.yaml
npm.cmd run specroam -- run examples/agent.web.yaml
powershell.exe -NoProfile -File scripts/accept.ps1 -Suite custom -Plan examples/agent.android.yaml
npm.cmd run test:agent
```

`test:agent` 会创建独立的 `reports/agent-suite-*/` 目录。查看最后输出的 `acceptance.html`，其中包含运行器原始判定和所有证据。验收快照仅保存在本地。普通 CLI 任务的默认结果位于 `reports/<runId>/`。

## 目标和判断条件

```yaml
version: explore/1
caseId: inspect_stock
platform: web
profile: demo-catalog
planner: qwen
goal: 查找“蓝牙耳机”，打开商品详情，检查库存
input: 蓝牙耳机
expect:
  target: id:stock
  match: equals
  value: "有货"
maxSteps: 8
```

- 每个任务只操作一个平台。内置 `demo-catalog`、`demo-catalog-notice` 和原有的 `demo` 搜索页可用于两个平台。`maxSteps` 为 1 到 24，任务文件默认 10，示例使用 8。复查时页面变化而丢弃的决策也计入预算。
- `input` 是可填入的唯一文本。省略时尝试从“查找”“搜索”“查询”或 `find`、`search for` 等短语提取。建议给关键词加引号。自定义任务建议显式填写输入和断言。
- `expect` 是独立判定条件，支持 `equals`、`contains` 和 `visible`。前两者要求字符串 `value`，数字请加引号。`visible` 只检查可见性，省略 `value`。省略整个 `expect` 时，编译器从句末的“验证价格等于…”“检查库存包含…”或 `verify price equals ...` 等受支持表达式中提取。无法确定预期时返回 `ORACLE_REQUIRED`。
- 页面上的第一个符合条件的只读目标用于判定。指定输入后至少需要一次填入操作。断言只证明该控件满足条件，无法证明自然语言中的每个隐含步骤。请选只在最终页面出现的目标，避免把常驻标题或默认值当成完成条件。
- `qwen` 调用真实本地模型。模型读取 DOM 或 Android 无障碍控件树提取的可见文本、候选和近期操作，返回候选编号。截图用于证据，当前探索决策没有用像素坐标定位。`heuristic` 是供快速调试使用的本地规则策略。选择 Qwen 后，模型异常会报告错误，不会静默换成规则策略。

## Python 和 TypeScript

安装 SDK 后，`Runner.local()` 自动启动包内运行器。示例使用默认规则策略。切换到 `qwen` 前，请按[本地模型指南](LIVE.md)配置源码目录，用 `SPECROAM_ROOT` 指向该目录并显式指定策略。SDK 直接运行 Android 时，调用方需要提供已启动的测试模拟器、Appium 和对应环境变量，或使用上方自动准备环境的命令行入口。

```python
from specroam import Runner

with Runner.local() as client:
    handle = client.explore('查找“蓝牙耳机”，验证价格等于“299.00”',
                            platform="web", profile="demo-catalog", planner="heuristic")
    run, report, yaml = handle.exploration()
    print(run.verdict, run.code, (report or {}).get("actual"))
    if yaml:
        print(yaml)
```

```ts
import { Runner } from '@specroam/sdk';

async function testPrice() {
  await using client = await Runner.local();
  const handle = await client.explore('查找“蓝牙耳机”，验证价格等于“299.00”', {
    platform: 'web', profile: 'demo-catalog', planner: 'heuristic', maxSteps: 8
  });
  const { run, report, regressionYaml } = await handle.exploration();
  console.log(run.verdict, run.code, report?.actual);
  if (regressionYaml) console.log(regressionYaml);
}
testPrice().catch(console.error);
```

`handle.watch()` 可订阅 `agent.observed`、`agent.decision`、`agent.replan`、`agent.assertion`、`agent.verified`、`agent.report` 和 `agent.export`，`handle.cancel()` 可请求终止。`exploration()` 等待最终结果，Python 的第三个返回值和 TypeScript 的 `regressionYaml` 只在通过时有内容。

## 接入自己的测试应用

按 [目标配置指南](FLOW.md) 在 `.local/targets.json` 配置测试站点或 APK，添加 `exploration`。默认不允许探索自定义目标。以下是需要按测试站点实际标识修改的 Web 示例。

```json
{
  "shopTest": {
    "platform": "web",
    "url": "http://127.0.0.1:3000/search",
    "exploration": {
      "click": ["id:find", "id:details"],
      "fill": ["id:keyword"],
      "read": ["id:heading", "id:price", "id:stock"]
    }
  }
}
```

在工作台选择「自定义测试目标」，输入 `shopTest`。Android 在含 `apk`、`package` 和 `activity` 的目标下添加同一结构。Web 优先采用 `id:`，其次为 `testid:`。Android 优先采用可用的 `content-desc` 对应的 `id:`，其次为 `res:包名:id/资源名`。只读断言目标不可同时授权点击或填写。不要授权支付、删除、登录或其他有副作用的控件。权限列表和关键词拦截无法判断业务副作用，须在测试数据和隔离环境中运行。输入、页面文本、截图和报告未做全面脱敏。

## 运行机制和证据

1. [任务编译](packages/agent/mission.ts) 固定平台、输入、决策预算和断言。[权限策略](packages/agent/policy.ts) 根据当下控件剔除重复、禁用、敏感、危险或未授权操作。
2. [决策器](packages/agent/planner.ts) 只能选择一个现有候选。运行器在派发前重新观察界面，状态变化时放弃旧选择。已尝试的状态与目标组合不会无限重复。当前自主动作限点击、填写和读取断言，不执行模型生成的脚本。
3. [执行器](packages/agent/engine.ts) 直接读取控件值并判定。通过后关闭原会话，在新会话复查权限、标识和操作标签，按普通 2.0 流程重新执行。新会话不会重置外部服务端的业务数据。单独运行导出的普通 YAML 时不再调用探索模型，也不附带探索权限过滤，执行前请审核。
4. 查看 `agent.json`、`result.json`、`agent-*.png` 和 `replay/`。不通过的任务提供 `issue.md`。报告中的独立状态数按已授权操作与可读内容的摘要统计，不代表应用整体覆盖率。

| 结果 | 含义 |
| --- | --- |
| `PASS / OK` | 目标断言和独立回放均通过，可导出 |
| `FAIL / ASSERT_MISMATCH` | 已读到目标，实际文本不符合预期 |
| `INCONCLUSIVE / AGENT_BUDGET` | 决策预算耗尽 |
| `INCONCLUSIVE / AGENT_LOOP` | 当前状态的候选已尝试完毕 |
| `INCONCLUSIVE / NO_SAFE_ACTION` | 没有可用的安全动作 |
| `ERROR / REPLAY_FAILED` | 新会话未复现成功路径，查看回放证据 |
| `CANCELLED` | 收到停止请求，未导出用例 |

本版验收在本地示例应用完成。真实模型分别探索 Web 和 Android，Android 多出一页继续提示。两端都验证了价格、拦截购买按钮，并把导出文件再次独立提交。另有 5 个规则策略场景覆盖双端错误价格、双端决策上限和 Web 搜索循环。详见 [验收脚本](tests/agent_accept.py) 和 [工作台交互测试](tests/agent-ui.cjs)。
