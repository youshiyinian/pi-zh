import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const BACKUP_DIR_NAME = ".pi-zh-backup";
const MANIFEST_FILE_NAME = "manifest.json";
const SKIPPED_FILES = new Set(["cli.js", "codemode-worker.js", "image-resize-worker.js"]);

export class PatchError extends Error {
	constructor(message, code, report = null) {
		super(message);
		this.name = "PatchError";
		this.code = code;
		this.report = report;
	}
}

export function sha256(content) {
	return createHash("sha256").update(content).digest("hex");
}

function toPosixRel(rootDir, absPath) {
	return path.relative(rootDir, absPath).split(path.sep).join("/");
}

function fromPosixRel(rootDir, relPath) {
	return path.join(rootDir, ...relPath.split("/"));
}

/**
 * Collect all patchable JS files inside dist/bundle and dist/bundle/chunks.
 * Never hardcodes chunk hashes.
 */
export function collectBundleFiles(packageDir) {
	const bundleDir = path.join(packageDir, "dist", "bundle");
	if (!fs.existsSync(bundleDir)) {
		throw new PatchError(`目标目录缺少 dist/bundle: ${packageDir}`, "MISSING_BUNDLE");
	}

	const results = [];
	const dirs = [bundleDir, path.join(bundleDir, "chunks")];
	for (const dir of dirs) {
		if (!fs.existsSync(dir)) continue;
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (!entry.isFile()) continue;
			if (!entry.name.endsWith(".js")) continue;
			if (SKIPPED_FILES.has(entry.name)) continue;
			results.push(toPosixRel(packageDir, path.join(dir, entry.name)));
		}
	}
	return results.sort();
}

function validateRules(rules) {
	const seenIds = new Set();
	for (const rule of rules) {
		if (!rule || typeof rule.id !== "string" || !rule.id) {
			throw new PatchError("存在缺少有效 id 的补丁规则", "INVALID_RULE");
		}
		if (seenIds.has(rule.id)) {
			throw new PatchError(`存在重复的补丁规则 id: ${rule.id}`, "DUPLICATE_RULE_ID");
		}
		seenIds.add(rule.id);

		if (rule.type !== "exact" && rule.type !== "regex") {
			throw new PatchError(`规则 ${rule.id} 的 type 必须为 "exact" 或 "regex"`, "INVALID_RULE");
		}
		if (rule.type === "exact") {
			if (typeof rule.from !== "string" || rule.from.length === 0) {
				throw new PatchError(`规则 ${rule.id} 的 from 必须为非空字符串`, "INVALID_RULE");
			}
		} else {
			if (!(rule.from instanceof RegExp) || !rule.from.global) {
				throw new PatchError(`正则规则 ${rule.id} 必须提供带 g 标志的 RegExp`, "INVALID_RULE");
			}
		}
		if (typeof rule.to !== "string") {
			throw new PatchError(`规则 ${rule.id} 的 to 必须为字符串`, "INVALID_RULE");
		}
	}
}

function normalizeExpectedRange(expectedCount) {
	if (expectedCount === undefined) return { min: 1, max: 1 };
	if (typeof expectedCount === "number") return { min: expectedCount, max: expectedCount };
	return {
		min: expectedCount.min ?? 1,
		max: expectedCount.max ?? Number.POSITIVE_INFINITY,
	};
}

function countExactMatches(haystack, needle) {
	let count = 0;
	let pos = 0;
	while ((pos = haystack.indexOf(needle, pos)) !== -1) {
		count++;
		pos += needle.length;
	}
	return count;
}

function countRegexMatches(haystack, regex) {
	const re = new RegExp(regex.source, regex.flags);
	let count = 0;
	let match;
	while ((match = re.exec(haystack)) !== null) {
		count++;
		if (match[0].length === 0) re.lastIndex++;
	}
	return count;
}

/**
 * Evaluate and apply rules in-memory over a Map<relPath, string>.
 * Ambiguous or missed rules never mutate files.
 */
