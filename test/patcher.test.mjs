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
		fs.writeFileSync(abs, content);
	}
	return root;
}

test("evaluateRules handles exact $ replacement, expectedCount:0, surrogate regexes, and ambiguous skips", () => {
	const files = new Map([
		[
			"dist/bundle/chunks/chunk-A.js",
			'export const msg = `Use ${APP_NAME} $$ $1`; const dup = "Hello"; const dup2 = "Hello"; const emoji = "\uD83D\uDE00";',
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
		{
			id: "zero-expected-ok",
			group: "test",
			type: "exact",
			from: '"Absent"',
			to: '"缺失"',
			expectedCount: 0,
		},
		{
			id: "unicode-zero-width",
			group: "test",
			type: "regex",
			from: /(?=not-found)/gu,
			to: "",
			expectedCount: 0,
		},
	];

	const res = evaluateRules(files, rules);
	assert.equal(res.matched.length, 4);
	assert.equal(res.missed.length, 0);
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
				{ id: "hit", group: "test", type: "exact", from: '"Settings"', to: '"设置"' },
				{ id: "miss", group: "test", type: "exact", from: '"NonExistent"', to: '"不存在"' },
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
		assert.equal(sha256(fs.readFileSync(chunkPath)), sha256(Buffer.from(original, "utf8")));
		assert.equal(fs.existsSync(path.join(root, ".pi-zh-backup")), false);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("applyPatch rolls back cleanly on first-run syntax error and preserves prior patch on re-apply syntax error", () => {
	const original = 'export const msg = "Hello";\n';
	const root = createTestBundle({ "dist/bundle/chunks/chunk-A.js": original });
	const chunkPath = path.join(root, "dist/bundle/chunks/chunk-A.js");
	try {
		const badPack = {
			locale: "zh-CN",
			targetVersion: "1.9.0",
			rules: [{ id: "broken-js", group: "test", type: "exact", from: '"Hello"', to: '"Broken' }],
		};

		// First apply syntax error -> restores original and removes backup
		assert.throws(
			() => applyPatch({ packageDir: root, localePack: badPack }),
			(err) =>
				err instanceof PatchError &&
				err.code === "SYNTAX_CHECK_FAILED" &&
				err.report?.ok === false,
		);
		assert.equal(fs.readFileSync(chunkPath, "utf8"), original);
		assert.equal(fs.existsSync(path.join(root, ".pi-zh-backup")), false);

		// Apply valid pack first
		const goodPack = {
			locale: "zh-CN",
			targetVersion: "1.9.0",
			rules: [{ id: "good-js", group: "test", type: "exact", from: '"Hello"', to: '"你好"' }],
		};
		applyPatch({ packageDir: root, localePack: goodPack, strict: true });
		assert.equal(fs.readFileSync(chunkPath, "utf8"), 'export const msg = "你好";\n');

		// Re-apply with broken pack -> preserves previous valid Chinese patch and manifest
		assert.throws(
			() => applyPatch({ packageDir: root, localePack: badPack }),
			(err) => err instanceof PatchError && err.code === "SYNTAX_CHECK_FAILED",
		);
		assert.equal(fs.readFileSync(chunkPath, "utf8"), 'export const msg = "你好";\n');
		assert.equal(getPatchStatus({ packageDir: root, localePack: goodPack }).patched, true);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("restorePatch refuses cross-version overwrite unless force is set and preserves stale backup on zero-hit apply", () => {
	const v1Original = 'export const msg = "Hello";\n';
	const root = createTestBundle({ "dist/bundle/chunks/chunk-A.js": v1Original }, "1.9.0");
	const chunkPath = path.join(root, "dist/bundle/chunks/chunk-A.js");
	try {
		const pack = {
			locale: "zh-CN",
			targetVersion: "1.9.0",
			rules: [{ id: "hello", group: "test", type: "exact", from: '"Hello"', to: '"你好"' }],
		};
		applyPatch({ packageDir: root, localePack: pack, strict: true });

		// Simulate upstream upgrade to 1.9.1 with different content while old .pi-zh-backup remains
		fs.writeFileSync(
			path.join(root, "package.json"),
			JSON.stringify({ name: "@earendil-works/pi-coding-agent", version: "1.9.1", type: "module" }),
			"utf8",
		);
		const v2Original = 'export const msg = "Greetings";\n';
		fs.writeFileSync(chunkPath, v2Original, "utf8");

		assert.equal(getPatchStatus({ packageDir: root, localePack: pack }).state, "upstream-updated");

		// Zero-hit apply on 1.9.1 should not delete the stale backup prematurely
		const zeroApply = applyPatch({ packageDir: root, localePack: pack });
		assert.equal(zeroApply.matchedCount, 0);
		assert.equal(fs.existsSync(path.join(root, ".pi-zh-backup", "manifest.json")), true);

		// Cross-version restore refuses by default
		assert.throws(
			() => restorePatch({ packageDir: root }),
			(err) => err instanceof PatchError && err.code === "VERSION_MISMATCH",
		);
		assert.equal(fs.readFileSync(chunkPath, "utf8"), v2Original);

		// Force restore succeeds if explicitly requested
		const forced = restorePatch({ packageDir: root, force: true });
		assert.equal(forced.restoredCount, 1);
		assert.equal(fs.readFileSync(chunkPath, "utf8"), v1Original);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("restore checks all targets for external edits before writing and supports explicit force", () => {
	const first = "dist/bundle/chunks/a.js";
	const second = "dist/bundle/chunks/b.js";
	const original = 'export const msg = "Hello";\n';
	const root = createTestBundle({ [first]: original, [second]: original });
	const localePack = {
		locale: "zh-CN",
		targetVersion: "1.9.0",
		rules: [{ id: "hello", type: "exact", from: '"Hello"', to: '"你好"', expectedCount: 2 }],
	};
	try {
		applyPatch({ packageDir: root, localePack, strict: true });
		const edited = 'export const msg = "Edited";\n';
		fs.writeFileSync(path.join(root, second), edited);
		assert.throws(
			() => restorePatch({ packageDir: root }),
			(err) => err.code === "TAMPERED_TARGET",
		);
		assert.match(fs.readFileSync(path.join(root, first), "utf8"), /你好/);
		assert.equal(fs.readFileSync(path.join(root, second), "utf8"), edited);
		assert.equal(restorePatch({ packageDir: root, force: true }).restoredCount, 2);
		assert.equal(fs.readFileSync(path.join(root, second), "utf8"), original);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("failed upgrade preserves the old backup until a new patch succeeds", () => {
	const file = "dist/bundle/chunks/a.js";
	const original = 'export const msg = "Hello";\n';
	const upgraded = 'export const msg = "Welcome";\n';
	const root = createTestBundle({ [file]: original });
	const backup = path.join(root, ".pi-zh-backup");
	const localePack = {
		locale: "zh-CN",
		targetVersion: "1.9.0",
		rules: [{ id: "hello", type: "exact", from: '"Hello"', to: '"你好"' }],
	};
	try {
		applyPatch({ packageDir: root, localePack, strict: true });
		const manifest = fs.readFileSync(path.join(backup, "manifest.json"));
		fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "1.10.0", type: "module" }));
		fs.writeFileSync(path.join(root, file), upgraded);
		localePack.rules[0].from = '"Welcome"';
		localePack.rules[0].to = '"Broken';
		assert.throws(
			() => applyPatch({ packageDir: root, localePack, strict: true }),
			(err) => err.code === "SYNTAX_CHECK_FAILED",
		);
		assert.equal(fs.readFileSync(path.join(root, file), "utf8"), upgraded);
		assert.deepEqual(fs.readFileSync(path.join(backup, "manifest.json")), manifest);
		assert.equal(fs.readFileSync(path.join(backup, "files", file), "utf8"), original);

		localePack.rules[0].to = '"欢迎"';
		applyPatch({ packageDir: root, localePack, strict: true });
		assert.equal(getPatchStatus({ packageDir: root, localePack }).state, "patched");
		restorePatch({ packageDir: root });
		assert.equal(fs.readFileSync(path.join(root, file), "utf8"), upgraded);
		assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith(".pi-zh")), []);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test("restorePatch and applyPatch reject manifest path traversal", () => {
	const original = 'export const msg = "Hello";\n';
	const root = createTestBundle({ "dist/bundle/chunks/chunk-A.js": original }, "1.9.0");
	try {
		const backupDir = path.join(root, ".pi-zh-backup", "files");
		fs.mkdirSync(backupDir, { recursive: true });
		const maliciousManifest = {
			schemaVersion: 1,
			piZhVersion: "0.1.0",
			locale: "zh-CN",
			targetVersion: "1.9.0",
			appliedAt: new Date().toISOString(),
			files: {
				"../../escaped.js": {
					originalSha256: sha256(Buffer.from("x")),
					patchedSha256: sha256(Buffer.from("x")),
				},
			},
		};
		fs.writeFileSync(
			path.join(root, ".pi-zh-backup", "manifest.json"),
			JSON.stringify(maliciousManifest),
			"utf8",
		);

		assert.throws(
			() => restorePatch({ packageDir: root }),
			(err) => err instanceof PatchError && err.code === "UNSAFE_PATH",
		);
		assert.throws(
			() =>
				applyPatch({
					packageDir: root,
					localePack: { locale: "zh-CN", targetVersion: "1.9.0", rules: [] },
				}),
			(err) => err instanceof PatchError && err.code === "UNSAFE_PATH",
		);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
