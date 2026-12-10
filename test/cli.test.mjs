import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_ENTRY = path.resolve(__dirname, "..", "bin", "pi-zh.mjs");

function runCliProc(args) {
	return spawnSync(process.execPath, [CLI_ENTRY, ...args], {
		encoding: "utf8",
		windowsHide: true,
	});
}

test("CLI rejects invalid per-command options and empty --target= cleanly", () => {
	const r1 = runCliProc(["restore", "--dry-run"]);
	assert.equal(r1.status, 1);
	assert.match(r1.stderr, /不支持选项 --dry-run/);

	const r2 = runCliProc(["apply", "--target="]);
	assert.equal(r2.status, 1);
	assert.match(r2.stderr, /--target/);

	const r3 = runCliProc(["check", "--target", ".", "--npm", "latest"]);
	assert.equal(r3.status, 1);
	assert.match(r3.stderr, /不能同时使用/);
});

test("CLI --json always returns ok:false on parse errors and syntax-check failures", () => {
	const parseErr = runCliProc(["apply", "--unknown-flag", "--json"]);
	assert.equal(parseErr.status, 1);
	const parsed1 = JSON.parse(parseErr.stdout);
	assert.equal(parsed1.ok, false);
	assert.equal(parsed1.code, "CLI_ERROR");

	// Trigger strict failure with --json against a minimal fake bundle
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-zh-cli-json-"));
	try {
		fs.mkdirSync(path.join(root, "dist", "bundle", "chunks"), { recursive: true });
		fs.writeFileSync(
			path.join(root, "package.json"),
			JSON.stringify({ name: "@earendil-works/pi-coding-agent", version: "1.9.0", type: "module" }),
			"utf8",
		);
		fs.writeFileSync(path.join(root, "dist", "bundle", "chunks", "chunk-X.js"), "export const x = 1;\n");

		const strictFail = runCliProc(["apply", "--target", root, "--strict", "--json"]);
		assert.equal(strictFail.status, 1);
		const parsed2 = JSON.parse(strictFail.stdout);
		assert.equal(parsed2.ok, false);
		assert.equal(parsed2.code, "STRICT_CHECK_FAILED");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