export function evaluateRules(filesContentMap, rules) {
	validateRules(rules);

	const working = new Map(filesContentMap);
	const sortedFiles = Array.from(working.keys()).sort();
	const matched = [];
	const missed = [];
	const ambiguous = [];

	for (const rule of rules) {
		const { min, max } = normalizeExpectedRange(rule.expectedCount);
		const fileHits = [];
		let totalCount = 0;

		for (const relPath of sortedFiles) {
			const content = working.get(relPath);
			const count =
				rule.type === "exact"
					? countExactMatches(content, rule.from)
					: countRegexMatches(content, rule.from);
			if (count > 0) {
				totalCount += count;
				fileHits.push({ relPath, count });
			}
		}

		if (totalCount === 0) {
			missed.push({ id: rule.id, group: rule.group, expected: { min, max }, actual: 0 });
			continue;
		}
		if (totalCount < min || totalCount > max) {
			ambiguous.push({
				id: rule.id,
				group: rule.group,
				expected: { min, max },
				actual: totalCount,
				files: fileHits.map((h) => h.relPath),
			});
			continue;
		}

		for (const hit of fileHits) {
			const current = working.get(hit.relPath);
			const updated =
				rule.type === "exact"
					? current.split(rule.from).join(rule.to)
					: current.replace(new RegExp(rule.from.source, rule.from.flags), rule.to);
			working.set(hit.relPath, updated);
		}
		matched.push({
			id: rule.id,
			group: rule.group,
			count: totalCount,
			files: fileHits.map((h) => h.relPath),
		});
	}

	const modifiedFiles = [];
	for (const relPath of sortedFiles) {
		const before = filesContentMap.get(relPath);
		const after = working.get(relPath);
		if (before !== after) {
			modifiedFiles.push(relPath);
		}
	}

	return {
		workingFiles: working,
		modifiedFiles,
		matched,
		missed,
		ambiguous,
		totalRules: rules.length,
	};
}

function readTargetVersion(packageDir) {
	try {
		const pkg = JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8"));
		return typeof pkg.version === "string" ? pkg.version : "unknown";
	} catch {
		return "unknown";
	}
}

function readManifestIfExists(packageDir) {
	const manifestPath = path.join(packageDir, BACKUP_DIR_NAME, MANIFEST_FILE_NAME);
	if (!fs.existsSync(manifestPath)) return null;
	return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
}

function checkEsmSyntax(absFilePath) {
	const res = spawnSync(process.execPath, ["--check", absFilePath], {
		encoding: "utf8",
		windowsHide: true,
	});
	if (res.status !== 0) {
		return (res.stderr || res.stdout || "语法检查失败").trim();
	}
	return null;
}

/**
 * Read baseline original file contents, verifying existing backup state if present.
 */
function loadBaselineFiles(packageDir, bundleFiles, currentVersion, force) {
	const manifest = readManifestIfExists(packageDir);
	const backupFilesRoot = path.join(packageDir, BACKUP_DIR_NAME, "files");
	const baseline = new Map();
	let activeManifest = null;

	if (manifest && manifest.targetVersion === currentVersion) {
		activeManifest = manifest;
		for (const [relPath, hashes] of Object.entries(manifest.files || {})) {
			const targetAbs = fromPosixRel(packageDir, relPath);
			const backupAbs = fromPosixRel(backupFilesRoot, relPath);
			if (!fs.existsSync(backupAbs)) {
				throw new PatchError(`备份文件缺失: ${relPath}，无法安全重打补丁`, "BACKUP_CORRUPT");
			}
			const backupContent = fs.readFileSync(backupAbs, "utf8");
			if (sha256(backupContent) !== hashes.originalSha256) {
				throw new PatchError(`备份文件校验失败: ${relPath}`, "BACKUP_CORRUPT");
			}
			if (!force && fs.existsSync(targetAbs)) {
				const diskHash = sha256(fs.readFileSync(targetAbs, "utf8"));
				if (diskHash !== hashes.patchedSha256 && diskHash !== hashes.originalSha256) {
					throw new PatchError(
						`检测到文件已被外部修改 (${relPath})，请先执行 restore 或使用 --force 覆盖`,
						"TAMPERED_TARGET",
					);
				}
			}
			baseline.set(relPath, backupContent);
		}
	}

	for (const relPath of bundleFiles) {
		if (!baseline.has(relPath)) {
			baseline.set(relPath, fs.readFileSync(fromPosixRel(packageDir, relPath), "utf8"));
		}
	}

	return { baseline, previousManifest: activeManifest, staleManifest: manifest && !activeManifest ? manifest : null };
}

/**
 * Dry-run check of rules against packageDir (evaluates against clean upstream baseline if already patched).
 */
export function checkPatch({ packageDir, localePack, strict = false, force = false }) {
	const targetVersion = readTargetVersion(packageDir);
	const bundleFiles = collectBundleFiles(packageDir);
	const { baseline } = loadBaselineFiles(packageDir, bundleFiles, targetVersion, force);
	const evalResult = evaluateRules(baseline, localePack.rules);
	const ok = !strict || (evalResult.missed.length === 0 && evalResult.ambiguous.length === 0);

	return {
		ok,
		targetVersion,
		expectedVersion: localePack.targetVersion,
		versionMismatch: targetVersion !== localePack.targetVersion,
		locale: localePack.locale,
		totalRules: evalResult.totalRules,
		matchedCount: evalResult.matched.length,
		missedCount: evalResult.missed.length,
		ambiguousCount: evalResult.ambiguous.length,
		modifiedFiles: evalResult.modifiedFiles,
		matched: evalResult.matched,
		missed: evalResult.missed,
		ambiguous: evalResult.ambiguous,
	};
}

