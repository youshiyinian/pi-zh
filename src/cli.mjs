import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import localeZhCn from "../locales/zh-CN/index.mjs";
import { locatePiPackage } from "./locate.mjs";
import { applyPatch, checkPatch, getPatchStatus, PatchError, restorePatch } from "./patcher.mjs";
import { downloadNpmPackage } from "./upstream.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_JSON_PATH = path.resolve(__dirname, "..", "package.json");

const ALLOWED_FLAGS_BY_COMMAND = {
	apply: new Set(["target", "strict", "dryRun", "force", "json"]),
	restore: new Set(["target", "force", "json"]),
	status: new Set(["target", "json"]),
	check: new Set(["target", "npm", "strict", "json"]),
};

const FLAG_CLI_NAMES = {
	target: "--target",
	npm: "--npm",
	strict: "--strict",
	dryRun: "--dry-run",
	force: "--force",
	json: "--json",
};

function getOwnVersion() {
	try {
		return JSON.parse(fs.readFileSync(PKG_JSON_PATH, "utf8")).version || "0.1.0";
	} catch {
		return "0.1.0";
	}
}

function printHelp() {
	const version = getOwnVersion();
	console.log(`pi-zh v${version} — Pi (earendil-works/pi) 中文汉化补丁工具

用法:
  pi-zh <command> [options]

命令:
  apply     对本机已安装的 pi 应用中文汉化补丁（默认自动备份原文件）
  restore   从备份无损还原官方原始文件
  status    查看当前 pi 的汉化补丁状态
  check     仅检测规则命中情况（不修改文件），支持对 npm 上游版本远程校验

选项:
  --target <dir>    手动指定 pi 安装目录（包目录、包含 node_modules 的目录或 .pi/agent 目录）
  --npm [version]   仅用于 check：下载并检测指定 npm 版本（默认 latest，如 ${localeZhCn.targetVersion}）
  --strict          用于 apply / check：如有任何规则未命中或歧义则失败退出
  --dry-run         仅用于 apply：演练并输出将修改的文件与命中统计，不写入磁盘
  --force           用于 apply / restore：覆盖外部修改，或在跨版本后强制还原旧备份
  --json            以 JSON 格式输出结果
  -h, --help        显示帮助信息
  -v, --version     显示版本号

示例:
  pi-zh apply
  pi-zh apply --dry-run
  pi-zh status
  pi-zh restore
  pi-zh check --npm latest --strict
`);
}

function parseCliArgs(argv) {
	const positional = [];
	const flags = {
		target: undefined,
		npm: undefined,
		strict: false,
		dryRun: false,
		force: false,
		json: false,
		help: false,
		version: false,
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "-h" || arg === "--help") {
			flags.help = true;
		} else if (arg === "-v" || arg === "--version") {
			flags.version = true;
		} else if (arg === "--strict") {
			flags.strict = true;
		} else if (arg === "--dry-run") {
			flags.dryRun = true;
		} else if (arg === "--force") {
			flags.force = true;
		} else if (arg === "--json") {
			flags.json = true;
		} else if (arg === "--target") {
			const next = argv[i + 1];
			if (!next || next.startsWith("-")) {
				throw new Error("--target 需要提供目录路径");
			}
			flags.target = next;
			i++;
		} else if (arg.startsWith("--target=")) {
			const val = arg.slice("--target=".length);
			if (!val) {
				throw new Error("--target 需要提供非空目录路径");
			}
			flags.target = val;
		} else if (arg === "--npm") {
			const next = argv[i + 1];
			if (next && !next.startsWith("-")) {
				flags.npm = next;
				i++;
			} else {
				flags.npm = "latest";
			}
		} else if (arg.startsWith("--npm=")) {
			const val = arg.slice("--npm=".length);
			if (!val) {
				throw new Error("--npm= 需要提供非空版本号（或直接省略 = 使用 --npm）");
			}
			flags.npm = val;
		} else if (arg.startsWith("-")) {
			throw new Error(`未知选项: ${arg}`);
		} else {
			positional.push(arg);
		}
	}

	return { command: positional[0], extra: positional.slice(1), flags };
}

