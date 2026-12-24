# 通用测试编排与自然语言生成

## 五分钟试用

在已配置的 Windows 项目目录运行 `npm.cmd run studio` 并打开 http://127.0.0.1:4816/#flow 。新机器的依赖安装见 [安装指南](GUIDE.md)。Web 规则模式仅需 Node 24、npm 依赖和 Edge。本地 Qwen 依赖 [模型安装说明](LIVE.md) 中的权重和 llama-server。Android 任务使用专用 SpecRoam28 模拟器。

1. 选 Web，使用本地规则或 Qwen。输入“在搜索框输入「蓝牙耳机」，点击搜索，检查结果包含「耳机」，最后截图”。点击生成草稿，检查目标和断言。
2. 拖动卡片或点上下箭头排序。可编辑动作、超时、值和依赖，或直接在 YAML 页签编辑并校验。修改卡片会重新序列化 YAML，原有注释和格式可能改变。保存用例会在本地用例库新建副本。切换用例或重新生成前请先保存。
3. 点击运行用例，在运行记录中查看分步事件、断言截图和失败位置。把期望改成“键盘”重新运行，结果应为 `FAIL / ASSERT_MISMATCH`，后续截图动作会被跳过，失败步骤会单独尝试截图。
4. 打开“跨端搜索与传值”示例，运行 [10 步跨端计划](examples/flow.cross.yaml)。其中 `phone` 在 Android 上输入和查询，`web` 并行等待查询框。手机读取的文本经 `${capture.text}` 传给 Web，最终与 `${inputs.keyword}` 独立比对。
5. 切换到手动录制，选择 Web 或 Android，使用默认目标 `demo`。在实时预览里点击控件，选择点击、输入、等待、读取或断言。结束录制后得到可编辑的 2.0 草稿。录制会立即执行动作，空闲 180 秒自动结束。仅记录工作台预览中发出的控件操作，无法捕获设备外部点击或任意坐标。

[编排验收脚本](tests/flow_accept.py) · [编辑器交互测试](tests/editor-ui.cjs)

## 生成模式

| 模式 | 范围 | 示例 |
| --- | --- | --- |
| rules | 本地中英文分句、控件别名、显式定位、端切换 | `Android 搜索“A7”，验证结果等于“A7”，Web 点击重置，断言状态为“Idle”` |
| rules | 自定义控件 | `fill #q with "001", click #go, assert #answer equals "001", screenshot` |
| qwen | 本地 Qwen3-VL 2B。单端、搜索示例的控件词表，最多 16 步 | `帮我在搜索框输入“蓝牙耳机”，点一下搜索按钮，检查搜索结果包含“耳机”，最后截个图。` |

规则模式按逗号、分号、中文句号和换行分句，支持部分连词。带标点的值放在引号内。未知动作会报告分句位置，不会静默跳过。Qwen 返回受约束的动作集合，编译器再检查草稿和变量关系。模型省略、误解或添加动作仍有可能，务必检查草稿。模型失败会返回错误，生成请求不会自动改走规则。当前生成默认使用 `demo`，对自定义应用请在 YAML 中指定受信任的目标配置名。

```powershell
npm.cmd run build
node dist/packages/cli/index.js generate '搜索“耳机”并验证结果包含“耳机”' --out search.yaml
node dist/packages/cli/index.js validate search.yaml
node dist/packages/cli/index.js run search.yaml
node dist/packages/cli/index.js generate '在搜索框输入“A7”，点击搜索，验证结果为“A7”' --qwen --android --out mobile.yaml
powershell.exe -NoProfile -File scripts/accept.ps1 -Suite custom -Plan mobile.yaml
```

`--out` 使用新文件名，已有文件不会被覆盖。单次模型推理会启动和关闭本机模型服务。

## 两种 SDK

生成和运行是两个独立调用。生成结果包含 YAML、生成方式和标准化计划摘要。直接使用以下片段需要按照 README 安装 SDK 并构建运行器。

```python
from specroam import Plan, Runner

with Runner.local() as runner:
    draft = runner.generate('在搜索框输入“耳机”，点击搜索，验证结果为“耳机”',
                            platform="web", provider="rules")
    print(draft.yaml_utf8)
    plan = Plan(yaml_utf8=draft.yaml_utf8)
    assert runner.validate(plan).plan_digest == draft.plan_digest
    runner.submit(plan).assert_passed()
```