/**
 * Apply localization patch in-place with full backup, syntax validation, and automatic rollback on failure.
 */
export function applyPatch({
	packageDir,
	localePack,
	strict = false,
	dryRun = false,
	force = false,
	piZhVersion = "0.1.0",
}) {
	const targetVersion = readTargetVersion(packageDir);
	const bundleFiles = collectBundleFiles(packageDir);
	const { baseline, previousManifest, staleManifest } = loadBaselineFiles(
		packageDir,
		bundleFiles,
		targetVersion,
		force,
	);
	const evalResult = evaluateRules(baseline, localePack.rules);

	const report = {
		ok: true,
		dryRun,
		targetVersion,
		expectedVersion: localePack.targetVersion,
		versionMismatch: targetVersion !== localePack.targetVersion,
		locale: localePack.locale,
		totalRules: evalResult.totalRules,
		matchedCount: evalResult.matched.length,
		missedCount: evalResult.missed.length,
		ambiguousCount: evalResult.ambiguous.length,
		modifiedFiles: evalResult.modifiedFiles,
		missed: evalResult.missed,
		ambiguous: evalResult.ambiguous,
	};

	if (strict && (evalResult.missed.length > 0 || evalResult.ambiguous.length > 0)) {
		report.ok = false;
		throw new PatchError(
			`严格模式校验失败：${evalResult.missed.length} 条未命中，${evalResult.ambiguous.length} 条歧义跳过`,
			"STRICT_CHECK_FAILED",
			report,
		);
	}

	if (dryRun) {
		return report;
	}

	const backupDir = path.join(packageDir, BACKUP_DIR_NAME);
	const backupFilesRoot = path.join(backupDir, "files");

	// Clear stale backup from an older upstream version after `pi update`.
	if (staleManifest) {
		fs.rmSync(backupDir, { recursive: true, force: true });
	}

	const modifiedSet = new Set(evalResult.modifiedFiles);

	// If a previously patched file is no longer modified by the current rules, restore it to original.
	if (previousManifest) {
		for (const relPath of Object.keys(previousManifest.files || {})) {
			if (!modifiedSet.has(relPath)) {
				const orig = baseline.get(relPath);
				if (typeof orig === "string") {
					fs.writeFileSync(fromPosixRel(packageDir, relPath), orig, "utf8");
				}
				const staleBackupFile = fromPosixRel(backupFilesRoot, relPath);
				if (fs.existsSync(staleBackupFile)) {
					fs.rmSync(staleBackupFile, { force: true });
				}
			}
		}
	}

	if (evalResult.modifiedFiles.length === 0) {
		if (fs.existsSync(backupDir)) {
			fs.rmSync(backupDir, { recursive: true, force: true });
		}
		return report;
	}

	fs.mkdirSync(backupFilesRoot, { recursive: true });
	const manifestFiles = {};

	// Save original bytes first before touching any target file.
	for (const relPath of evalResult.modifiedFiles) {
		const originalContent = baseline.get(relPath);
		const patchedContent = evalResult.workingFiles.get(relPath);
		const backupAbs = fromPosixRel(backupFilesRoot, relPath);
		fs.mkdirSync(path.dirname(backupAbs), { recursive: true });
		if (!fs.existsSync(backupAbs)) {
			fs.writeFileSync(backupAbs, originalContent, "utf8");
		}
		manifestFiles[relPath] = {
			originalSha256: sha256(originalContent),
			patchedSha256: sha256(patchedContent),
		};
	}

	const writtenFiles = [];
	try {
		for (const relPath of evalResult.modifiedFiles) {
			const targetAbs = fromPosixRel(packageDir, relPath);
			fs.writeFileSync(targetAbs, evalResult.workingFiles.get(relPath), "utf8");
			writtenFiles.push(relPath);
		}

		for (const relPath of evalResult.modifiedFiles) {
			const syntaxErr = checkEsmSyntax(fromPosixRel(packageDir, relPath));
			if (syntaxErr) {
				throw new PatchError(
					`补丁后 JS 语法检查失败 (${relPath}): ${syntaxErr}`,
					"SYNTAX_CHECK_FAILED",
					report,
				);
			}
		}
	} catch (err) {
		// Roll back all written or previously tracked files to baseline originals immediately.
		const rollbackPaths = new Set(writtenFiles);
		if (previousManifest) {
			for (const relPath of Object.keys(previousManifest.files || {})) {
				rollbackPaths.add(relPath);
			}
		}
		for (const relPath of rollbackPaths) {
			const orig = baseline.get(relPath);
			if (typeof orig === "string") {
				fs.writeFileSync(fromPosixRel(packageDir, relPath), orig, "utf8");
			}
		}
		fs.rmSync(backupDir, { recursive: true, force: true });
		throw err;
	}

	const nextManifest = {
		schemaVersion: 1,
		piZhVersion,
		locale: localePack.locale,
		targetVersion,
		appliedAt: new Date().toISOString(),
		files: manifestFiles,
	};
	fs.writeFileSync(
		path.join(backupDir, MANIFEST_FILE_NAME),
		JSON.stringify(nextManifest, null, 2) + "\n",
		"utf8",
	);

	return report;
}

