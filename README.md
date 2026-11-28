# 知屿 · Zhiyu

独立的 Windows 桌面研究工作台。当前版本 0.9.17。论文阅读器的「更多 → 翻译设置」支持 Codex、DeepSeek Harness、腾讯 Buddy（官方独立 CodeBuddy CLI，同账号积分）与 OpenAI 兼容的自定义 API。

品牌与素材说明见 [知屿与阿知](./BRANDING-0.8.2.md)。显示名称更新，原资料目录、安装身份和业务功能保持兼容；无需重新导入已有新版资料。

## 使用

Windows x64 用户下载后可直接双击 `知屿 0.9.17.exe`。[GitHub 发布页](https://github.com/Zzkai666/zhiyu/releases/tag/v0.9.17)

在「设置 → 常规 → 工作台主题」中可切换暖砂、浅纸和淡紫。英语学习支持六级高频词与短语、每日新背和复习清单、专项练习、学习记录及 AI 短文测验。

启动前正常退出当前版本。0.9.15 至 0.9.17 使用相同的 schema 18，可以在同一工作区切换。首次打开 schema 18 以前的资料库会先在资料目录生成 `pre-schema18-*.sqlite`，再升级。包含逐项校订状态的 JSON 词库请使用 0.9.15 或更新版本导入。可用 `--workspace=<绝对路径>` 指定独立验收目录。开发模式可在本目录执行 `npm start`。

原生 Daozai 小岛保留原有主题、材质、动效与停靠方式，首次集成配置默认毛玻璃·浅。悬停展开可继续阅读、查看任务、围绕任务专注；私人待办仍保留。小岛默认在全屏应用中隐藏，沿用原组件设置。展开时两侧提供可整条点击的切换区，箭头居中，随面板高度适配，详见 [切换改进](./ISLAND-NAVIGATION-0.7.2.md)。

在 PDF 标注或选区工具条上，可以创建带原文出处的研究任务。工作台和小岛共用同一份任务记录。专注结束后可确认完成或稍后继续，首页可记录成果。关闭工作台窗口时可保留小岛，系统托盘中的「退出知屿」可完整退出。小岛的启停、外观、通知及账号连接均可在工作台设置。详见 [小岛设置实现](./REACT-SETTINGS-FIX-0.7.1.md)。

处理步骤见 [论文处理与 Codex](./PAPER-PIPELINE-0.8.3.md)：导入自动解析，条目内仅显示当前解析或翻译的单条进度，待核对时显示文字和入口，译完后收起处理状态；核对后一次点击后台全文翻译，完整退出后保留批次并由用户继续。

文献库支持本地 PDF、多选与拖放、arXiv、DOI、公开链接和标题查找。阅读器支持连续原页、高分辨率缩放、解析核对、跨段连接、Codex 批量翻译、连续双语、双向定位、引用跳转与返回、页面标注和就近评论。工具栏“导出”支持整篇译文 PDF、可编辑 Word、Markdown 与带标准批注的原文 PDF，见 [论文导出](./EXPORT-0.5.0.md)。

早期移植范围见 [移植记录](./MIGRATION.md)，文献库实现见 [文献库工作流](./LIBRARY-WORKFLOW-0.8.1.md)。历次发布说明、阅读器改动和早期验收记录可在 [v0.9.12 的 Git 快照](https://github.com/Zzkai666/zhiyu/tree/v0.9.12) 查阅。

## 英语学习开发文档

英语学习升级的产品范围、数据保护与验收标准见[需求文档](./ENGLISH-LEARNING-REQUIREMENTS.md)。实施顺序、复习规则与进度见[开发计划](./ENGLISH-LEARNING-PLAN.md)。

## 运行结构

- Electron 负责沙箱渲染器、窄 preload、私有协议、系统文件对话框、托盘和组件生命周期。
- React、TypeScript、CSS、Radix Dialog 和 Lucide 构成工作台与阅读器。工作台支持主题切换，桌面小岛沿用上游主题。
- Go 负责文献、阅读位置、标注、解析、译文、研究来源、专注、任务、项目、课程、生词、实验与生活记录。SQLite 位于用户数据目录的 library。可用 --workspace=<绝对路径> 指定隔离验收库。
- Rust + egui 小岛由主程序启动，通过继承管道获取最小摘要和受限命令；无额外监听端口、不传 Go 令牌、不自动发现 AI 客户端账号、不修改独立 Daozai 的资料与快捷方式。
- PDF.js 提取内嵌文字和字形，ONNX Runtime 独立线程运行 PP-DocLayoutV2；图、表、长公式按区域裁图。无 OCR、表格结构还原、整套 MinerU 或 Python 业务服务。

## 构建与验收

Windows x64。主程序需要 Node.js 24、npm 和 Go 1.26.5 或以上。Go 脚本优先使用 .toolchain/go。

本机小岛工具链为 Rust 1.100.0 stable-x86_64-pc-windows-gnu、WinLibs GCC16.2.0 / MinGW-w64 14.0.0，独立保存在 .toolchain，不改系统 PATH。scripts/island-build.mjs 使用 ASCII 临时构建缓存避开 GNU 中文路径兼容问题；普通界面构建可复用已生成的 dist/bin/researchdesk-island.exe。小岛源码位于 components/daozai，基础版本固定为上游 6eb33732f9b2150e02eef1b1f824b0c087a2c5f2。

```powershell
$env:ONNXRUNTIME_NODE_INSTALL_CUDA = 'skip'
npm ci
npm run build:island
npm test
npm run build
node scripts/check-product.mjs
npm start
```

`npm run package:portable` 生成单文件免安装版，`npm run package:win` 构建支持按需安装桌面小岛的 NSIS 安装包。两条入口均先构建两个组件并核对分发许可。

版面模型 models/pp-doclayoutv2.onnx 的来源与校验见 [模型说明](./models/README.md)。缺少模型仍能阅读和提取内嵌文字。

scripts/island-smoke.mjs 验证实际 Electron 联动、来源、专注和生命周期；设置 RDNEXT_EXE 可验收打包后的内部 EXE。scripts/portable-launch-smoke.mjs 验证最终单文件启动、设置保存、重复启动及退出清理；scripts/react-settings-smoke.mjs 验证实际设置表单、日期卡片编辑和取消退出，scripts/optional-installer-smoke.mjs 验证最终可选组件安装包。原生页面的软件渲染与模拟鼠标命中使用 --preview 构建与 scripts/island-native-harness.mjs；该验收不操作用户桌面。所有业务验收使用隔离库和公开/合成数据，不调用真实模型。

阅读器回归样本 `tests/fixtures/vla-legacy-regions.json` 的文本取自 Kento Kawaharazuka、Jihoon Oh、Jun Yamada、Ingmar Posner 与 Yuke Zhu 的论文，已提取为带页码和坐标的 JSON 区块。正式出版版采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。[论文出版页](https://doi.org/10.1109/ACCESS.2025.3609980)
