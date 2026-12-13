import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { prepareRelease } from "../scripts/prepare-release.mjs";

function fixture(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-zh-release-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	fs.mkdirSync(path.join(root, "locales/zh-CN"), { recursive: true });
	const index = path.join(root, "locales/zh-CN/index.mjs");
	const readme = path.join(root, "README.md");
	fs.writeFileSync(index, 'targetVersion: "1.9.0",\n');
	fs.writeFileSync(readme, "> 当前规则基线为 **`v1.9.0`**\n历史版本 v1.9.0\n");
	return { root, index, readme };
}

test("prepareRelease advances the baseline numerically and is idempotent", (t) => {
	const { root, index, readme } = fixture(t);
	assert.equal(prepareRelease(root, "1.9.0", "1.10.0"), true);
	assert.equal(prepareRelease(root, "1.10.0", "1.10.0"), false);
	assert.equal(fs.readFileSync(index, "utf8"), 'targetVersion: "1.10.0",\n');
	assert.equal(fs.readFileSync(readme, "utf8"), "> 当前规则基线为 **`v1.10.0`**\n历史版本 v1.9.0\n");
});

test("prepareRelease refuses downgrades, prereleases and invalid versions", (t) => {
	const { root, index } = fixture(t);
	for (const version of ["1.8.99", "1.10.0-rc.1", "1.2", "v2.0.0", "2.0.0\n", "01.0.0", undefined]) {
		assert.throws(() => prepareRelease(root, "1.9.0", version), /稳定版本|拒绝降低/);
	}
	assert.equal(fs.readFileSync(index, "utf8"), 'targetVersion: "1.9.0",\n');
});

test("prepareRelease validates both files before writing", (t) => {
	const { root, index, readme } = fixture(t);
	fs.writeFileSync(readme, "missing version marker");
	assert.throws(() => prepareRelease(root, "1.9.0", "2.0.0"), /README.md/);
	assert.equal(fs.readFileSync(index, "utf8"), 'targetVersion: "1.9.0",\n');
});
