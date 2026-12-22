# pi-zh

[Pi (`earendil-works/pi`)](https://github.com/earendil-works/pi) 的非侵入式中文汉化补丁工具（`zh-CN`）。

通过纯 Node.js（零第三方依赖）对本机已安装的官方 `@earendil-works/pi-coding-agent` 产物执行**上下文锚点原地补丁**：

- **零编译、秒生效**：按 `--target` → `PI_CODING_AGENT_DIR` → 当前 `PATH` 上的 `pi` → `~/.pi/agent` → `npm root -g` 顺序自动识别本机官方安装路径，无需重新构建源码。
- **不二次分发上游代码**：仓库仅维护汉化规则与补丁引擎，不重新分发官方包体或上游内置 Google OAuth Client 凭据。
- **安全可逆**：应用前自动备份原始文件至 `.pi-zh-backup/` 并记录 SHA-256；每条规则严格校验命中次数（未命中或出现歧义直接跳过）；写入后自动对每个修改文件执行 `node --check` 语法校验，失败即刻回滚；支持幂等重打与字节级无损还原。

> 当前规则基线为 **`v1.11.0`**，共 `194` 条精确匹配规则。

---

## 环境要求

- **Node.js `>= 22.19.0`**（与上游 `pi` 一致）
- 本机已通过官方安装器或 npm 安装 `pi`（`@earendil-works/pi-coding-agent`）

---

## 快速使用

从 [GitHub Releases](https://github.com/youshiyinian/pi-zh/releases) 下载与本机 Pi 版本对应的 `.tgz` 和 `SHA256SUMS`。核对 SHA-256 后安装补丁工具。以下命令以 Pi 1.11.0 为例。

```bash
npm install -g ./pi-zh-pi-1.11.0.tgz
pi-zh apply --strict
pi-zh status
```

通过压缩包安装的用户升级 Pi 后，下载对应版本的补丁包，重新安装并执行 `pi-zh apply --strict`。也可以直接使用源码。

克隆本仓库（无需 `npm install`）：

```bash
git clone https://github.com/youshiyinian/pi-zh.git
cd pi-zh
```

### 常用命令

```bash
# 1. 演练检查（不修改任何文件，预览命中情况）
node bin/pi-zh.mjs apply --dry-run

# 2. 应用汉化补丁（自动定位本机 pi 并备份原文件）
node bin/pi-zh.mjs apply

# 3. 查看当前汉化状态
node bin/pi-zh.mjs status

# 4. 一键无损还原为官方英文原版
node bin/pi-zh.mjs restore

# 5. 在线校验规则对 npm 指定版本（或 latest）的兼容性
node bin/pi-zh.mjs check --npm latest --strict
```

如需指定安装目录，或全局链接为 `pi-zh` 命令：

```bash
# 全局链接命令（可选）
npm link
pi-zh apply

# 手动指定目标目录（支持包根目录、包含 node_modules 的目录或 .pi/agent 目录）
node bin/pi-zh.mjs apply --target /path/to/pi
```

### 从源码运行时升级 Pi

当通过 `pi update` 或 `npm install -g @earendil-works/pi-coding-agent` 升级了官方 `pi` 后，只需重新执行一次：

```bash
git pull
node bin/pi-zh.mjs apply
```

升级后，补丁引擎会在新版本的补丁通过语法检查后替换旧备份。默认模式跳过未命中或有歧义的规则。使用 `--strict` 时，只要有一条规则未通过，补丁就不会写入。

同版本下，`apply` 和 `restore` 遇到手动修改过的目标文件会在写入前中止。请先另存自己的改动，确认可以覆盖后再使用 `--force`。跨版本执行 `restore --force` 会将旧版本文件写回新版目录，可能导致 Pi 无法启动。

---

## 汉化覆盖范围（v0.1.0，194 条规则）

**仅汉化人类可读的 CLI/TUI 界面文案**，保留内部协议字段、系统提示词、工具 Schema、环境变量名、命令行参数标志（`--model` 等）及斜杠命令名称（`/settings` 等）。

| 模块 | 文件 | 覆盖内容 |
| :--- | :--- | :--- |
| CLI 帮助 | `locales/zh-CN/cli-help.mjs` | `pi --help` 的用法、命令列表、参数选项、示例、45 条供应商环境变量说明、Pi 环境变量及内置工具说明 |
| 斜杠命令 | `locales/zh-CN/slash-commands.mjs` | `/settings`、`/model`、`/tree`、`/thinking`、`/compact` 等全部 24 个内置命令描述 |
| 设置与主题 | `locales/zh-CN/settings.mjs` | 设置面板全部开关/项说明、思考级别说明、项目信任策略标签、主题子菜单 |
| 交互主界面 | `locales/zh-CN/interactive.mjs` | 启动提示与快捷键说明、`/hotkeys`、`/session` 统计面板、状态/压缩/重试提示、页脚与更新通知 |
| 交互弹窗 | `locales/zh-CN/dialogs.mjs` | 模型选择、轮换模型配置、登录/OAuth 弹窗、思考级别选择、会话树、会话恢复列表、项目信任与首次向导 |

---

## 自动巡检与发布

[Upstream Compatibility Check](https://github.com/youshiyinian/pi-zh/actions/workflows/upstream-check.yml) 每天北京时间 10:00 定时运行，也可以在 GitHub Actions 中选择 `main` 手动运行。

1. 从官方 npm 获取 `latest`，锁定本次检查的稳定版本，拒绝降级。先在临时检出目录更新版本基线。
2. 运行单元测试和该版本官方包的端到端测试。检查规则命中、补丁语法、重复应用、中文帮助及字节级还原。规则全部命中也不能保证新增界面文案已全部翻译。
3. 验证成功且 `main` 未变化时，从干净的检出目录打包并检查入口。新版本会自动提交语言包和 README 中的基线变更。
4. 按 `pi-v<官方版本>` 创建 GitHub Release，附带补丁工具 `.tgz` 和 `SHA256SUMS`。首轮会补发尚未发布的基线版本，已有正式版本会跳过。Pi 版本与补丁工具自身版本分别管理。

检查或测试失败会阻止提交与发布，并创建或更新 `upstream-drift` Issue。修复规则后可手动重新运行。若提交已推送但发布中断，重跑会尝试续传同一提交的自动发布草稿。发布任务需要仓库允许 GitHub Actions 写入 `main` 和 Release。

自动发布仅分发汉化工具，不会修改本机 Pi，也不会将包发布到 npm。

---

## 仓库结构

```text
pi-zh/
├── bin/
│   └── pi-zh.mjs              # CLI 入口
├── src/
│   ├── cli.mjs                # 参数解析与报告输出
│   ├── locate.mjs             # 跨平台 pi 安装目录探测
│   ├── patcher.mjs            # 上下文锚点补丁引擎、备份、node --check 校验与回滚
│   └── upstream.mjs           # 纯 Node npm tarball 拉取与解压（用于 check --npm / CI）
├── locales/
│   └── zh-CN/                 # 简体中文词条规则集
│       ├── index.mjs
│       ├── cli-help.mjs
│       ├── slash-commands.mjs
│       ├── settings.mjs
│       ├── interactive.mjs
│       └── dialogs.mjs
├── scripts/
│   └── prepare-release.mjs    # 确定目标版本并更新语言包、README
├── test/
│   ├── cli.test.mjs           # 命令行参数与 JSON 输出测试
│   ├── locate.test.mjs        # 安装定位单元测试
│   ├── patcher.test.mjs       # 补丁引擎单元测试
│   ├── release.test.mjs       # 版本适配与回退保护测试
│   ├── upstream.test.mjs      # npm 压缩包解包测试
│   └── verify-upstream.mjs    # 面向真实 npm 包的端到端验收脚本
└── .github/workflows/
    ├── ci.yml                 # PR / Push 自动跑单测与上游包实测
    └── upstream-check.yml     # 每日巡检、适配与发布汉化补丁
```

---

## 开发与验证

```bash
# 运行单元测试
npm test

# 默认拉取语言包 targetVersion 指定的官方包，可用 PI_ZH_TEST_VERSION 指定其他版本
# （校验 100% 命中、node --check、幂等重打、pi --help 中文输出与字节级还原）
npm run verify:upstream
```

### 贡献汉化规则约定

1. 每条规则必须包含足够的**上下文语法锚点**（如属性键、函数调用或完整组件片段），禁止裸字符串全局替换。
2. 禁止修改命令行 flag、斜杠命令 `name`、配置 JSON 键名及用于逻辑比较的枚举值。
3. 修改或新增规则后，务必确保 `npm test` 与 `npm run verify:upstream` 全部通过。

---

## License

[MIT](LICENSE)
