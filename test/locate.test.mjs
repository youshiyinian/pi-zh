import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { locatePiPackage, resolveFromCommandPath } from "../src/locate.mjs";

function createFakePiPackage(packageDir, version = "1.9.0") {
	fs.mkdirSync(path.join(packageDir, "dist", "bundle", "chunks"), { recursive: true });
	fs.writeFileSync(
		path.join(packageDir, "package.json"),
		JSON.stringify({ name: "@earendil-works/pi-coding-agent", version, type: "module" }),
		"utf8",
	);
	fs.writeFileSync(path.join(packageDir, "dist", "bundle", "cli.js"), "// cli\n", "utf8");
}

function makeTempDir(prefix) {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("locatePiPackage resolves managed releases-v1 layout via PI_CODING_AGENT_DIR", () => {
	const root = makeTempDir("pi-zh-locate-");
	try {
		const agentDir = path.join(root, ".pi", "agent");
		const installRoot = path.join(agentDir, "install");
		const pkgDir = path.join(
			installRoot,
			"releases",
			"1.9.0",
			"node_modules",
			"@earendil-works",
			"pi-coding-agent",
		);
		createFakePiPackage(pkgDir, "1.9.0");
		fs.mkdirSync(installRoot, { recursive: true });
		fs.writeFileSync(path.join(installRoot, "current-version"), "1.9.0\n", "utf8");

		const found = locatePiPackage({
			env: { PI_CODING_AGENT_DIR: agentDir },
			homedir: root,
			findCommandsOnPath: () => [],
			findNpmGlobalRoot: () => null,
		});
		assert.equal(found.packageDir, pkgDir);
		assert.equal(found.version, "1.9.0");
		assert.equal(found.source, "env-managed-install");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("locatePiPackage prefers active PATH pi over leftover default ~/.pi/agent install", () => {
	const root = makeTempDir("pi-zh-priority-");
	try {
		// Stale default managed install in homedir
		const defaultAgentDir = path.join(root, ".pi", "agent");
		const managedPkg = path.join(
			defaultAgentDir,
			"install",
			"releases",
			"1.8.0",
			"node_modules",
			"@earendil-works",
			"pi-coding-agent",
		);
		createFakePiPackage(managedPkg, "1.8.0");
		fs.mkdirSync(path.join(defaultAgentDir, "install"), { recursive: true });
		fs.writeFileSync(path.join(defaultAgentDir, "install", "current-version"), "1.8.0", "utf8");

		// Active npm shim on PATH
		const npmPrefix = path.join(root, "npm-prefix");
		const shimPkg = path.join(npmPrefix, "node_modules", "@earendil-works", "pi-coding-agent");
		createFakePiPackage(shimPkg, "1.9.0");
		fs.mkdirSync(npmPrefix, { recursive: true });
		const shimCmd = path.join(npmPrefix, "pi.cmd");
		fs.writeFileSync(shimCmd, "@echo off\n", "utf8");

		const found = locatePiPackage({
			env: {},
			homedir: root,
			findCommandsOnPath: () => [shimCmd],
			findNpmGlobalRoot: () => null,
		});
		assert.equal(found.packageDir, shimPkg);
		assert.equal(found.version, "1.9.0");
		assert.equal(found.source, "path-shim");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("resolveFromCommandPath handles POSIX symlink and locatePiPackage falls back to npm global root", () => {
	const root = makeTempDir("pi-zh-sym-");
	try {
		const globalRoot = path.join(root, "global-node-modules");
		const globalPkg = path.join(globalRoot, "@earendil-works", "pi-coding-agent");
		createFakePiPackage(globalPkg, "1.9.0");

		// Fallback to npm global root when PATH has no match
		const viaNpm = locatePiPackage({
			env: {},
			homedir: root,
			findCommandsOnPath: () => [],
			findNpmGlobalRoot: () => globalRoot,
		});
		assert.equal(viaNpm.packageDir, globalPkg);
		assert.equal(viaNpm.source, "npm-global");

		// Symlink resolution
		const binDir = path.join(root, "usr-bin");
		fs.mkdirSync(binDir, { recursive: true });
		const linkPath = path.join(binDir, "pi");
		const targetCli = path.join(globalPkg, "dist", "bundle", "cli.js");
		try {
			fs.symlinkSync(targetCli, linkPath);
		} catch {
			return; // Skip symlink check on unprivileged Windows hosts
		}
		const viaLink = resolveFromCommandPath(linkPath);
		assert.equal(viaLink?.packageDir, globalPkg);
		assert.equal(viaLink?.source, "path-realpath");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("locatePiPackage resolves --target for package dir, node_modules parent, and agent dir", () => {
	const root = makeTempDir("pi-zh-target-");
	try {
		const directPkg = path.join(root, "direct");
		createFakePiPackage(directPkg, "1.9.0");
		assert.equal(locatePiPackage({ target: directPkg }).source, "target-package");

		const prefixDir = path.join(root, "prefix");
		const nestedPkg = path.join(prefixDir, "node_modules", "@earendil-works", "pi-coding-agent");
		createFakePiPackage(nestedPkg, "1.9.0");
		const viaPrefix = locatePiPackage({ target: prefixDir });
		assert.equal(viaPrefix.packageDir, nestedPkg);
		assert.equal(viaPrefix.source, "target-node_modules");

		const agentDir = path.join(root, "agent");
		const managedPkg = path.join(
			agentDir,
			"install",
			"releases",
			"1.9.0",
			"node_modules",
			"@earendil-works",
			"pi-coding-agent",
		);
		createFakePiPackage(managedPkg, "1.9.0");
		fs.writeFileSync(path.join(agentDir, "install", "current-version"), "1.9.0", "utf8");
		const viaAgent = locatePiPackage({ target: agentDir });
		assert.equal(viaAgent.packageDir, managedPkg);
		assert.equal(viaAgent.source, "target-managed");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("locatePiPackage rejects empty or invalid --target", () => {
	const root = makeTempDir("pi-zh-missing-");
	try {
		assert.throws(() => locatePiPackage({ target: "" }), /非空目录路径/);
		assert.throws(
			() => locatePiPackage({ target: root }),
			/未找到有效的 @earendil-works\/pi-coding-agent 包/,
		);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
