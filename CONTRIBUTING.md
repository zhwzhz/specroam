# Contributing to SpecRoam

欢迎用中文或英文提交问题与改进。Issues and pull requests are welcome in English or Chinese.

## 开发环境

在 Windows 安装 Node.js 24、Microsoft Edge 和 Python 3.11+。建议每个改动使用独立分支。在仓库根目录运行下列命令。

```powershell
npm.cmd ci
python -m pip install --target .local/py -r requirements-dev.txt
npm.cmd run demo:agent
npm.cmd test
```

- 修改工作台时，运行 `npm.cmd run test:studio`。该测试使用本地规则、Mock 和独立的历史目录。
- 修改 SDK 时，运行 `npm.cmd run pack:sdk` 和 `python -X utf8 scripts/check-release.py`。协议变更应同步两端，修改 [协议源文件](contracts/runner.proto) 后执行 `python -X utf8 scripts/python.py scripts/gen-proto.py`。
- 修改探索策略时，覆盖不允许执行的动作、页面变化、终止条件和断言。可运行 `npm.cmd run test:agent` 验证真实模型及模拟器，环境准备见 [安装指南](GUIDE.md)。请串行执行使用同一模拟器的套件。

## 提交改动

1. 描述用户能观察到的问题，并给出最小复现用例。建议优先使用内置页面或合成数据。
2. 添加能检验预期行为的测试。尽量把规则模式和本地模型集成测试分开。
3. 在 PR 中写明运行的命令、平台、结果和未覆盖范围。涉及行为变化时同步更新说明与示例。
4. 用 `git diff --cached --stat` 检查拟提交文件。不要提交密钥、签名文件、模型、真实订单、录制库、测试报告或未经审查的截图。安全问题请遵循 [安全说明](SECURITY.md)。

## Pull requests

Explain the observable change, provide a minimal reproduction and add a regression test. List the commands and environments you exercised and disclose any untested platforms. Use synthetic data, keep secrets and runtime evidence local, and review the [license](LICENSE) before contributing.
