# CutFlow 客户端分支规范

- 本仓库和自有远端 origin 默认只保留 main 和 codex/develop 两条分支。main 用于集成稳定版本，日常开发使用 codex/develop。
- 开发前检查工作区、远端和分支状态，保留已有修改，先将 main 的最新变更同步到 codex/develop。
- 合并前检查差异，运行与改动相关的测试。通过后合并到 main，再同步两个分支，避免强制推送。
- upstream 指向原作者仓库。仅在明确要求同步上游时引入其变更。