```ts
import { Runner } from '@specroam/sdk';

async function main() {
  await using runner = await Runner.local();
  const draft = await runner.generate('搜索“A7”并验证结果包含“A7”', {
    platform: 'web', provider: 'rules'
  });
  console.log(draft.yamlUtf8);
  const run = await runner.submit({yamlUtf8: draft.yamlUtf8});
  await run.expectPassed();
}
main().catch(e => { console.error(e); process.exitCode = 1; });
```

## 用例契约

参见 [JSON Schema](contracts/flow.schema.json)、[Web 示例](examples/flow.web.yaml)、[跨端示例](examples/flow.cross.yaml)。一条计划最多 80 步、6 个参与端，可同时使用多个隔离浏览器实例和一个 Android 模拟器。每个参与端声明 `platform` 和 `profile`。

| 动作 | 参数和语义 |
| --- | --- |
| `fill` | `target` 和字符串 `value`。替换输入框原值 |
| `click` | 点击唯一的可见控件。重复匹配会失败 |
| `wait` | 等待控件可见，默认 10 秒。单步 `timeoutMs` 范围为 200 至 60000 |
| `read` | 读取可见文本，后续使用 `${步骤ID.text}` 引用 |
| `assert` | `match` 取 `equals`、`contains` 或 `visible`，默认完全匹配。可见断言无需 `value` |
| `swipe` | `value` 为 up、down、left 或 right。Web 使用滚轮，Android 使用手势 |
| `screenshot` | 当前端截图，无需目标 |

省略 `after` 时接续前一步。`after: []` 声明独立起点。显式依赖优先于卡片显示顺序，同一层的不同参与端同时执行，全部完成才进入下一层。失败时同层已启动的动作可能完成。编译器会拒绝循环、同端并发、越过依赖引用变量和不支持的动作。字符串仅做一轮变量插值，不执行脚本。所有用例都会校验结构，但仅包含操作的用例通过不代表业务断言通过。

Web 支持 `id:query`、`testid:search-box`、`text:Search`。Android 的 `id:query` 指 accessibility id，还可使用 `res:com.example.shop:id/query` 和 `text:Search`。搜索示例提供 query、search、result、status、reset、title、footer。

## 自定义测试目标

本机配置文件为 `.local/targets.json`，也可用 `SPECROAM_TARGETS` 指向另一个 JSON 文件。以下名称和地址仅为示例，替换为获准操作的测试环境后再使用。在 YAML 的 `actors` 中将 `profile: demo` 改成对应配置名，定位器也要与页面或 APK 对应。

```json
{
  "catalog": { "platform": "web", "url": "http://127.0.0.1:3000/search" },
  "mobileQA": {
    "platform": "android",
    "apk": ".local/apps/catalog-debug.apk",
    "package": "com.example.shop",
    "activity": ".MainActivity"
  }
}
```

Web 允许配置 HTTPS 或回环 HTTP，浏览器默认拦截不同源的网络请求。需要跨域 API、第三方资源或登录跳转的站点可能无法正常工作。APK 安装使用专用模拟器，需提供可直接启动的 Activity。配置文件属于本机受信任输入，禁止导入未知应用和真实用户数据。工作台、事件、截图、计划、手动录制和草稿可能保存原始输入，请使用隔离测试环境。不要把本地服务暴露到公网。

2.0 按指定控件严格执行。1.0 订单流程的 AI 视觉回退、定位自愈、正反例审批和版本回滚逻辑单独保留，见 [订单工作台](STUDIO.md)。两种格式使用相同的运行器、事件流、取消和去重机制。

## 验证命令

- `npm.cmd test` 覆盖编译、SDK、Web 自定义测试站点、反例、超时和原有测试。
- `npm.cmd run test:studio` 使用 Edge 实际操作编排、录制和订单审核页面。
- `npm.cmd run test:flow:android` 通过 Python 调用真实 Qwen，验证中文输入、断言反例和跨端传值。
- `npm.cmd run test:manual` 验证 Web 和 Android 预览控件发现、录制、保存、重新启动和回放。请串行执行使用模拟器的脚本。

验收测试使用专用 Android 示例 APK、Edge 和独立回环测试站点，未连接生产服务或客户 APK。源码仓库不含本机依赖、模型权重和 Android SDK。