function validateCommandOptions(command, flags) {
	const allowed = ALLOWED_FLAGS_BY_COMMAND[command];
	if (!allowed) {
		throw new Error(`未知命令: ${command}\n运行 "pi-zh --help" 查看可用命令。`);
	}

	for (const [key, cliName] of Object.entries(FLAG_CLI_NAMES)) {
		const isSet = key === "target" || key === "npm" ? flags[key] !== undefined : Boolean(flags[key]);
		if (isSet && !allowed.has(key)) {
			throw new Error(`命令 "${command}" 不支持选项 ${cliName}`);
		}
	}

	if (command === "check" && flags.target !== undefined && flags.npm !== undefined) {
		throw new Error("--target 与 --npm 不能同时使用");
	}
}

function formatRuleIssues(list, label) {
	if (!list || list.length === 0) return "";
	const preview = list
		.slice(0, 12)
		.map(
			(item) =>
				`  - ${item.id} (期望 ${item.expected.min}${item.expected.max !== item.expected.min ? `..${item.expected.max}` : ""}, 实际 ${item.actual})`,
		)
		.join("\n");
	const more = list.length > 12 ? `\n  ... 另有 ${list.length - 12} 条` : "";
	return `\n${label} (${list.length}):\n${preview}${more}`;
}

function printHumanReport(action, data) {
	if (action === "apply") {
		const prefix = data.dryRun ? "[演练 dry-run] " : "";
		console.log(`${prefix}汉化补丁执行完成`);
		console.log(`  安装位置: ${data.packageDir}`);
		console.log(`  定位方式: ${data.source}`);
		console.log(
			`  Pi 版本 : ${data.targetVersion}${data.versionMismatch ? ` (规则基线 ${data.expectedVersion})` : ""}`,
		);
		console.log(
			`  规则统计: 命中 ${data.matchedCount}/${data.totalRules} | 未命中 ${data.missedCount} | 歧义跳过 ${data.ambiguousCount}`,
		);
		console.log(`  修改文件: ${data.modifiedFiles.length} 个`);
		if (data.missedCount > 0) console.log(formatRuleIssues(data.missed, "未命中规则"));
		if (data.ambiguousCount > 0) console.log(formatRuleIssues(data.ambiguous, "歧义跳过规则"));
		if (!data.dryRun && data.modifiedFiles.length > 0) {
			console.log(
				"\n提示: 可随时运行 `pi-zh restore` 一键还原；若后续执行了 `pi update`，重新运行 `pi-zh apply` 即可。",
			);
		}
		return;
	}

	if (action === "restore") {
		if (data.alreadyClean) {
			console.log(`当前未检测到补丁备份 (${data.packageDir})，无需还原。`);
		} else {
			console.log(`已无损还原 ${data.restoredCount} 个文件并清理备份目录 (${data.packageDir})。`);
		}
		return;
	}

	if (action === "status") {
		const stateText =
			data.state === "patched"
				? "已汉化"
				: data.state === "unpatched"
					? "未汉化（官方原版）"
					: data.state === "upstream-updated"
						? "上游已更新（建议重新执行 pi-zh apply）"
						: "部分文件已变更或被修改";
		console.log("Pi 汉化状态:");
		console.log(`  状态    : ${stateText}`);
		console.log(`  安装位置: ${data.packageDir} (${data.source})`);
		console.log(`  Pi 版本 : ${data.targetVersion}`);
		if (data.locale) console.log(`  语言包  : ${data.locale} (pi-zh v${data.piZhVersion})`);
		if (data.appliedAt) console.log(`  应用时间: ${data.appliedAt}`);
		console.log(`  追踪文件: ${data.trackedFiles} 个`);
		if (data.driftedFiles.length > 0) {
			console.log("  变更文件:");
			for (const d of data.driftedFiles) {
				console.log(`    - ${d.relPath} (${d.reason})`);
			}
		}
		return;
	}

	if (action === "check") {
		console.log(`规则兼容性检查 (${data.source}):`);
		console.log(
			`  Pi 版本 : ${data.targetVersion}${data.versionMismatch ? ` (规则基线 ${data.expectedVersion})` : ""}`,
		);
		console.log(
			`  规则统计: 命中 ${data.matchedCount}/${data.totalRules} | 未命中 ${data.missedCount} | 歧义 ${data.ambiguousCount}`,
		);
		console.log(`  涉及文件: ${data.modifiedFiles.length} 个`);
		if (data.missedCount > 0) console.log(formatRuleIssues(data.missed, "未命中规则"));
		if (data.ambiguousCount > 0) console.log(formatRuleIssues(data.ambiguous, "歧义规则"));
	}
}

