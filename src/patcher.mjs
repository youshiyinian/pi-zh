import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const BACKUP_DIR_NAME = ".pi-zh-backup";
const MANIFEST_FILE_NAME = "manifest.json";
const SKIPPED_FILES = new Set(["cli.js", "codemode-worker.js", "image-resize-worker.js"]);

let atomicWriteCounter = 0;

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

/**
 * Validate that a manifest/bundle relative path stays strictly inside dist/bundle/.
 */
export function assertSafeRelativePath(relPath) {
	if (
		typeof relPath !== "string" ||
		relPath.length === 0 ||
		relPath.includes("\0") ||
		relPath.includes("\\") ||
		relPath.startsWith("/")
	) {
		throw new PatchError(`非法的补丁相对路径: ${String(relPath)}`, "UNSAFE_PATH");
	}
	const segments = relPath.split("/");
	if (segments.some((s) => s === "" || s === "." || s === "..")) {
		throw new PatchError(`非法的补丁相对路径: ${relPath}`, "UNSAFE_PATH");
	}
	if (!relPath.startsWith("dist/bundle/") || !relPath.endsWith(".js")) {
		throw new PatchError(`补丁路径超出 dist/bundle 范围: ${relPath}`, "UNSAFE_PATH");
	}
}

function safeResolveInside(rootDir, relPath, validateBundlePrefix = true) {
	if (validateBundlePrefix) {
		assertSafeRelativePath(relPath);
	}
	const resolvedRoot = path.resolve(rootDir);
	const resolvedTarget = path.resolve(resolvedRoot, ...relPath.split("/"));
	if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
		throw new PatchError(`路径越界: ${relPath}`, "UNSAFE_PATH");
	}
	return resolvedTarget;
}

/**
 * Ensure target path is not a symlink and its existing ancestor chain stays inside realRoot.
 */
function assertNotSymlinkOrEscape(rootDir, absPath) {
	const realRoot = fs.realpathSync(rootDir);
	const relFromRoot = path.relative(path.resolve(rootDir), path.resolve(absPath));
	if (!relFromRoot || relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) {
		throw new PatchError(`目标路径越出包目录: ${absPath}`, "UNSAFE_PATH");
	}

	let cur = path.resolve(rootDir);
	for (const seg of relFromRoot.split(path.sep)) {
		cur = path.join(cur, seg);
		if (fs.existsSync(cur)) {
			const stat = fs.lstatSync(cur);
			if (stat.isSymbolicLink()) {
				throw new PatchError(`拒绝通过符号链接或目录联接写入: ${cur}`, "UNSAFE_PATH");
			}
			const realCur = fs.realpathSync(cur);
			if (realCur !== realRoot && !realCur.startsWith(realRoot + path.sep)) {
				throw new PatchError(`实际路径越出包目录: ${cur}`, "UNSAFE_PATH");
			}
		}
	}
}

