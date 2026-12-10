import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { locatePiPackage } from "../src/locate.mjs";

function createFakePiPackage(packageDir, version = "1.9.0") {
	fs.mkdirSync(path.join(packageDir, "dist", "bundle", "chunks"), { recursive: true });
	fs.writeFileSync(
		path.join(packageDir, "package.json"),
		JSON.stringify({ name: "@earendil-works/pi-coding-agent", version }),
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
			env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
			homedir: root,
		});
		assert.equal(found.packageDir, pkgDir);
		assert.equal(found.version, "1.9.0");
		assert.equal(found.source, "managed-install");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("locatePiPackage resolves --target for package dir, node_modules parent, and agent dir", () => {
	const root = makeTempDir("pi-zh-target-");
	try {
		// 1. Direct package directory
		const directPkg = path.join(root, "direct");
		createFakePiPackage(directPkg, "1.9.0");
		assert.equal(locatePiPackage({ target: directPkg }).source, "target-package");

		// 2. Parent directory containing node_modules/@earendil-works/pi-coding-agent
		const prefixDir = path.join(root, "prefix");
		const nestedPkg = path.join(prefixDir, "node_modules", "@earendil-works", "pi-coding-agent");
		createFakePiPackage(nestedPkg, "1.9.0");
		const viaPrefix = locatePiPackage({ target: prefixDir });
		assert.equal(viaPrefix.packageDir, nestedPkg);
		assert.equal(viaPrefix.source, "target-node_modules");

		// 3. Managed agent directory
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

test("locatePiPackage throws clear error when explicit --target is invalid", () => {
	const root = makeTempDir("pi-zh-missing-");
	try {
		assert.throws(
			() => locatePiPackage({ target: root }),
			/未找到有效的 @earendil-works\/pi-coding-agent 包/,
		);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
