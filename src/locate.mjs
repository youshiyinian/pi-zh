import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TARGET_PACKAGE_NAME = "@earendil-works/pi-coding-agent";
const VALID_VERSION_SEGMENT = /^[0-9A-Za-z._+-]+$/;

function readJsonIfExists(filePath) {
	try {
		if (!fs.existsSync(filePath)) return null;
		return JSON.parse(fs.readFileSync(filePath, "utf8"));
	} catch {
		return null;
	}
}

/**
 * Validate that a directory is an installed @earendil-works/pi-coding-agent package
 * containing a dist/bundle directory.
 */
export function validatePiPackageDir(dir) {
	if (!dir) return null;
	const resolved = path.resolve(dir);
	const pkg = readJsonIfExists(path.join(resolved, "package.json"));
	if (!pkg || pkg.name !== TARGET_PACKAGE_NAME) return null;
	const bundleDir = path.join(resolved, "dist", "bundle");
	if (!fs.existsSync(bundleDir) || !fs.statSync(bundleDir).isDirectory()) return null;
	return {
		packageDir: resolved,
		version: typeof pkg.version === "string" ? pkg.version : "unknown",
	};
}

/**
 * Resolve an official pi managed install (releases-v1 layout) from an agent directory.
 */
export function resolveManagedInstall(agentDir) {
	if (!agentDir) return null;
	const currentFile = path.join(agentDir, "install", "current-version");
	if (!fs.existsSync(currentFile)) return null;
	const version = fs.readFileSync(currentFile, "utf8").trim();
	if (!version || version === "." || version === ".." || !VALID_VERSION_SEGMENT.test(version)) {
		return null;
	}
	const candidate = path.join(
		agentDir,
		"install",
		"releases",
		version,
		"node_modules",
		"@earendil-works",
		"pi-coding-agent",
	);
	return validatePiPackageDir(candidate);
}

function tryResolveExplicitTarget(target) {
	const resolved = path.resolve(target);
	const direct = validatePiPackageDir(resolved);
	if (direct) return { ...direct, source: "target-package" };

	const nestedNodeModules = validatePiPackageDir(
		path.join(resolved, "node_modules", "@earendil-works", "pi-coding-agent"),
	);
	if (nestedNodeModules) return { ...nestedNodeModules, source: "target-node_modules" };

	const managed = resolveManagedInstall(resolved);
	if (managed) return { ...managed, source: "target-managed" };

	throw new Error(
		`在指定目录 "${resolved}" 下未找到有效的 ${TARGET_PACKAGE_NAME} 包（缺少 package.json 或 dist/bundle）。`,
	);
}

function defaultFindCommandsOnPath(commandName, platform = process.platform) {
	const tool = platform === "win32" ? "where.exe" : "which";
	const args = platform === "win32" ? [commandName] : ["-a", commandName];
	const res = spawnSync(tool, args, { encoding: "utf8", windowsHide: true });
	if (res.status !== 0 || !res.stdout) return [];
	return res.stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
}

export function resolveFromCommandPath(cmdPath) {
	const absCmd = path.resolve(cmdPath);
	const binDir = path.dirname(absCmd);
	if (path.basename(binDir).toLowerCase() === "bin") {
		const agentDir = path.dirname(binDir);
		const managed = resolveManagedInstall(agentDir);
		if (managed) return { ...managed, source: "path-managed" };
	}

	// Windows npm shims live directly in the npm prefix alongside node_modules/.
	const shimPkg = validatePiPackageDir(
		path.join(binDir, "node_modules", "@earendil-works", "pi-coding-agent"),
	);
	if (shimPkg) return { ...shimPkg, source: "path-shim" };

	try {
		let cur = path.dirname(fs.realpathSync(absCmd));
		for (let i = 0; i < 6; i++) {
			const hit = validatePiPackageDir(cur);
			if (hit) return { ...hit, source: "path-realpath" };
			const parent = path.dirname(cur);
			if (parent === cur) break;
			cur = parent;
		}
	} catch {
		// Ignore broken symlinks or unreadable paths.
	}

	return null;
}

function defaultFindNpmGlobalRoot(platform = process.platform) {
	const npmCmd = platform === "win32" ? "npm.cmd" : "npm";
	const res = spawnSync(npmCmd, ["root", "-g"], {
		encoding: "utf8",
		windowsHide: true,
		shell: platform === "win32",
	});
	if (res.status !== 0 || !res.stdout) return null;
	return res.stdout.trim() || null;
}

/**
 * Locate the installed @earendil-works/pi-coding-agent package directory.
 * Discovery order:
 * 1. Explicit `target`
 * 2. Explicit `env.PI_CODING_AGENT_DIR` managed install
 * 3. Active `pi` on PATH (managed launcher, Windows shim, or POSIX symlink)
 * 4. Default `~/.pi/agent` managed install
 * 5. Global `npm root -g`
 */
export function locatePiPackage(options = {}) {
	const {
		target,
		env = process.env,
		homedir = os.homedir(),
		findCommandsOnPath = defaultFindCommandsOnPath,
		findNpmGlobalRoot = defaultFindNpmGlobalRoot,
	} = options;

	if (target !== undefined) {
		if (!target) {
			throw new Error("--target 需要提供非空目录路径。");
		}
		return tryResolveExplicitTarget(target);
	}

	if (env.PI_CODING_AGENT_DIR) {
		const envManaged = resolveManagedInstall(path.resolve(env.PI_CODING_AGENT_DIR));
		if (envManaged) {
			return { ...envManaged, source: "env-managed-install" };
		}
	}

	for (const cmdPath of findCommandsOnPath("pi")) {
		const hit = resolveFromCommandPath(cmdPath);
		if (hit) return hit;
	}

	const defaultManaged = resolveManagedInstall(path.join(homedir, ".pi", "agent"));
	if (defaultManaged) {
		return { ...defaultManaged, source: "managed-install" };
	}

	const npmRoot = findNpmGlobalRoot();
	if (npmRoot) {
		const globalPkg = validatePiPackageDir(
			path.join(npmRoot, "@earendil-works", "pi-coding-agent"),
		);
		if (globalPkg) return { ...globalPkg, source: "npm-global" };
	}

	throw new Error(
		`未找到已安装的 ${TARGET_PACKAGE_NAME}。请确认已安装 pi，或使用 --target <路径> 手动指定安装目录。`,
	);
}
