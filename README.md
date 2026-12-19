# Planknot

**把任务、资料和进展，系在同一块看板上。**

Planknot 是一款本地优先的 macOS 待办与项目看板应用，适合日常任务、课程作业、实习 / PhD 申请和研究项目。
名字来自 **Plan + Knot**：把计划与相关信息系在一起。

![Planknot 演示](docs/screenshots/demo.gif)

> 早期源码版本，欢迎试用和反馈。仓库暂未提供签名安装包，从源码运行需要 Xcode 与 XcodeGen。

## 功能特性

- **任务看板**：按「临近 / 进行中 / 等待外部 / 待核实 / 已完成」分栏；分类可自行增删，截止时间支持时区，支持完成与自动归档。
- **专项板块**：把大事项拆成子任务。申请类板块支持申请阶段、回复状态、联系人和多轮面试（时间 / 时区 / 会议链接）；订阅类板块支持按月展示账号订阅时间轴、多币种费用汇总或外链在线账单入口。
- **AI 会话面板**：聚合本机 **Codex** 与 **Antigravity** 会话，支持收件箱 / 项目分组视图、搜索筛选、别名标注、最新回复预览、画中画浮窗提醒，并可将任意会话一键关联到任务或直接转为新任务；支持一键切回对应应用（Antigravity 配合辅助功能权限可自动定位对话）。
- **零 Token 门控自动对账**：先在本地确定性检测任务主记录与 AI 会话变动（无变动不消耗任何 Token），有变动时再调用本机只读沙箱 `codex exec` 同步已有任务进展；新事项只写入建议列表供确认，不静默新增。
- **模板与 AI 定制**：预置申请追踪、旅行行程和通用项目。描述你的需求，让本机 Codex 生成字段、分组和视图；已生成的模板可以复用。
- **关联信息**：每个任务可按需添加面试、文档、网站、聊天等链接，资料不再散落各处。
- **日历**：月 / 周 / 日三种视图，DDL、关键节点和面试自动排入日历，并按所选时区换算。
- **专注计时**：把专注关联到具体任务，支持暂停 / 恢复与完成轮次记录。
- **桌面小组件与提醒**：DDL 默认提前 1 天 + 1 小时提醒，面试默认提前 3 天 + 30 分钟；小组件展示优先关注与未读进展。
- **中英双语**：界面一键切换。
- **本地优先**：所有数据保存在本机，无账号、无云同步。

## 截图

| 任务看板 | 申请板块 | AI 会话 |
| --- | --- | --- |
| ![任务看板](docs/screenshots/board.png) | ![申请板块](docs/screenshots/intern.png) | ![AI 会话](docs/screenshots/ai.png) |

| 日历 | 任务详情 | 专注 |
| --- | --- | --- |
| ![日历](docs/screenshots/calendar.png) | ![任务详情](docs/screenshots/detail.png) | ![专注](docs/screenshots/focus.png) |

<details>
<summary>查看设置页截图</summary>

![设置](docs/screenshots/settings.png)

</details>

## 快速开始

### 从源码运行

准备：macOS 14 或以上、完整的 Xcode（安装后打开一次并完成初始化）、Python 3，以及 [XcodeGen](https://github.com/yonaskolb/XcodeGen)。用 Homebrew 安装 XcodeGen：

```bash
brew install xcodegen
```

下载并运行：

```bash
git clone https://github.com/wwx777/Planknot.git
cd Planknot
./develop.command
```

脚本会构建 App、准备本地资源并直接覆盖安装到 `~/Library/Application Support/Planknot/desktop-radar/native/Planknot.app`（不会在本地堆积旧版 `.backup` 副本），然后打开 Planknot。首次使用会创建空任务库，后续运行保留已有任务和设置。
构建失败时，请保留终端里的错误信息，方便反馈。

### 已拿到测试 App

如果维护者单独提供了 `Planknot.app`，还需要同版本源码文件夹：

1. 在源码文件夹中双击 `setup.command`，准备界面资源与任务库。
2. 打开 `Planknot.app`。
3. 在应用设置中开启需要的提醒，并允许 macOS 通知。

`setup.command` 只准备资源，不构建或下载 App。当前构建未配置 Developer ID 签名与公证，系统可能阻止首次打开；
确认来源后，可在「系统设置 → 隐私与安全性」中允许打开。

## 定制自己的板块

在左侧「专项板块」点击 **＋ 模板 / AI 定制**：可以直接使用预置模板，也可以填写需求后点击「发送给 Codex，生成板块」。例如：

> 做一个 5 天的旅行行程，按天分组，每项有时间、地点、交通和预算。日期还没定，先留空。

AI 生成需要先安装 [Codex CLI](https://developers.openai.com/codex/cli/) 并运行 `codex login`，使用你自己的模型连接与额度。普通模板不需要 AI。App 把本次需求与模板规范交给已配置的 Codex，不附带任务库或邮箱内容。AI 建议条目会标为待确认。

模板支持自定义文本、数字、日期、时间、选项、勾选和链接字段，以及分组、排序、卡片、表格、按天行程视图。生成后可以手动编辑子项，也可将维护指令交给 Agent。自定义日期字段不会自动变成截止提醒。

Agent 开发入口：[模板 skill](desktop-radar/skills/planknot-templates/SKILL.md)。模板采用版本化 JSON，CLI 校验并原子写入；需要新的交互或外部服务时，可按 skill 中的扩展点开发。

## 桌面小组件与提醒

- 桌面右键 →「编辑小组件」→ 搜索 **Planknot** → 添加。
- 从旧版 To Do List 迁移时，先移除旧小组件，再添加 Planknot。
- 小组件刷新由 macOS 调度，任务变化不保证立即显示。
- 普通 DDL 默认提前 **1 天和 1 小时**提醒；面试默认提前 **3 天和 30 分钟**提醒。
- 提醒需要明确的时间、时区及系统通知授权；勿扰模式可能影响弹窗展示。

## 数据与隐私

任务文件默认保存在：

```text
~/Library/Application Support/Planknot/desktop-radar/store/
```

界面偏好和专注记录另存于 App 的本地 WebKit 存储。AI 会话面板仅在本地读取 Codex 与 Antigravity 的会话索引与日志，不向第三方上传。源码公开不会公开使用者的本机任务：
任务库（`store/`）、对账缓存（`reconcile/`）、个人配置、本地导出脚本与凭据均被 Git 忽略，不会随源码提交上传。

**目前没有跨设备同步。** 迁移或备份时需同时考虑任务目录和 App 的本地偏好。

## 当前限制

- 仅支持 macOS；尚未提供正式安装包、Developer ID 签名和公证。
- 由于源码构建默认采用 ad-hoc 签名，若使用 AI 会话的 Antigravity 对话直达跳转，需在「系统设置 → 隐私与安全性 → 辅助功能」中授权 `Planknot.app`；每次重新编译后需在辅助功能列表中先移除旧条目再重新添加。
- 申请邮件后台监听已移除，不再内置邮件推送或自动监听服务。
- AI 模板生成与自动对账通过本机 Codex CLI 执行，需要可用的登录与模型连接；App 不提供内置模型额度。模板生成超过 4 分钟会停止并允许重试。

## 参与开发

源码修改后重新运行 `./develop.command`，即可构建并更新本机运行资源。
配置、目录说明和验证方法见 [贡献指南](CONTRIBUTING.md)；版本记录见 [CHANGELOG](CHANGELOG.md)。

发现问题或有建议，欢迎提交 [Issue](https://github.com/wwx777/Planknot/issues)。
请说明 macOS 版本、操作步骤、预期与实际结果；截图请遮住个人信息。
