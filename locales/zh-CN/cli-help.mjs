// Match complete rows independently so a provider change only affects its own description.
const providerEnv = [
	["ANTHROPIC_AUTH_TOKEN", "Anthropic bearer auth token", "Anthropic Bearer 认证令牌"],
	["ANTHROPIC_API_KEY", "Anthropic Claude API key", "Anthropic Claude API 密钥"],
	["ANTHROPIC_OAUTH_TOKEN", "Anthropic OAuth token (alternative to API key)", "Anthropic OAuth 令牌（可代替 API 密钥）"],
	["ANT_LING_API_KEY", "Ant Ling API key", "Ant Ling API 密钥"],
	["OPENAI_API_KEY", "OpenAI GPT API key", "OpenAI GPT API 密钥"],
	["AZURE_OPENAI_API_KEY", "Azure OpenAI API key", "Azure OpenAI API 密钥"],
	["AZURE_OPENAI_BASE_URL", "Azure OpenAI/Cognitive Services base URL (e.g. https://{resource}.openai.azure.com)", "Azure OpenAI/Cognitive Services 基础 URL（例如 https://{resource}.openai.azure.com）"],
	["AZURE_OPENAI_RESOURCE_NAME", "Azure OpenAI resource name (alternative to base URL)", "Azure OpenAI 资源名称（可代替基础 URL）"],
	["AZURE_OPENAI_API_VERSION", "Azure OpenAI API version (default: v1)", "Azure OpenAI API 版本（默认 v1）"],
	["AZURE_OPENAI_DEPLOYMENT_NAME_MAP", "Azure OpenAI model=deployment map (comma-separated)", "Azure OpenAI 模型与部署名称映射（格式为 model=deployment，多项用逗号分隔）"],
	["DEEPSEEK_API_KEY", "DeepSeek API key", "DeepSeek API 密钥"],
	["NVIDIA_API_KEY", "NVIDIA NIM API key", "NVIDIA NIM API 密钥"],
	["GEMINI_API_KEY", "Google Gemini API key", "Google Gemini API 密钥"],
	["GROQ_API_KEY", "Groq API key", "Groq API 密钥"],
	["CEREBRAS_API_KEY", "Cerebras API key", "Cerebras API 密钥"],
	["XAI_API_KEY", "xAI Grok API key", "xAI Grok API 密钥"],
	["FIREWORKS_API_KEY", "Fireworks API key", "Fireworks API 密钥"],
	["TOGETHER_API_KEY", "Together AI API key", "Together AI API 密钥"],
	["BASETEN_API_KEY", "Baseten API key", "Baseten API 密钥"],
	["OPENROUTER_API_KEY", "OpenRouter API key", "OpenRouter API 密钥"],
	["AI_GATEWAY_API_KEY", "Vercel AI Gateway API key", "Vercel AI Gateway API 密钥"],
	["ZAI_API_KEY", "ZAI Coding Plan API key (Global)", "ZAI Coding Plan API 密钥（全球版）"],
	["ZAI_CODING_CN_API_KEY", "ZAI Coding Plan API key (China)", "ZAI Coding Plan API 密钥（中国版）"],
	["MISTRAL_API_KEY", "Mistral API key", "Mistral API 密钥"],
	["MINIMAX_API_KEY", "MiniMax API key", "MiniMax API 密钥"],
	["MOONSHOT_API_KEY", "Moonshot AI API key", "Moonshot AI API 密钥"],
	["OPENCODE_API_KEY", "OpenCode Zen/OpenCode Go API key", "OpenCode Zen/OpenCode Go API 密钥"],
	["KIMI_API_KEY", "Kimi For Coding API key", "Kimi For Coding API 密钥"],
	["META_API_KEY", "Meta Model API key", "Meta Model API 密钥"],
	["CLOUDFLARE_API_KEY", "Cloudflare API token (Workers AI and AI Gateway)", "Cloudflare API 令牌（用于 Workers AI 和 AI Gateway）"],
	["CLOUDFLARE_ACCOUNT_ID", "Cloudflare account id (required for both)", "Cloudflare 账户 ID（两项服务均必填）"],
	["CLOUDFLARE_GATEWAY_ID", "Cloudflare AI Gateway slug (required for AI Gateway)", "Cloudflare AI Gateway 标识符（使用 AI Gateway 时必填）"],
	["QWEN_TOKEN_PLAN_TEAM_API_KEY", "Qwen Token Plan Team API key (international region)", "Qwen Token Plan 团队版 API 密钥（国际区）"],
	["QWEN_TOKEN_PLAN_TEAM_CN_API_KEY", "Qwen Token Plan Team API key (China region)", "Qwen Token Plan 团队版 API 密钥（中国区）"],
	["QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY", "Qwen Token Plan Individual API key (international region)", "Qwen Token Plan 个人版 API 密钥（国际区）"],
	["QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY", "Qwen Token Plan Individual API key (China region)", "Qwen Token Plan 个人版 API 密钥（中国区）"],
	["XIAOMI_API_KEY", "Xiaomi MiMo API key (api.xiaomimimo.com billing)", "小米 MiMo API 密钥（由 api.xiaomimimo.com 计费）"],
	["XIAOMI_TOKEN_PLAN_CN_API_KEY", "Xiaomi MiMo Token Plan API key (China region)", "小米 MiMo Token Plan API 密钥（中国区）"],
	["XIAOMI_TOKEN_PLAN_AMS_API_KEY", "Xiaomi MiMo Token Plan API key (Amsterdam region)", "小米 MiMo Token Plan API 密钥（阿姆斯特丹区）"],
	["XIAOMI_TOKEN_PLAN_SGP_API_KEY", "Xiaomi MiMo Token Plan API key (Singapore region)", "小米 MiMo Token Plan API 密钥（新加坡区）"],
	["AWS_PROFILE", "AWS profile for Amazon Bedrock", "Amazon Bedrock 使用的 AWS 配置档案"],
	["AWS_ACCESS_KEY_ID", "AWS access key for Amazon Bedrock", "Amazon Bedrock 使用的 AWS 访问密钥 ID"],
	["AWS_SECRET_ACCESS_KEY", "AWS secret key for Amazon Bedrock", "Amazon Bedrock 使用的 AWS 私有访问密钥"],
	["AWS_BEARER_TOKEN_BEDROCK", "Bedrock API key (bearer token)", "Bedrock API 密钥（Bearer 令牌）"],
	["AWS_REGION", "AWS region for Amazon Bedrock (e.g., us-east-1)", "Amazon Bedrock 使用的 AWS 区域（例如 us-east-1）"],
];