function writeFileAtomic(absPath, data) {
	const dir = path.dirname(absPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = path.join(
		dir,
		`${path.basename(absPath)}.pi-zh.tmp.${process.pid}.${atomicWriteCounter++}`,
	);
	try {
		fs.writeFileSync(tmpPath, data);
		fs.renameSync(tmpPath, absPath);
	} catch (err) {
		try {
			fs.rmSync(tmpPath, { force: true });
		} catch {
			// Ignore temp cleanup failures.
		}
		throw err;
	}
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
			const relPath = toPosixRel(packageDir, path.join(dir, entry.name));
			assertSafeRelativePath(relPath);
			results.push(relPath);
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
		if (match[0].length === 0) {
			const cp = haystack.codePointAt(re.lastIndex);
			re.lastIndex += cp !== undefined && cp > 0xffff ? 2 : 1;
		}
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

		if (totalCount < min || totalCount > max) {
			if (totalCount === 0) {
				missed.push({ id: rule.id, group: rule.group, expected: { min, max }, actual: 0 });
			} else {
				ambiguous.push({
					id: rule.id,
					group: rule.group,
					expected: { min, max },
					actual: totalCount,
					files: fileHits.map((h) => h.relPath),
				});
			}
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
	assertNotSymlinkOrEscape(packageDir, manifestPath);
	const raw = fs.readFileSync(manifestPath);
	return { parsed: JSON.parse(raw.toString("utf8")), raw };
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

function assertTargetUnchanged(targetAbs, relPath, hashes) {
	if (!fs.existsSync(targetAbs)) return;
	const diskHash = sha256(fs.readFileSync(targetAbs));
	if (diskHash !== hashes.patchedSha256 && diskHash !== hashes.originalSha256) {
		throw new PatchError(
			`检测到文件已被外部修改 (${relPath})，请先保存改动，确认需要覆盖时使用 --force`,
			"TAMPERED_TARGET",
		);
	}
}

/**
 * Read baseline original file contents (as Buffers + UTF-8 text), verifying existing backup state.
 */
function loadBaselineFiles(packageDir, bundleFiles, currentVersion, force) {
	const manifestInfo = readManifestIfExists(packageDir);
	const manifest = manifestInfo?.parsed ?? null;
	const backupFilesRoot = path.join(packageDir, BACKUP_DIR_NAME, "files");
	const baselineBytes = new Map();
	const baselineText = new Map();
	let activeManifest = null;

	if (manifest && manifest.targetVersion === currentVersion) {
		activeManifest = manifest;
		for (const [relPath, hashes] of Object.entries(manifest.files || {})) {
			const targetAbs = safeResolveInside(packageDir, relPath);
			const backupAbs = safeResolveInside(backupFilesRoot, relPath);
			assertNotSymlinkOrEscape(packageDir, targetAbs);
			assertNotSymlinkOrEscape(packageDir, backupAbs);

			if (!fs.existsSync(backupAbs)) {
				throw new PatchError(`备份文件缺失: ${relPath}，无法安全重打补丁`, "BACKUP_CORRUPT");
			}
			const backupBytes = fs.readFileSync(backupAbs);
			if (sha256(backupBytes) !== hashes.originalSha256) {
				throw new PatchError(`备份文件校验失败: ${relPath}`, "BACKUP_CORRUPT");
			}
			if (!force) assertTargetUnchanged(targetAbs, relPath, hashes);
			baselineBytes.set(relPath, backupBytes);
			baselineText.set(relPath, backupBytes.toString("utf8"));
		}
	}

	for (const relPath of bundleFiles) {
		if (!baselineBytes.has(relPath)) {
			const targetAbs = safeResolveInside(packageDir, relPath);
			assertNotSymlinkOrEscape(packageDir, targetAbs);
			const raw = fs.readFileSync(targetAbs);
			baselineBytes.set(relPath, raw);
			baselineText.set(relPath, raw.toString("utf8"));
		}
	}

	return {
		baselineBytes,
		baselineText,
		previousManifest: activeManifest,
		previousManifestRaw: activeManifest ? manifestInfo.raw : null,
		staleManifest: manifest && !activeManifest ? manifest : null,
	};
}

/**
 * Dry-run check of rules against packageDir (evaluates against clean upstream baseline if already patched).
 */
export function checkPatch({ packageDir, localePack, strict = false, force = false }) {
	const targetVersion = readTargetVersion(packageDir);
	const bundleFiles = collectBundleFiles(packageDir);
	const { baselineText } = loadBaselineFiles(packageDir, bundleFiles, targetVersion, force);
	const evalResult = evaluateRules(baselineText, localePack.rules);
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
 * Apply localization patch in-place with atomic writes, full backup, syntax validation, and rollback.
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
	const {
		baselineBytes,
		baselineText,
		previousManifest,
		previousManifestRaw,
		staleManifest,
	} = loadBaselineFiles(packageDir, bundleFiles, targetVersion, force);
	const evalResult = evaluateRules(baselineText, localePack.rules);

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
	const modifiedSet = new Set(evalResult.modifiedFiles);

	// If upstream upgraded and no rules matched the new version, preserve stale backup instead of wiping it.
	if (evalResult.modifiedFiles.length === 0 && !previousManifest) {
		return report;
	}

	const leavingPreviousFiles = [];
	if (previousManifest) {
		for (const relPath of Object.keys(previousManifest.files || {})) {
			if (!modifiedSet.has(relPath)) {
				leavingPreviousFiles.push(relPath);
			}
		}
	}

	// Snapshot current on-disk bytes for every file we are about to touch so rollback preserves pre-run state.
	const preRunSnapshots = new Map();
	for (const relPath of [...evalResult.modifiedFiles, ...leavingPreviousFiles]) {
		const targetAbs = safeResolveInside(packageDir, relPath);
		assertNotSymlinkOrEscape(packageDir, targetAbs);
		if (fs.existsSync(targetAbs)) {
			preRunSnapshots.set(relPath, fs.readFileSync(targetAbs));
		}
	}

	if (evalResult.modifiedFiles.length === 0) {
		// Only possible when previousManifest had files and new rules modify 0 files: restore and remove backup.
		const touchedFiles = new Set();
		try {
			for (const relPath of leavingPreviousFiles) {
				const targetAbs = safeResolveInside(packageDir, relPath);
				const origBytes = baselineBytes.get(relPath);
				if (origBytes) {
					touchedFiles.add(relPath);
					writeFileAtomic(targetAbs, origBytes);
				}
			}
		} catch (err) {
			for (const relPath of touchedFiles) {
				const snap = preRunSnapshots.get(relPath);
				if (snap) {
					try {
						writeFileAtomic(safeResolveInside(packageDir, relPath), snap);
					} catch {
						// Best effort rollback.
					}
				}
			}
			throw err;
		}
		fs.rmSync(backupDir, { recursive: true, force: true });
		return report;
	}

	// Keep the previous version's backup in place until the new patch passes validation.
	const stagingDir = staleManifest ? fs.mkdtempSync(`${backupDir}.tmp-`) : null;
	const nextBackup = stagingDir ? path.join(stagingDir, "new") : backupDir;
	const backupFilesRoot = path.join(nextBackup, "files");
	const manifestPath = path.join(nextBackup, MANIFEST_FILE_NAME);
	const manifestFiles = {};
	const preparedBackups = [];
	const touchedFiles = new Set();
	try {
		assertNotSymlinkOrEscape(packageDir, backupFilesRoot);
		fs.mkdirSync(backupFilesRoot, { recursive: true });
		for (const relPath of evalResult.modifiedFiles) {
			const originalBytes = baselineBytes.get(relPath);
			const originalHash = sha256(originalBytes);
			const backupAbs = safeResolveInside(backupFilesRoot, relPath);
			assertNotSymlinkOrEscape(packageDir, backupAbs);
			if (!fs.existsSync(backupAbs) || sha256(fs.readFileSync(backupAbs)) !== originalHash) {
				writeFileAtomic(backupAbs, originalBytes);
				preparedBackups.push(relPath);
			}
			manifestFiles[relPath] = {
				originalSha256: originalHash,
				patchedSha256: sha256(evalResult.workingFiles.get(relPath)),
			};
		}

		for (const relPath of leavingPreviousFiles) {
			const targetAbs = safeResolveInside(packageDir, relPath);
			const origBytes = baselineBytes.get(relPath);
			if (origBytes) {
				touchedFiles.add(relPath);
				writeFileAtomic(targetAbs, origBytes);
			}
		}

		for (const relPath of evalResult.modifiedFiles) {
			const targetAbs = safeResolveInside(packageDir, relPath);
			const patchedBytes = Buffer.from(evalResult.workingFiles.get(relPath), "utf8");
			touchedFiles.add(relPath);
			writeFileAtomic(targetAbs, patchedBytes);
		}

		for (const relPath of evalResult.modifiedFiles) {
			const syntaxErr = checkEsmSyntax(safeResolveInside(packageDir, relPath));
			if (syntaxErr) {
				report.ok = false;
				throw new PatchError(
					`补丁后 JS 语法检查失败 (${relPath}): ${syntaxErr}`,
					"SYNTAX_CHECK_FAILED",
					report,
				);
			}
		}

		const nextManifest = {
			schemaVersion: 1,
			piZhVersion,
			locale: localePack.locale,
			targetVersion,
			appliedAt: new Date().toISOString(),
			files: manifestFiles,
		};
		assertNotSymlinkOrEscape(packageDir, manifestPath);
		writeFileAtomic(
			manifestPath,
			Buffer.from(JSON.stringify(nextManifest, null, 2) + "\n", "utf8"),
		);
		if (stagingDir) {
			const oldBackup = path.join(stagingDir, "old");
			fs.renameSync(backupDir, oldBackup);
			try {
				fs.renameSync(nextBackup, backupDir);
			} catch (err) {
				fs.renameSync(oldBackup, backupDir);
				throw err;
			}
		}
	} catch (err) {
		let rollbackClean = true;
		for (const relPath of touchedFiles) {
			const snap = preRunSnapshots.get(relPath);
			if (snap) {
				try {
					writeFileAtomic(safeResolveInside(packageDir, relPath), snap);
				} catch {
					rollbackClean = false;
				}
			}
		}

		if (previousManifest && previousManifestRaw) {
			try {
				writeFileAtomic(manifestPath, previousManifestRaw);
				for (const relPath of preparedBackups) {
					if (!Object.hasOwn(previousManifest.files || {}, relPath)) {
						fs.rmSync(safeResolveInside(backupFilesRoot, relPath), { force: true });
					}
				}
			} catch {
				// Keep backupDir intact if manifest restoration fails.
			}
		} else if (rollbackClean && stagingDir) {
			if (!fs.existsSync(path.join(stagingDir, "old"))) {
				fs.rmSync(stagingDir, { recursive: true, force: true });
			}
		} else if (rollbackClean && touchedFiles.size > 0) {
			fs.rmSync(backupDir, { recursive: true, force: true });
		}
		throw err;
	}
	if (stagingDir) fs.rmSync(stagingDir, { recursive: true, force: true });

	// Clean up stale backup files for entries that left the rule set.
	for (const relPath of leavingPreviousFiles) {
		const staleBackupFile = safeResolveInside(backupFilesRoot, relPath);
		if (fs.existsSync(staleBackupFile)) {
			fs.rmSync(staleBackupFile, { force: true });
		}
	}

	return report;
}

/**
 * Restore all patched files byte-for-byte from backup and remove .pi-zh-backup.
 */
export function restorePatch({ packageDir, force = false }) {
	const backupDir = path.join(packageDir, BACKUP_DIR_NAME);
	const manifestInfo = readManifestIfExists(packageDir);
	if (!manifestInfo) {
		return { restoredCount: 0, alreadyClean: true, restoredFiles: [] };
	}

	const manifest = manifestInfo.parsed;
	const currentVersion = readTargetVersion(packageDir);
	if (!force && manifest.targetVersion && manifest.targetVersion !== currentVersion) {
		throw new PatchError(
			`检测到 Pi 已升级 (${manifest.targetVersion} -> ${currentVersion})，为避免将旧版文件写回新版目录已中止还原；如确需强行还原请加 --force`,
			"VERSION_MISMATCH",
		);
	}

	const backupFilesRoot = path.join(backupDir, "files");
	const entries = Object.entries(manifest.files || {});
	const validatedEntries = [];

	for (const [relPath, hashes] of entries) {
		const backupAbs = safeResolveInside(backupFilesRoot, relPath);
		const targetAbs = safeResolveInside(packageDir, relPath);
		assertNotSymlinkOrEscape(packageDir, backupAbs);
		assertNotSymlinkOrEscape(packageDir, targetAbs);

		if (!fs.existsSync(backupAbs)) {
			throw new PatchError(`备份文件缺失，无法恢复: ${relPath}`, "BACKUP_CORRUPT");
		}
		const originalBytes = fs.readFileSync(backupAbs);
		if (sha256(originalBytes) !== hashes.originalSha256) {
			throw new PatchError(`备份文件 SHA-256 校验失败: ${relPath}`, "BACKUP_CORRUPT");
		}
		if (!force) assertTargetUnchanged(targetAbs, relPath, hashes);
		validatedEntries.push({ relPath, targetAbs, originalBytes, expectedHash: hashes.originalSha256 });
	}

	const restoredFiles = [];
	for (const item of validatedEntries) {
		writeFileAtomic(item.targetAbs, item.originalBytes);
		const restoredHash = sha256(fs.readFileSync(item.targetAbs));
		if (restoredHash !== item.expectedHash) {
			throw new PatchError(`恢复后文件校验失败: ${item.relPath}`, "RESTORE_VERIFY_FAILED");
		}
		restoredFiles.push(item.relPath);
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
	const manifestInfo = readManifestIfExists(packageDir);
	const manifest = manifestInfo?.parsed ?? null;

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
		const targetAbs = safeResolveInside(packageDir, relPath);
		if (!fs.existsSync(targetAbs)) {
			driftedFiles.push({ relPath, reason: "missing" });
			continue;
		}
		const diskHash = sha256(fs.readFileSync(targetAbs));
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
