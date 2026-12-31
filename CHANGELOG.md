# bianim-skills

## 0.4.1

### Patch Changes

- 3ec1126: 修订 generate-quiz 的根目录与分类索引一句话说明及读者文档：将定位明确为墨墨记忆卡 GV3 对话制卡，说明输出供手工复制、每块内部正文即一张卡片、围栏标题与润色稿不属于正文且不承诺客户端显隐；将回填明确为知识点原文依据标注而非解析；保留默认题量与临时调整；说明可按需查墨墨官方公开指南核对生僻语法，但不联网扩充考点、不传输用户材料、不使用发布接口；精确语法仍以技能内格式规范为准，读者文档不复述语法手册。
- 2b37030: 自动为 C 任务和子代理加载 c-code-standards

## 0.4.0

### Minor Changes

- 80718fa: 新增 generate-quiz 技能：根据个人记忆理解练习材料，拆分润色后逐要点按固定配比生成带标记的练习题；只能由用户显式调用，不检索外部来源。

## 0.3.2

### Patch Changes

- 2ca8e83: 依据 Matt 的 research 技能优化 study 并精简 study

## 0.3.1

### Patch Changes

- 3fd06c4: 自动生成版本提交并按标签发布

## 0.3.0

### Minor Changes

- a85d82e: 将 `study` 纳入效率技能分类，新增 DeepSeek Harness 技能插件，并通过 Changesets 发布 npm 包。

## 0.2.3

### Patch Changes

- 4d3f247: c-code-standards 原地合并注释以避免重复

## 0.2.2

### Patch Changes

- 精简 c-code-standards 规范并明确函数体注释写法

## 0.2.1

### Patch Changes

- 2df5e37: 局部修改的注释范围与改动及已知上下文相符，不将小功能写成整个文件或函数的用途

## 0.2.0

### Minor Changes

- ada014a: 添加插件图标、显示名称与 Codex 插件清单，在 Claude Code 和 Codex 的插件列表中展示统一的品牌信息。

### Patch Changes

- e4c58aa: 统一 `c-code-standards` 中多行 Doxygen 注释的版式：`/**` 单独占首行，中间各行以 `*` 开头，末行 ` */` 单独成行，适用于文件头与函数头。

## 0.1.0

### Minor Changes

- 首次发布，提供 c-code-standards 技能及兼容插件宿主的生命周期钩子。
