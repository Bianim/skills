<p align="center">
  <img src="./assets/icon.svg" width="96" height="96" alt="Bianim Skills 图标">
</p>

# Bianim Skills

本仓库是 [Bianim 的技能库](https://github.com/Bianim/skills)，包含工程和效率技能。

- [工程技能](./skills/engineering/README.md)
- [效率技能](./skills/productivity/README.md)

## 仅用户可调用

- [generate-quiz](./skills/productivity/generate-quiz/SKILL.md)：把个人记忆材料整理为墨墨记忆卡 GV3 对话制卡（手工复制卡片正文，不走 API）。

## 模型可调用

- [c-code-standards](./skills/engineering/c-code-standards/SKILL.md)：编写或修改 C 代码时检查编码、排版和中文注释规范。
- [study](./skills/productivity/study/SKILL.md)：检索权威来源，回答学习问题、核验知识点并润色笔记。

## 安装

Claude Code：添加本仓库为插件市场，然后安装插件：

```bash
claude plugin marketplace add Bianim/skills
claude plugin install bianim-skills@bianim
```

Codex：添加插件市场并安装插件，按提示审查和信任插件钩子，然后开启新会话：

```bash
codex plugin marketplace add Bianim/skills
codex plugin add bianim-skills@bianim
```

DeepSeek Harness：在侧栏的「插件」中选择「添加插件」，从 npm 安装 `bianim-skills`。首次发布前，可先在项目根目录执行 `npm ci`，再从同一个入口选择该目录安装。启用后开启新会话，在输入框输入 `/` 搜索技能，或直接输入 `/study`、`/c-code-standards`。也可以描述任务让模型选用。涉及 C 代码的任务会自动注入 C 代码规范，无需点名技能；非 C 任务不注入。此插件不运行 Claude Code 或 Codex 的 Python 钩子，改用 DeepSeek Harness 原生的步骤注入。

其他支持 Agent Skills 的平台可使用以下命令安装本仓库的技能：

```bash
npx skills@latest add Bianim/skills
```

通过 `npx skills` 只能安装技能，不能安装插件钩子。插件钩子需要执行环境中的 `python` 命令可用。安装插件和单独安装技能任选其一，避免重复加载。

## 维护与发布

运行 `npm ci`、`npm test` 和 `npm pack --dry-run` 检查插件与打包内容。技能变更使用 `npm run changeset` 记录。

本地临时包（供自己试用，非正式发布）：`npm run pack:local` 会先运行 `npm test`，再把当前工作区按 `package.json` 的 `files` 字段复制到临时目录，把 `package.json` 与 `.codex-plugin/plugin.json` 的版本改成唯一的 `-local.<时间戳>` 版本（如 `0.4.0-local.20261230T173641123`），输出到 `.local-dist/<完整版本号>/`（该目录已在 `.gitignore` 中忽略），其中包含 `bianim-skills-<完整版本号>.tgz`、`codex/` 和 `claude/`。已有版本目录绝不覆盖，每次运行生成新时间戳版本；源码工作区不被修改，临时目录用后删除。

在 DeepSeek Harness 试用本地包：打开侧栏「插件」并选择「添加插件」，填入 `.local-dist/<完整版本号>/bianim-skills-<完整版本号>.tgz` 的绝对路径安装，再点「立即启用」；若已安装同名 `bianim-skills`，先在插件页卸载它，再安装本地包。界面若提示需要重启，先重启 DeepSeek Harness，然后开启新会话验证（在输入框输入 `/` 搜索技能，或直接调用 `/study`）。保留 tgz 文件本身，以便重装或失败恢复；换包时重新运行 `npm run pack:local` 生成新时间戳 tgz，同样先卸载旧包再安装新包。本地包安装没有版本检查和一键更新入口；试用结束切回正式版时，卸载本地包后在「添加插件」中从 npm 重新安装 `bianim-skills`，即可继续通过插件管理器检查 npm 更新。

在 Codex 试用本地包：先用 `codex plugin marketplace add "<codex 目录绝对路径>"` 添加本地市场，再用 `codex plugin add bianim-skills@bianim-local` 安装，然后开启新会话验证（见 [Codex 插件文档](https://developers.openai.com/plugins/build/plugins)）。在 Claude Code 试用本地包：用 `claude --plugin-dir "<claude 目录绝对路径>"` 加载，该方式仅对当次会话生效（见 [Claude Code 插件加载文档](https://code.claude.com/docs/en/plugins/loading.md)）。试用期间保留 `.local-dist/<完整版本号>/` 本地来源目录，不要删除或移动 `codex/` 与 `claude/`，也不要用本地件覆盖正式来源；`codex/` 与 `claude/` 中的 hooks 需要本机 `python` 可用，首次运行时须按提示审查并信任插件 hooks，不信任时不要启用。

1. 在 `develop` 上先提交待发布的变更和 Changeset，保持工作区与暂存区干净。运行 `npm run version`，由脚本更新版本日志、同步三个插件的版本和 npm 锁文件，校验后创建 `VX.Y.Z` 提交和 `vX.Y.Z` 注释标签。没有待发布 Changeset 时不会提交或打标签。
2. 检查本地提交和标签，然后手动推送分支及该标签：`git push origin develop`、`git push origin vX.Y.Z`（替换为实际版本）。Claude Code 和 Codex 从 GitHub 默认分支的插件市场获取新版本。
3. 标签推送触发 GitHub Actions。它校验版本后发布 npm 包，再创建 GitHub Release；普通分支推送不会触发发布。首次发布前，在 GitHub 仓库配置有权发布 `bianim-skills` 的 `NPM_TOKEN`。

对于已经升版但尚未发布的版本，不必再次运行升版。例如首次发布 `0.3.0`，先将发布工作流提交并推送，再在包含该工作流且包版本为 `0.3.0` 的提交上运行 `git tag -a v0.3.0 -m V0.3.0`，最后推送该标签。

DeepSeek Harness 不会把 GitHub 标签当作 npm 更新。npm 发布成功后，从 npm 安装的旧版本可以通过插件管理器检查更新；如果之前是从本地目录安装的，需要改用 npm 安装才能收到 npm 版本更新。
