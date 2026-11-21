# 参与 Planknot 开发

## 开发环境

- macOS 14+、完整 Xcode、XcodeGen、Python 3。
- Node.js：运行 JavaScript 检查时使用。
- 在仓库根目录执行 `./develop.command`，构建、部署并打开 App。
- App 和 Xcode scheme 的内部名称仍是 `ToDoList`，用户可见名称是 `Planknot`。

## 目录

| 路径 | 用途 |
| --- | --- |
| `Board.html` | 看板页面入口 |
| `desktop-radar/*.js`、`workspace-theme.css` | 界面逻辑与样式 |
| `desktop-radar/todoctl.py` | 任务读写与校验命令 |
| `desktop-radar/board_templates.py` | 模板 schema v1 与自定义值校验 |
| `desktop-radar/template-boards.js` | 模板渲染、动态表单与需求框 |
| `desktop-radar/template_agent.py` | Codex 调用、生成状态、原子安装与模板库 |
| `desktop-radar/templates/` | 预置模板与 Codex 输出 schema |
| `desktop-radar/skills/planknot-templates/` | 随 App 部署的 Agent skill |
| `desktop-radar/app_support.py` | App 运行支持 |
| `desktop-radar/native/App/` | macOS App |
| `desktop-radar/native/Widget/` | WidgetKit 小组件 |
| `desktop-radar/tests/` | 自动检查 |
| `setup.command` | 部署界面资源、初始化任务库 |
| `develop.command` | 构建与本机部署入口 |

## 本地配置

默认数据根目录为 `~/Library/Application Support/Planknot`。
个人配置不要写入源码：`desktop-radar/config.local.json` 已被 Git 忽略，
格式可参考 `desktop-radar/config.example.json`。
原生运行层读取数据根目录下的 `config.json`；它与仓库内的配置文件是不同的文件。

只验证资源部署时，可使用隔离目录，避免影响日常任务：

```bash
TODOLIST_DATA_ROOT="$(mktemp -d -t planknot-check)" ./setup.command
```

`TODOLIST_DATA_ROOT` 可用于开发 App 的自定义数据目录。
Widget 是独立进程；使用自定义目录时还需匹配其构建时沙箱授权及运行配置，
不能仅凭 App 启动成功判断 Widget 能读到同一份数据。

## 提交前验证

根据改动范围运行相关检查。Python 检查：

```bash
python3 -m unittest discover -s desktop-radar/tests -p 'test_*.py'
```

JavaScript 检查（需要 Node.js）：

```bash
for test_file in desktop-radar/tests/test_*.cjs; do
  node "$test_file" || break
done
```

涉及原生代码时运行 `./develop.command` 并实际检查 App；涉及小组件和系统通知时，
还需分别验证桌面显示和通知权限，单元检查不能代替系统验收。

## 模板扩展接口

模板定义保存在板块的 `template` 字段，子项的值保存在 `customValues`。用户无需改 App 源码即可增加字段、分组和模板。参考旅行预置 JSON 与模板 skill；`schemaVersion` 用于保持兼容，变更已有字段时须保留数据并迁移。

```bash
python3 desktop-radar/template_agent.py --store /absolute/test/tasks.json catalog
python3 desktop-radar/template_agent.py --store /absolute/test/tasks.json preset --preset travel --title "测试行程" --category 生活
python3 desktop-radar/todoctl.py --store /absolute/test/tasks.json add --project BOARD-ID --title "活动" --category 生活 --values-json '{"day":1,"location":"公园"}'
```

Codex 只生成结构化模板输出；`template_agent.py` 在隔离任务目录调用本机 `codex exec`，使用只读沙箱和输出 schema。请求、日志与结果在本机 `store/template-jobs/`，不要提交这些数据。失败不安装半个板块，安装时保持原子锁与修订历史；同一生成任务重试安装不会重复创建。

生成 skill 随 App 位于数据根目录 `desktop-radar/skills/planknot-templates/SKILL.md`，也可由用户另行安装到其 Codex skills 目录。增加需要新交互的功能时扩展渲染器；外部集成需真实连接，不用模板说明冒充已实现功能。

## 提交与版本

- 一次提交说明一项清楚的改动，附上复现或验证方法。
- 不提交任务库、私人截图、邮箱凭据、个人路径或生成的本地沙箱授权。
- 发布时同步维护 `CHANGELOG.md` 和 `desktop-radar/native/project.yml` 中
  App / Widget 的版本号，tag 使用 `v<主>.<次>.<补丁>`。
- 正式发行还需准备安装包、签名与公证，并在一台干净的 Mac 上验收。