/**
 * CLI --help 帮助文本汉化规则 (packages/coding-agent/src/cli/args.ts -> printHelp)
 */
export const cliHelpRules = [
	{
		id: "cli-help/extension-flags-header",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: '${source_default.bold("Extension CLI Flags:")}\n${extensionFlags.map(flag=>{let value=flag.type==="string"?" <value>":"",description=flag.description??`Registered by ${flag.extensionPath}`;',
		to: '${source_default.bold("扩展 CLI 参数:")}\n${extensionFlags.map(flag=>{let value=flag.type==="string"?" <value>":"",description=flag.description??`由 ${flag.extensionPath} 注册`;',
		expectedCount: 1,
	},
	{
		id: "cli-help/header-usage-commands",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: '${source_default.bold(APP_NAME)} - AI coding assistant with read, bash, edit, write tools\n\n${source_default.bold("Usage:")}\n  ${APP_NAME} [options] [--] [@files...] [messages...]\n\n${source_default.bold("Commands:")}\n  ${APP_NAME} install <source> [-l]     Install extension source and add to settings\n  ${APP_NAME} remove <source> [-l]      Remove extension source from settings\n  ${APP_NAME} uninstall <source> [-l]   Alias for remove\n  ${APP_NAME} update [source|self|pi]   Update pi, extensions, or model catalogs\n  ${APP_NAME} list                      List installed extensions from settings\n  ${APP_NAME} config [-l]               Open TUI to enable/disable package resources (Tab switches scope)\n  ${APP_NAME} auth <command>            Log in or out, print credentials, or check provider readiness\n  ${APP_NAME} mcp <command>             Manage MCP servers\n  ${APP_NAME} <command> --help          Show help for install/remove/uninstall/update/list/config/auth/mcp',
		to: '${source_default.bold(APP_NAME)} - 具备读取、终端、编辑与写入工具的 AI 编程助手\n\n${source_default.bold("用法:")}\n  ${APP_NAME} [选项] [--] [@文件...] [消息...]\n\n${source_default.bold("命令:")}\n  ${APP_NAME} install <source> [-l]     安装扩展源并添加到设置\n  ${APP_NAME} remove <source> [-l]      从设置中移除扩展源\n  ${APP_NAME} uninstall <source> [-l]   remove 的别名\n  ${APP_NAME} update [source|self|pi]   更新 pi、扩展或模型目录\n  ${APP_NAME} list                      列出设置中已安装的扩展\n  ${APP_NAME} config [-l]               打开 TUI 启用/禁用扩展包资源（Tab 切换作用域）\n  ${APP_NAME} auth <command>            登录或登出、打印凭据或检查供应商就绪状态\n  ${APP_NAME} mcp <command>             管理 MCP 服务器\n  ${APP_NAME} <command> --help          查看 install/remove/uninstall/update/list/config/auth/mcp 帮助',
		expectedCount: 1,
	},
	{
		id: "cli-help/options-core",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: `\${source_default.bold("Options:")}
  --provider <name>              Provider to search for --model (requires --model)
  --model <pattern>              Model pattern or ID (supports "provider/id" and optional ":<thinking>")
  --api-key <key>                API key (defaults to env vars)
  --system-prompt <text>         System prompt (default: coding assistant prompt)
  --append-system-prompt <text>  Append text or file contents to the system prompt (can be used multiple times)
  --mode <mode>                  Output mode: text (default), json, or rpc
  --print, -p                    Non-interactive mode: process prompt and exit`,
		to: `\${source_default.bold("选项:")}
  --provider <name>              用于 --model 查找的供应商（需配合 --model）
  --model <pattern>              模型匹配模式或 ID（支持 "provider/id" 及可选 ":<thinking>"）
  --api-key <key>                API 密钥（默认读取环境变量）
  --system-prompt <text>         系统提示词（默认：编程助手提示词）
  --append-system-prompt <text>  向系统提示词追加文本或文件内容（可多次使用）
  --mode <mode>                  输出模式：text（默认）、json 或 rpc
  --print, -p                    非交互模式：处理提示词后退出`,
		expectedCount: 1,
	},
	{
		id: "cli-help/options-session",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: `  --continue, -c                 Continue the most recent session for the current directory
  --resume, -r                   Pick a session to resume
  --session <path|id>            Open a session by file path or full/partial ID
  --session-id <id>              Use the current directory's existing session with the ID, creating it otherwise
  --fork <path|id>               Fork a session by file path or full/partial ID into the current directory
  --session-dir <dir>            Directory for session storage and lookup (overrides \${ENV_SESSION_DIR} and the sessionDir setting)
  --agent-dir <dir>              Config directory for settings, auth, and resources (overrides \${ENV_AGENT_DIR})
  --no-session                   Don't save session (ephemeral)
  --name, -n <name>              Set session display name
  --models <patterns>            Comma-separated model patterns for Ctrl+P cycling
                                 Supports globs (anthropic/*, *sonnet*) and fuzzy matching`,
		to: `  --continue, -c                 继续当前目录最近一次会话
  --resume, -r                   选择要恢复的会话
  --session <path|id>            按文件路径或完整/部分 ID 打开会话
  --session-id <id>              使用当前目录中匹配该 ID 的已有会话，不存在则新建
  --fork <path|id>               按路径或 ID 将会话分叉到当前目录
  --session-dir <dir>            会话存储与查找目录（覆盖 \${ENV_SESSION_DIR} 与 sessionDir 设置）
  --agent-dir <dir>              设置、认证与资源的配置目录（覆盖 \${ENV_AGENT_DIR}）
  --no-session                   不保存会话（临时会话）
  --name, -n <name>              设置会话显示名称
  --models <patterns>            逗号分隔的模型列表，用于 Ctrl+P 轮换
                                 支持通配符（anthropic/*、*sonnet*）与模糊匹配`,
		expectedCount: 1,
	},
	{
		id: "cli-help/options-tools",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: `  --no-tools, -nt                Disable all tools by default (built-in and extension)
  --no-builtin-tools, -nbt       Disable built-in tools by default but keep extension/custom tools enabled
  --tools, -t <tools>            Comma-separated allowlist of tool names or patterns (*) to enable
                                 Keeps MCP tools unless an entry starts with mcp__
                                 Only +name/-name entries add to or remove from the defaults
  --exclude-tools, -xt <tools>   Comma-separated denylist of tool names or patterns (*) to disable
                                 Applies to all tools, MCP tools included
  --thinking <level>             Set thinking level: off, minimal, low, medium, high, xhigh, max`,
		to: `  --no-tools, -nt                默认禁用所有工具（内置与扩展）
  --no-builtin-tools, -nbt       默认禁用内置工具，但保留扩展/自定义工具
  --tools, -t <tools>            逗号分隔的允许工具名或通配符（*）白名单
                                 除非条目以 mcp__ 开头，否则保留 MCP 工具
                                 仅使用 +name/-name 时在默认工具基础上增减
  --exclude-tools, -xt <tools>   逗号分隔的禁用工具名或通配符（*）黑名单
                                 对所有工具生效，包含 MCP 工具
  --thinking <level>             设置思考级别：off, minimal, low, medium, high, xhigh, max`,
		expectedCount: 1,
	},
	{
		id: "cli-help/options-resources",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: `  --extension, -e <path>         Load an extension file or builtin:<name> (can be used multiple times)
  --no-extensions, -ne           Disable extension discovery and built-in extensions (explicit -e paths still work)
  --no-mcp                       Disable built-in MCP support: no servers connect and no MCP tools
  --skill <path>                 Load a skill file or directory (can be used multiple times)
  --no-skills, -ns               Disable skills discovery and loading
  --prompt-template <path>       Load a prompt template file or directory (can be used multiple times)
  --no-prompt-templates, -np     Disable prompt template discovery and loading
  --theme <path>                 Load a theme file or directory (can be used multiple times)
  --use-theme <name[/name]>      Set the initial interactive theme for this run
  --no-themes                    Disable theme discovery and loading
  --no-context-files, -nc        Disable AGENTS.md and CLAUDE.md discovery and loading`,
		to: `  --extension, -e <path>         加载扩展文件或 builtin:<name>（可多次使用）
  --no-extensions, -ne           禁用扩展自动发现与内置扩展（显式 -e 路径仍生效）
  --no-mcp                       禁用内置 MCP 支持：不连接服务器也不加载 MCP 工具
  --skill <path>                 加载 Skill 文件或目录（可多次使用）
  --no-skills, -ns               禁用 Skills 自动发现与加载
  --prompt-template <path>       加载提示词模板文件或目录（可多次使用）
  --no-prompt-templates, -np     禁用提示词模板自动发现与加载
  --theme <path>                 加载主题文件或目录（可多次使用）
  --use-theme <name[/name]>      设置本次运行的初始交互主题
  --no-themes                    禁用主题自动发现与加载
  --no-context-files, -nc        禁用 AGENTS.md 与 CLAUDE.md 自动发现与加载`,
		expectedCount: 1,
	},
	{
		id: "cli-help/options-runtime-and-footer",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: `  --export <file> [output]       Export session file to HTML and exit
  --list-models [search]         List available models (with optional fuzzy search)
  --verbose                      Force verbose startup (overrides quietStartup setting)
  --tui-mode <mode>              TUI mode: fullscreen (default) or regular
  --approve, -a                  Trust project-local files for this run
  --no-approve, -na              Ignore project-local files for this run
  --offline                      Disable startup network operations (same as PI_OFFLINE=1)
  --                             End option parsing; treat remaining arguments as messages/files
  --help, -h                     Show this help
  --version, -v                  Show version number

Extensions can register additional flags (e.g., --plan from plan-mode extension).\${extensionFlagsText}`,
		to: `  --export <file> [output]       将会话导出为 HTML 并退出
  --list-models [search]         列出可用模型（可选模糊搜索）
  --verbose                      强制详细启动输出（覆盖 quietStartup 设置）
  --tui-mode <mode>              TUI 模式：fullscreen（默认）或 regular
  --approve, -a                  本次运行信任项目本地文件
  --no-approve, -na              本次运行忽略项目本地文件
  --offline                      禁用启动时的网络操作（等同于 PI_OFFLINE=1）
  --                             结束选项解析；剩余参数视为消息或文件
  --help, -h                     显示此帮助信息
  --version, -v                  显示版本号

扩展可注册额外参数（例如 plan-mode 扩展提供的 --plan）。\${extensionFlagsText}`,
		expectedCount: 1,
	},
	{
		id: "cli-help/examples",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: '${source_default.bold("Examples:")}\n  # Print a provider API key for an external client\n  ${APP_NAME} auth print-api-key --provider openai\n\n  # Print an OAuth bearer token for an external client (refreshes if expired)\n  ${APP_NAME} auth print-bearer-token --provider openai-codex\n\n  # Interactive mode\n  ${APP_NAME}\n\n  # Interactive mode with initial prompt\n  ${APP_NAME} "List all .ts files in src/"\n\n  # Include files in initial message\n  ${APP_NAME} @prompt.md @image.png "What color is the sky?"\n\n  # Non-interactive mode (process and exit)\n  ${APP_NAME} -p "List all .ts files in src/"\n\n  # Prompt beginning with a dash\n  ${APP_NAME} -p -- "- Summarize these points"\n\n  # Multiple messages (interactive)\n  ${APP_NAME} "Read package.json" "What dependencies do we have?"\n\n  # Continue previous session\n  ${APP_NAME} --continue "What did we discuss?"\n\n  # Start a named session\n  ${APP_NAME} --name "Refactor auth module"\n\n  # Use different model\n  ${APP_NAME} --provider openai --model gpt-4o-mini "Help me refactor this code"\n\n  # Use model with provider prefix (no --provider needed)\n  ${APP_NAME} --model openai/gpt-4o "Help me refactor this code"\n\n  # Use model with thinking level shorthand\n  ${APP_NAME} --model sonnet:high "Solve this complex problem"\n\n  # Limit model cycling to specific models\n  ${APP_NAME} --models claude-sonnet,claude-haiku,gpt-4o\n\n  # Limit to a specific provider with glob pattern\n  ${APP_NAME} --models "github-copilot/*"\n\n  # Cycle models with fixed thinking levels\n  ${APP_NAME} --models sonnet:high,haiku:low\n\n  # Start with a specific thinking level\n  ${APP_NAME} --thinking high "Solve this complex problem"\n\n  # Read-only mode (no file modifications possible)\n  ${APP_NAME} --tools read,grep,find,ls -p "Review the code in src/"\n\n  # Add codemode to the default tools\n  ${APP_NAME} --tools +codemode\n\n  # Codemode with only the tools of one MCP server\n  ${APP_NAME} --tools read,bash,codemode,\'mcp__radius__*\'\n\n  # Disable one tool while keeping the rest available\n  ${APP_NAME} --exclude-tools ask_question\n\n  # Export a session file to HTML\n  ${APP_NAME} --export ~/${CONFIG_DIR_NAME}/agent/sessions/--path--/session.jsonl\n  ${APP_NAME} --export session.jsonl output.html',
		to: '${source_default.bold("示例:")}\n  # 为外部客户端打印供应商 API 密钥\n  ${APP_NAME} auth print-api-key --provider openai\n\n  # 为外部客户端打印 OAuth Bearer Token（过期会自动刷新）\n  ${APP_NAME} auth print-bearer-token --provider openai-codex\n\n  # 交互模式\n  ${APP_NAME}\n\n  # 带初始提示词进入交互模式\n  ${APP_NAME} "List all .ts files in src/"\n\n  # 在初始消息中附带文件\n  ${APP_NAME} @prompt.md @image.png "What color is the sky?"\n\n  # 非交互模式（处理后退出）\n  ${APP_NAME} -p "List all .ts files in src/"\n\n  # 以短横线开头的提示词\n  ${APP_NAME} -p -- "- Summarize these points"\n\n  # 连续多条初始消息（交互模式）\n  ${APP_NAME} "Read package.json" "What dependencies do we have?"\n\n  # 继续上一次会话\n  ${APP_NAME} --continue "What did we discuss?"\n\n  # 启动带名称的会话\n  ${APP_NAME} --name "Refactor auth module"\n\n  # 指定其他模型\n  ${APP_NAME} --provider openai --model gpt-4o-mini "Help me refactor this code"\n\n  # 使用供应商前缀指定模型（无需 --provider）\n  ${APP_NAME} --model openai/gpt-4o "Help me refactor this code"\n\n  # 在模型名后简写思考级别\n  ${APP_NAME} --model sonnet:high "Solve this complex problem"\n\n  # 限制 Ctrl+P 轮换的模型范围\n  ${APP_NAME} --models claude-sonnet,claude-haiku,gpt-4o\n\n  # 用通配符限定特定供应商的模型\n  ${APP_NAME} --models "github-copilot/*"\n\n  # 轮换模型并固定各自的思考级别\n  ${APP_NAME} --models sonnet:high,haiku:low\n\n  # 以指定思考级别启动\n  ${APP_NAME} --thinking high "Solve this complex problem"\n\n  # 只读模式（禁止修改任何文件）\n  ${APP_NAME} --tools read,grep,find,ls -p "Review the code in src/"\n\n  # 在默认工具基础上追加 codemode\n  ${APP_NAME} --tools +codemode\n\n  # 仅启用 codemode 与单个 MCP 服务器的工具\n  ${APP_NAME} --tools read,bash,codemode,\'mcp__radius__*\'\n\n  # 禁用单个工具同时保留其余工具\n  ${APP_NAME} --exclude-tools ask_question\n\n  # 将会话文件导出为 HTML\n  ${APP_NAME} --export ~/${CONFIG_DIR_NAME}/agent/sessions/--path--/session.jsonl\n  ${APP_NAME} --export session.jsonl output.html',
		expectedCount: 1,
	},
	{
		id: "cli-help/env-and-tools",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: '${source_default.bold("Environment Variables:")}',
		to: '${source_default.bold("环境变量:")}',
		expectedCount: 1,
	},
	...providerEnv.map(([name, english, chinese]) => ({
		id: `cli-help/env-${name.toLowerCase().replaceAll("_", "-")}`,
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: `  ${name.padEnd(32)} - ${english}\n`,
		to: `  ${name.padEnd(32)} - ${chinese}\n`,
		expectedCount: 1,
	})),
	{
		id: "cli-help/env-pi-specific",
		group: "cli-help",
		upstreamFile: "packages/coding-agent/src/cli/args.ts",
		type: "exact",
		from: '  ${ENV_AGENT_DIR.padEnd(32)} - Config directory (default: ~/${CONFIG_DIR_NAME}/agent, overridden by --agent-dir)\n  ${ENV_SESSION_DIR.padEnd(32)} - Session storage directory (overridden by --session-dir)\n  PI_PACKAGE_DIR                   - Override package directory (for Nix/Guix store paths)\n  PI_OFFLINE                       - Disable startup network operations when set to 1/true/yes\n  PI_SELF_UPDATE_COMMAND           - Command pi update runs to update pi itself ({packageName}, {version}, {installSpec})\n  PI_SHARE_VIEWER_URL              - Base URL for /share command (default: https://pi.dev/session/)\n\n${source_default.bold("Built-in Tool Names:")}\n  read       - Read file contents\n  bash       - Execute bash commands\n  powershell - Execute PowerShell commands on Windows\n  edit       - Edit files with find/replace\n  write      - Write files (creates/overwrites)\n  grep       - Search file contents (read-only, off by default)\n  find       - Find files by glob pattern (read-only, off by default)\n  ls         - List directory contents (read-only, off by default)',
		to: '  ${ENV_AGENT_DIR.padEnd(32)} - 配置目录（默认：~/${CONFIG_DIR_NAME}/agent，可被 --agent-dir 覆盖）\n  ${ENV_SESSION_DIR.padEnd(32)} - 会话存储目录（可被 --session-dir 覆盖）\n  PI_PACKAGE_DIR                   - 覆盖包目录（用于 Nix/Guix 等存储路径）\n  PI_OFFLINE                       - 设为 1/true/yes 时禁用启动网络操作\n  PI_SELF_UPDATE_COMMAND           - pi update 自更新时执行的命令（{packageName}, {version}, {installSpec}）\n  PI_SHARE_VIEWER_URL              - /share 命令的基础 URL（默认：https://pi.dev/session/）\n\n${source_default.bold("内置工具名称:")}\n  read       - 读取文件内容\n  bash       - 执行 bash 命令\n  powershell - 在 Windows 上执行 PowerShell 命令\n  edit       - 通过查找/替换编辑文件\n  write      - 写入文件（新建或覆盖）\n  grep       - 搜索文件内容（只读，默认关闭）\n  find       - 按 glob 模式查找文件（只读，默认关闭）\n  ls         - 列出目录内容（只读，默认关闭）',
		expectedCount: 1,
	},
];