function emitJsonError(err) {
	const report = err instanceof PatchError && err.report ? err.report : {};
	console.log(
		JSON.stringify(
			{
				...report,
				ok: false,
				code: err instanceof PatchError ? err.code : "CLI_ERROR",
				error: err instanceof Error ? err.message : String(err),
			},
			null,
			2,
		),
	);
}

/**
 * CLI entrypoint. Returns process exit code (0 on success, 1 on failure).
 */
export async function runCli(argv) {
	const wantsJson = argv.includes("--json");

	try {
		const { command, extra, flags } = parseCliArgs(argv);

		if (flags.version) {
			if (wantsJson) {
				console.log(JSON.stringify({ ok: true, version: getOwnVersion() }, null, 2));
			} else {
				console.log(getOwnVersion());
			}
			return 0;
		}
		if (flags.help || !command) {
			printHelp();
			return 0;
		}
		if (extra.length > 0) {
			throw new Error(`未知参数: ${extra.join(" ")}`);
		}

		validateCommandOptions(command, flags);
		const piZhVersion = getOwnVersion();

		if (command === "apply") {
			const located = locatePiPackage({ target: flags.target });
			const report = applyPatch({
				packageDir: located.packageDir,
				localePack: localeZhCn,
				strict: flags.strict,
				dryRun: flags.dryRun,
				force: flags.force,
				piZhVersion,
			});
			const out = { ...report, packageDir: located.packageDir, source: located.source };
			if (flags.json) {
				console.log(JSON.stringify(out, null, 2));
			} else {
				printHumanReport("apply", out);
			}
			return 0;
		}

		if (command === "restore") {
			const located = locatePiPackage({ target: flags.target });
			const report = restorePatch({
				packageDir: located.packageDir,
				force: flags.force,
			});
			const out = { ...report, packageDir: located.packageDir, source: located.source };
			if (flags.json) {
				console.log(JSON.stringify(out, null, 2));
			} else {
				printHumanReport("restore", out);
			}
			return 0;
		}

		if (command === "status") {
			const located = locatePiPackage({ target: flags.target });
			const report = getPatchStatus({
				packageDir: located.packageDir,
				localePack: localeZhCn,
			});
			const out = { ...report, source: located.source };
			if (flags.json) {
				console.log(JSON.stringify(out, null, 2));
			} else {
				printHumanReport("status", out);
			}
			return 0;
		}

		if (command === "check") {
			if (flags.npm) {
				const pkg = await downloadNpmPackage(flags.npm);
				try {
					const report = checkPatch({
						packageDir: pkg.packageDir,
						localePack: localeZhCn,
						strict: flags.strict,
					});
					const out = {
						...report,
						source: `npm:${pkg.version}`,
						tarballUrl: pkg.tarballUrl,
					};
					if (flags.json) {
						console.log(JSON.stringify(out, null, 2));
					} else {
						printHumanReport("check", out);
					}
					return out.ok ? 0 : 1;
				} finally {
					pkg.cleanup();
				}
			}

			const located = locatePiPackage({ target: flags.target });
			const report = checkPatch({
				packageDir: located.packageDir,
				localePack: localeZhCn,
				strict: flags.strict,
			});
			const out = { ...report, packageDir: located.packageDir, source: located.source };
			if (flags.json) {
				console.log(JSON.stringify(out, null, 2));
			} else {
				printHumanReport("check", out);
			}
			return out.ok ? 0 : 1;
		}

		throw new Error(`未知命令: ${command}\n运行 "pi-zh --help" 查看可用命令。`);
	} catch (err) {
		if (wantsJson) {
			emitJsonError(err);
			return 1;
		}
		const msg = err instanceof Error ? err.message : String(err);
		console.error(`错误: ${msg}`);
		if (err instanceof PatchError && err.report) {
			if (err.report.missedCount > 0) console.error(formatRuleIssues(err.report.missed, "未命中规则"));
			if (err.report.ambiguousCount > 0) console.error(formatRuleIssues(err.report.ambiguous, "歧义规则"));
		}
		return 1;
	}
}
