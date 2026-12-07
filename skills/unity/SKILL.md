---
name: unity
description: "按 Unity Editor 精确版本定位工具链，校验和安装 com.unity.pipeline，并执行工程命令。"
---
<!-- Copyright © 2026 Vant <sl_kevln@163.com> -->

# Vant · Unity CLI

在指定 Unity 工程运行编译、测试或 Pipeline 命令时，把工程路径定到本次工区。已有可用实例直接执行；需要准备环境时用 `routes` 查看支持版本、`doctor <工程>` 核对安装、`setup <工程>` 配置适配器。全量测试用 `run_tests --async_tests`，保存原 `RunId` 并查询同一次运行的最终 Summary；编译结果按原 `runId` 查询。

在 Vant 会话的 shell 中，示例里的 `v-cli` 代表插件入口：PowerShell 写作 `node "$env:DSH_VANT_CLI"`，sh 写作 `node "$DSH_VANT_CLI"`。后接 `unity` 和对应参数。宿主绑定了本次任务的 Unity 工区时，exec 会核对传入目录、路由回显及编辑器自报的目录。收到 `unity-target-selection-required` 时先查 `vant_runtime` 的 `skillWorkspaces`，再用 `vant_runtime({repositoryId})` 选择其中的 Unity 仓库。Worker 可将 `repositoryId` 交给 `vant_worker_unity`。出现 `unity-target-mismatch` 时，重查当前任务选中的仓库和工区。完整参数与交付条件见[操作与边界](references/project.md)。

macOS 使用与工程版本、revision 和本机架构匹配的官方 CLI，缓存位于 `~/Library/Caches/editor-pipeline-cli`。用 `doctor` 检查工具和 Pipeline。进程检查需要 Python 3，可使用 DSH 或 Homebrew 的解释器。自定义 Hub 安装根目录用 `UNITY_EDITORS_ROOT` 指定。工具在 Windows 校验 Authenticode，在 macOS 校验官方 SHA-256 和代码签名。

## 启动 Unity 编辑器

运行 `v-cli unity editor open "<Unity 工程路径>" --mode automated`。模式可选 interactive（人工桌面）、automated（自动化桌面）或 batch（后台）。工具按工程精确版本查找 Editor，核验 Pipeline 返回的工程、PID、版本和实际模式后返回 ready。相同实例会复用，模式冲突时返回占用实例。installation.source 和 installation.elapsedMs 给出查找来源和耗时。--editor 可指定安装位置，--wait-seconds 可调整握手等待时间。
