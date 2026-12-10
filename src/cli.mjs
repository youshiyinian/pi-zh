import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import localeZhCn from "../locales/zh-CN/index.mjs";
import { locatePiPackage } from "./locate.mjs";
import { applyPatch, checkPatch, getPatchStatus, PatchError, restorePatch } from "./patcher.mjs";
import { downloadNpmPackage } from "./upstream.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_JSON_PATH = path.resolve(__dirname, "..", "package.json");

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
  --npm [version]   仅用于 check：下载并检测指定 npm 版本（默认 latest，如 1.9.0）
  --strict          严格模式：如有任何规则未命中或歧义则失败退出
  --dry-run         仅用于 apply：演练并输出将修改的文件与命中统计，不写入磁盘
  --force           仅用于 apply：即使检测到目标文件曾被外部修改也强制重打补丁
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
			flags.target = arg.slice("--target=".length);
		} else if (arg === "--npm") {
			const next = argv[i + 1];
			if (next && !next.startsWith("-")) {
				flags.npm = next;
				i++;
			} else {
				flags.npm = "latest";
			}
		} else if (arg.startsWith("--npm=")) {
			flags.npm = arg.slice("--npm=".length) || "latest";
		} else if (arg.startsWith("-")) {
			throw new Error(`未知选项: ${arg}`);
		} else {
			positional.push(arg);
		}
	}

	return { command: positional[0], extra: positional.slice(1), flags };
}

function formatRuleIssues(list, label) {
	if (!list || list.length === 0) return "";
	const preview = list
		.slice(0, 12)
		.map((item) => `  - ${item.id} (期望 ${item.expected.min}${item.expected.max !== item.expected.min ? `..${item.expected.max}` : ""}, 实际 ${item.actual})`)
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
		console.log(`  Pi 版本 : ${data.targetVersion}${data.versionMismatch ? ` (规则基线 ${data.expectedVersion})` : ""}`);
		console.log(`  规则统计: 命中 ${data.matchedCount}/${data.totalRules} | 未命中 ${data.missedCount} | 歧义跳过 ${data.ambiguousCount}`);
		console.log(`  修改文件: ${data.modifiedFiles.length} 个`);
		if (data.missedCount > 0) console.log(formatRuleIssues(data.missed, "未命中规则"));
		if (data.ambiguousCount > 0) console.log(formatRuleIssues(data.ambiguous, "歧义跳过规则"));
		if (!data.dryRun && data.modifiedFiles.length > 0) {
			console.log("\n提示: 可随时运行 `pi-zh restore` 一键还原；若后续执行了 `pi update`，重新运行 `pi-zh apply` 即可。");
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
		console.log(`  Pi 版本 : ${data.targetVersion}${data.versionMismatch ? ` (规则基线 ${data.expectedVersion})` : ""}`);
		console.log(`  规则统计: 命中 ${data.matchedCount}/${data.totalRules} | 未命中 ${data.missedCount} | 歧义 ${data.ambiguousCount}`);
		console.log(`  涉及文件: ${data.modifiedFiles.length} 个`);
		if (data.missedCount > 0) console.log(formatRuleIssues(data.missed, "未命中规则"));
		if (data.ambiguousCount > 0) console.log(formatRuleIssues(data.ambiguous, "歧义规则"));
	}
}

/**
 * CLI entrypoint. Returns process exit code (0 on success, 1 on failure).
 */
export async function runCli(argv) {
	let parsed;
	try {
		parsed = parseCliArgs(argv);
	} catch (err) {
		console.error(`参数错误: ${err.message}\n运行 "pi-zh --help" 查看用法。`);
		return 1;
	}

	const { command, extra, flags } = parsed;
	if (flags.version) {
		console.log(getOwnVersion());
		return 0;
	}
	if (flags.help || !command) {
		printHelp();
		return 0;
	}
	if (extra.length > 0) {
		console.error(`未知参数: ${extra.join(" ")}`);
		return 1;
	}

	const piZhVersion = getOwnVersion();

	try {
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
			const report = restorePatch({ packageDir: located.packageDir });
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

		console.error(`未知命令: ${command}\n运行 "pi-zh --help" 查看可用命令。`);
		return 1;
	} catch (err) {
		if (err instanceof PatchError && flags.json) {
			console.log(
				JSON.stringify(
					{
						ok: false,
						code: err.code,
						error: err.message,
						...(err.report || {}),
					},
					null,
					2,
				),
			);
			return 1;
		}
		console.error(`错误: ${err.message}`);
		if (err instanceof PatchError && err.report) {
			if (err.report.missedCount > 0) console.error(formatRuleIssues(err.report.missed, "未命中规则"));
			if (err.report.ambiguousCount > 0) console.error(formatRuleIssues(err.report.ambiguous, "歧义规则"));
		}
		return 1;
	}
}
