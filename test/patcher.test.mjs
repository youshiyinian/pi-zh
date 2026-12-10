import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	applyPatch,
	checkPatch,
	evaluateRules,
	getPatchStatus,
	PatchError,
	restorePatch,
	sha256,
} from "../src/patcher.mjs";

function createTestBundle(initialFiles, version = "1.9.0") {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-zh-patcher-"));
	fs.mkdirSync(path.join(root, "dist", "bundle", "chunks"), { recursive: true });
	fs.writeFileSync(
		path.join(root, "package.json"),
		JSON.stringify({ name: "@earendil-works/pi-coding-agent", version, type: "module" }),
		"utf8",
	);
	fs.writeFileSync(path.join(root, "dist", "bundle", "cli.js"), "console.log('cli');\n", "utf8");
	for (const [relPath, content] of Object.entries(initialFiles)) {
		const abs = path.join(root, ...relPath.split("/"));
		fs.mkdirSync(path.dirname(abs), { recursive: true });
		fs.writeFileSync(abs, content, "utf8");
	}
	return root;
}

test("evaluateRules handles exact $ replacement safely and skips ambiguous matches", () => {
	const files = new Map([
		[
			"dist/bundle/chunks/chunk-A.js",
			'export const msg = `Use ${APP_NAME} $$ $1`; const dup = "Hello"; const dup2 = "Hello";',
		],
	]);
	const rules = [
		{
			id: "exact-dollar",
			group: "test",
			type: "exact",
			from: 'Use ${APP_NAME} $$ $1',
			to: '使用 ${APP_NAME} $$ $1 $&',
			expectedCount: 1,
		},
		{
			id: "ambiguous-rule",
			group: "test",
			type: "exact",
			from: '"Hello"',
			to: '"你好"',
			expectedCount: 1,
		},
		{
			id: "regex-rule",
			group: "test",
			type: "regex",
			from: /dup = "Hello"/g,
			to: 'dup = "已替换"',
			expectedCount: 1,
		},
	];

	const res = evaluateRules(files, rules);
	assert.equal(res.matched.length, 2);
	assert.equal(res.ambiguous.length, 1);
	assert.equal(res.ambiguous[0].id, "ambiguous-rule");
	const updated = res.workingFiles.get("dist/bundle/chunks/chunk-A.js");
	assert.ok(updated.includes('使用 ${APP_NAME} $$ $1 $&'));
	assert.ok(updated.includes('dup = "已替换"; const dup2 = "Hello";'));
});

test("applyPatch strict mode rejects missed/ambiguous rules without writing disk", () => {
	const root = createTestBundle({
		"dist/bundle/chunks/chunk-A.js": 'export const title = "Settings";\n',
	});
	try {
		const localePack = {
			locale: "zh-CN",
			targetVersion: "1.9.0",
			rules: [
				{
					id: "hit",
					group: "test",
					type: "exact",
					from: '"Settings"',
					to: '"设置"',
				},
				{
					id: "miss",
					group: "test",
					type: "exact",
					from: '"NonExistent"',
					to: '"不存在"',
				},
			],
		};

		const check = checkPatch({ packageDir: root, localePack, strict: true });
		assert.equal(check.ok, false);
		assert.equal(check.missedCount, 1);

		assert.throws(
			() => applyPatch({ packageDir: root, localePack, strict: true }),
			(err) => err instanceof PatchError && err.code === "STRICT_CHECK_FAILED",
		);
		const disk = fs.readFileSync(path.join(root, "dist/bundle/chunks/chunk-A.js"), "utf8");
		assert.equal(disk, 'export const title = "Settings";\n');
		assert.equal(fs.existsSync(path.join(root, ".pi-zh-backup")), false);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("applyPatch supports backup, idempotent re-apply, tampered guard, and byte-for-byte restore", () => {
	const original = 'export const a = "Open settings menu";\n';
	const root = createTestBundle({ "dist/bundle/chunks/chunk-A.js": original });
	const chunkPath = path.join(root, "dist/bundle/chunks/chunk-A.js");
	try {
		const localePack = {
			locale: "zh-CN",
			targetVersion: "1.9.0",
			rules: [
				{
					id: "settings-menu",
					group: "test",
					type: "exact",
					from: '"Open settings menu"',
					to: '"打开设置菜单"',
				},
			],
		};

		const first = applyPatch({ packageDir: root, localePack, strict: true });
		assert.equal(first.matchedCount, 1);
		assert.equal(first.modifiedFiles.length, 1);
		const patchedContent = fs.readFileSync(chunkPath, "utf8");
		assert.equal(patchedContent, 'export const a = "打开设置菜单";\n');

		const status1 = getPatchStatus({ packageDir: root, localePack });
		assert.equal(status1.patched, true);
		assert.equal(status1.state, "patched");

		// Second apply should be idempotent
		const second = applyPatch({ packageDir: root, localePack, strict: true });
		assert.equal(second.matchedCount, 1);
		assert.equal(fs.readFileSync(chunkPath, "utf8"), patchedContent);

		// External tampering blocks re-apply unless --force
		fs.writeFileSync(chunkPath, 'export const a = "tampered";\n', "utf8");
		assert.throws(
			() => applyPatch({ packageDir: root, localePack }),
			(err) => err instanceof PatchError && err.code === "TAMPERED_TARGET",
		);

		applyPatch({ packageDir: root, localePack, force: true, strict: true });
		assert.equal(fs.readFileSync(chunkPath, "utf8"), patchedContent);

		// Restore byte-for-byte
		const restored = restorePatch({ packageDir: root });
		assert.equal(restored.restoredCount, 1);
		assert.equal(sha256(fs.readFileSync(chunkPath, "utf8")), sha256(original));
		assert.equal(fs.existsSync(path.join(root, ".pi-zh-backup")), false);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("applyPatch rolls back automatically if modified file fails node --check", () => {
	const original = 'export const msg = "Hello";\n';
	const root = createTestBundle({ "dist/bundle/chunks/chunk-A.js": original });
	const chunkPath = path.join(root, "dist/bundle/chunks/chunk-A.js");
	try {
		const badPack = {
			locale: "zh-CN",
			targetVersion: "1.9.0",
			rules: [
				{
					id: "broken-js",
					group: "test",
					type: "exact",
					from: '"Hello"',
					to: '"Broken', // missing closing quote -> invalid JS syntax
				},
			],
		};

		assert.throws(
			() => applyPatch({ packageDir: root, localePack: badPack }),
			(err) => err instanceof PatchError && err.code === "SYNTAX_CHECK_FAILED",
		);
		assert.equal(fs.readFileSync(chunkPath, "utf8"), original);
		assert.equal(fs.existsSync(path.join(root, ".pi-zh-backup")), false);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
