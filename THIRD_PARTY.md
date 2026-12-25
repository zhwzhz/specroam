# Third-party components

SpecRoam 的 [Apache-2.0 许可证](LICENSE) 适用于本项目代码。依赖和可选下载由各自的上游项目提供。源码包不包含 node_modules、模型权重、浏览器、Android SDK、JDK、APK、签名文件或本地模型运行时。

## 运行与构建依赖

从 0.7.0 开始，两个 SDK 附带从本仓库源码编译的示例 APK，不包含签名私钥。Python wheel 在 `specroam/_runner/node_modules` 中附带运行器的 JavaScript 依赖及上游许可证和声明，pip 另行安装 [nodejs-wheel-binaries](https://pypi.org/project/nodejs-wheel-binaries/) 提供的 Node.js 24。npm 通过包管理器安装依赖。浏览器、模拟器、Appium 和模型均需另行准备。

| 组件 | 用途 | 上游许可信息 |
| --- | --- | --- |
| @grpc/grpc-js、@grpc/proto-loader、grpcio | SDK 与本地运行器通信 | Apache-2.0 |
| protobuf | Python 消息类型 | BSD-3-Clause |
| Playwright | Web 浏览器控制 | Apache-2.0 |
| Ajv、pngjs | 计划校验、截图处理 | MIT |
| yaml | 用例解析 | ISC |
| lucide-static | Studio 图标 | [Lucide 与 Feather 声明](docs/images/LUCIDE-LICENSE) |
| Appium、UiAutomator2 驱动 | Android 模拟器控制 | Apache-2.0 |

依赖版本、完整的 npm 依赖树与安装来源见 [Node 锁文件](package-lock.json)、[Android 锁文件](scripts/android/package-lock.json)、[Python 开发环境](requirements-dev.txt) 和 [Python SDK 配置](sdks/python/pyproject.toml)。上表列出主要组件，具体许可请以所安装版本的声明为准。

## 可选模型

[安装脚本](scripts/install-vlm.py) 按需下载 [Qwen3-VL-2B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF) 与 [llama.cpp Windows CPU 运行时](https://github.com/ggml-org/llama.cpp/releases/tag/b13665)，并校验文件摘要。模型及投影文件可能来自 ModelScope 或 Hugging Face。下载和再分发前请核对这些项目各自的使用条件。
