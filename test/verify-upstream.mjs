import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import localeZhCn from "../locales/zh-CN/index.mjs";
import {
	applyPatch,
	checkPatch,
	collectBundleFiles,
	getPatchStatus,
	restorePatch,
	sha256,
} from "../src/patcher.mjs";
import { downloadNpmPackage } from "../src/upstream.mjs";

const targetVersion = process.env.PI_ZH_TEST_VERSION || localeZhCn.targetVersion;
console.log(`Downloading @earendil-works/pi-coding-agent@${targetVersion} for E2E verification...`);

const pkg = await downloadNpmPackage(targetVersion);
const isolatedAgentDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-zh-smoke-agent-"));

try {
	const metadata = JSON.parse(fs.readFileSync(path.join(pkg.packageDir, "package.json"), "utf8"));
	assert.equal(metadata.name, localeZhCn.targetPackage);
	assert.equal(metadata.version, pkg.version);
	if (!process.env.PI_ZH_TEST_VERSION) assert.equal(pkg.version, localeZhCn.targetVersion);
	const allBundleFiles = collectBundleFiles(pkg.packageDir);
	const originalHashes = new Map(
		allBundleFiles.map((relPath) => [
			relPath,
			sha256(fs.readFileSync(path.join(pkg.packageDir, ...relPath.split("/")))),
		]),
	);

	// 1. Strict compatibility check
	const checkReport = checkPatch({
		packageDir: pkg.packageDir,
		localePack: localeZhCn,
		strict: true,
	});
	const details = [
		`规则命中 ${checkReport.matchedCount}/${checkReport.totalRules}`,
		...checkReport.missed.map(({ id }) => `- 未命中 \`${id}\``),
		...checkReport.ambiguous.map(({ id, actual }) => `- 歧义 \`${id}\`（命中 ${actual} 次）`),
	].join("\n");
	console.log(details);
	if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${details}\n`);
	if (process.env.GITHUB_OUTPUT) {
		fs.appendFileSync(process.env.GITHUB_OUTPUT, `report=${encodeURIComponent(details.slice(0, 4000))}\n`);
	}
	assert.equal(checkReport.ok, true, "strict check should pass");
	assert.equal(checkReport.missedCount, 0, "expected 0 missed rules");
	assert.equal(checkReport.ambiguousCount, 0, "expected 0 ambiguous rules");
	console.log(
		`[1/5] checkPatch passed: ${checkReport.matchedCount}/${checkReport.totalRules} rules matched.`,
	);

	// 2. Apply patch in strict mode (includes node --check on all modified files)
	const applyReport1 = applyPatch({
		packageDir: pkg.packageDir,
		localePack: localeZhCn,
		strict: true,
	});
	assert.equal(applyReport1.ok, true);
	assert.ok(applyReport1.modifiedFiles.length > 0, "expected at least 1 modified file");
	console.log(
		`[2/5] applyPatch passed: ${applyReport1.modifiedFiles.length} file(s) patched and syntax-verified.`,
	);

	// 3. Status & idempotent re-apply
	const status = getPatchStatus({
		packageDir: pkg.packageDir,
		localePack: localeZhCn,
	});
	assert.equal(status.patched, true);
	assert.equal(status.state, "patched");

	const patchedHashes1 = new Map(
		applyReport1.modifiedFiles.map((relPath) => [
			relPath,
			sha256(fs.readFileSync(path.join(pkg.packageDir, ...relPath.split("/")))),
		]),
	);

	const applyReport2 = applyPatch({
		packageDir: pkg.packageDir,
		localePack: localeZhCn,
		strict: true,
	});
	assert.equal(applyReport2.matchedCount, applyReport1.matchedCount);
	for (const relPath of applyReport2.modifiedFiles) {
		const hash2 = sha256(fs.readFileSync(path.join(pkg.packageDir, ...relPath.split("/"))));
		assert.equal(hash2, patchedHashes1.get(relPath), `re-apply must be idempotent for ${relPath}`);
	}
	console.log("[3/5] status & idempotent re-apply passed.");

	// 4. Smoke test patched `pi --help`
	const cliPath = path.join(pkg.packageDir, "dist", "bundle", "cli.js");
	const helpRes = spawnSync(process.execPath, [cliPath, "--help"], {
		encoding: "utf8",
		windowsHide: true,
		env: {
			...process.env,
			PI_CODING_AGENT_DIR: isolatedAgentDir,
			PI_OFFLINE: "1",
		},
	});
	assert.equal(helpRes.status, 0, `pi --help failed: ${helpRes.stderr}`);
	for (const expected of ["用法:", "命令:", "选项:", "--model", "--thinking", "内置工具名称:"]) {
		assert.ok(helpRes.stdout.includes(expected), `pi --help output missing "${expected}"`);
	}
	assert.match(helpRes.stdout, /^\s*OPENAI_API_KEY\s+- OpenAI GPT API 密钥/m);
	assert.match(helpRes.stdout, /^\s*AWS_REGION\s+- Amazon Bedrock 使用的 AWS 区域/m);
	const envSection = helpRes.stdout.split("环境变量:")[1]?.split("内置工具名称:")[0];
	assert.ok(envSection, "pi --help should include environment variables");
	for (const row of envSection.split(/\r?\n/)) {
		if (/^\s*[A-Z][A-Z0-9_]+\s+- /.test(row)) {
			assert.match(row, /\p{Script=Han}/u, `Untranslated environment variable: ${row}`);
		}
	}
	console.log("[4/5] patched `pi --help` smoke test passed with Chinese output.");

	// 5. Byte-for-byte restore
	const restoreReport = restorePatch({ packageDir: pkg.packageDir });
	assert.equal(restoreReport.restoredCount, applyReport1.modifiedFiles.length);
	assert.equal(fs.existsSync(path.join(pkg.packageDir, ".pi-zh-backup")), false);
	for (const relPath of allBundleFiles) {
		const restoredHash = sha256(fs.readFileSync(path.join(pkg.packageDir, ...relPath.split("/"))));
		assert.equal(
			restoredHash,
			originalHashes.get(relPath),
			`restored file ${relPath} does not match original SHA-256`,
		);
	}
	console.log("[5/5] byte-for-byte restore & backup cleanup passed.");
} finally {
	pkg.cleanup();
	fs.rmSync(isolatedAgentDir, { recursive: true, force: true });
}