/**
 * Restore all patched files byte-for-byte from backup and remove .pi-zh-backup.
 */
export function restorePatch({ packageDir }) {
	const backupDir = path.join(packageDir, BACKUP_DIR_NAME);
	const manifest = readManifestIfExists(packageDir);
	if (!manifest) {
		return { restoredCount: 0, alreadyClean: true, restoredFiles: [] };
	}

	const backupFilesRoot = path.join(backupDir, "files");
	const entries = Object.entries(manifest.files || {});
	const restoredFiles = [];

	for (const [relPath, hashes] of entries) {
		const backupAbs = fromPosixRel(backupFilesRoot, relPath);
		const targetAbs = fromPosixRel(packageDir, relPath);
		if (!fs.existsSync(backupAbs)) {
			throw new PatchError(`备份文件缺失，无法恢复: ${relPath}`, "BACKUP_CORRUPT");
		}
		const originalBytes = fs.readFileSync(backupAbs);
		if (sha256(originalBytes) !== hashes.originalSha256) {
			throw new PatchError(`备份文件 SHA-256 校验失败: ${relPath}`, "BACKUP_CORRUPT");
		}
		fs.writeFileSync(targetAbs, originalBytes);
		const restoredHash = sha256(fs.readFileSync(targetAbs));
		if (restoredHash !== hashes.originalSha256) {
			throw new PatchError(`恢复后文件校验失败: ${relPath}`, "RESTORE_VERIFY_FAILED");
		}
		restoredFiles.push(relPath);
	}

	fs.rmSync(backupDir, { recursive: true, force: true });

	return {
		restoredCount: restoredFiles.length,
		alreadyClean: false,
		restoredFiles,
		targetVersion: manifest.targetVersion,
	};
}

/**
 * Inspect current patch status of an installed pi package.
 */
export function getPatchStatus({ packageDir, localePack }) {
	const targetVersion = readTargetVersion(packageDir);
	const manifest = readManifestIfExists(packageDir);

	if (!manifest) {
		return {
			patched: false,
			state: "unpatched",
			packageDir,
			targetVersion,
			expectedVersion: localePack?.targetVersion ?? null,
			trackedFiles: 0,
			driftedFiles: [],
		};
	}

	if (manifest.targetVersion !== targetVersion) {
		return {
			patched: false,
			state: "upstream-updated",
			packageDir,
			targetVersion,
			backupTargetVersion: manifest.targetVersion,
			expectedVersion: localePack?.targetVersion ?? null,
			piZhVersion: manifest.piZhVersion,
			locale: manifest.locale,
			appliedAt: manifest.appliedAt,
			trackedFiles: Object.keys(manifest.files || {}).length,
			driftedFiles: [],
		};
	}

	const driftedFiles = [];
	const entries = Object.entries(manifest.files || {});
	for (const [relPath, hashes] of entries) {
		const targetAbs = fromPosixRel(packageDir, relPath);
		if (!fs.existsSync(targetAbs)) {
			driftedFiles.push({ relPath, reason: "missing" });
			continue;
		}
		const diskHash = sha256(fs.readFileSync(targetAbs, "utf8"));
		if (diskHash !== hashes.patchedSha256) {
			driftedFiles.push({
				relPath,
				reason: diskHash === hashes.originalSha256 ? "reverted" : "modified",
			});
		}
	}

	return {
		patched: driftedFiles.length === 0,
		state: driftedFiles.length === 0 ? "patched" : "partial-or-modified",
		packageDir,
		targetVersion,
		expectedVersion: localePack?.targetVersion ?? null,
		piZhVersion: manifest.piZhVersion,
		locale: manifest.locale,
		appliedAt: manifest.appliedAt,
		trackedFiles: entries.length,
		driftedFiles,
	};
}
