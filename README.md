# pi-zh

[Pi (`earendil-works/pi`)](https://github.com/earendil-works/pi) 的非侵入式中文汉化补丁工具（`zh-CN`）。

通过纯 Node.js（零第三方依赖）对本机已安装的官方 `@earendil-works/pi-coding-agent` 产物执行**上下文锚点原地补丁**：

- **零编译、秒生效**：按 `--target` → `PI_CODING_AGENT_DIR` → 当前 `PATH` 上的 `pi` → `~/.pi/agent` → `npm root -g` 顺序自动识别本机官方安装路径，无需重新构建源码。
- **不二次分发上游代码**：仓库仅维护汉化规则与补丁引擎，不重新分发官方包体或上游内置 Google OAuth Client 凭据。
- **安全可逆**：应用前自动备份原始文件至 `.pi-zh-backup/` 并记录 SHA-256；每条规则严格校验命中次数（未命中或出现歧义直接跳过）；写入后自动对每个修改文件执行 `node --check` 语法校验，失败即刻回滚；支持幂等重打与字节级无损还原。

> 当前规则基线：**`v1.9.0`**（`148` 条上下文精准锚点规则，持续随上游巡检更新）。

---

## 环境要求

- **Node.js `>= 22.19.0`**（与上游 `pi` 一致）
- 本机已通过官方安装器或 npm 安装 `pi`（`@earendil-works/pi-coding-agent`）

---

## 快速使用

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

### 上游升级后的使用方式

当通过 `pi update` 或 `npm install -g @earendil-works/pi-coding-agent` 升级了官方 `pi` 后，只需重新执行一次：

```bash
git pull
node bin/pi-zh.mjs apply
```

补丁引擎会自动检测版本号变更、刷新备份基线并重新应用汉化；如遇新版本个别词条未命中，默认模式会安全跳过未命中条目而不影响运行（若需严格校验可加 `--strict`）。若升级后想强行用旧备份还原，需显式传入 `pi-zh restore --force`。

---

## 汉化覆盖范围（v0.1.0，148 条规则）

为保证绝对安全与行为一致性，**仅汉化人类可读的 CLI/TUI 界面文案**，严格保留所有内部协议字段、系统提示词、工具 Schema、命令行参数标志（`--model` 等）及斜杠命令名称（`/settings` 等）：

| 模块 | 文件 | 覆盖内容 |
| :--- | :--- | :--- |
| CLI 帮助 | `locales/zh-CN/cli-help.mjs` | `pi --help` 的用法、命令列表、参数选项、示例、环境变量及内置工具说明 |
| 斜杠命令 | `locales/zh-CN/slash-commands.mjs` | `/settings`、`/model`、`/tree`、`/thinking`、`/compact` 等全部 24 个内置命令描述 |
| 设置与主题 | `locales/zh-CN/settings.mjs` | 设置面板全部开关/项说明、思考级别说明、项目信任策略标签、主题子菜单 |
| 交互主界面 | `locales/zh-CN/interactive.mjs` | 启动提示与快捷键说明、`/hotkeys`、`/session` 统计面板、状态/压缩/重试提示、页脚与更新通知 |
| 交互弹窗 | `locales/zh-CN/dialogs.mjs` | 模型选择、轮换模型配置、登录/OAuth 弹窗、思考级别选择、会话树、会话恢复列表、项目信任与首次向导 |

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
├── test/
│   ├── locate.test.mjs        # 安装定位单元测试
│   ├── patcher.test.mjs       # 补丁引擎单元测试
│   └── verify-upstream.mjs    # 面向真实 npm 包的端到端验收脚本
└── .github/workflows/
    ├── ci.yml                 # PR / Push 自动跑单测与上游包实测
    └── upstream-check.yml     # 每日自动巡检 npm latest 兼容性
```

---

## 开发与验证

```bash
# 运行单元测试
npm test

# 拉取官方 @earendil-works/pi-coding-agent@1.9.0 实包执行端到端验收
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
