import fs from "node:fs";
import path from "node:path";
import locale from "../locales/zh-CN/index.mjs";

function versionParts(version) {
	if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
		throw new Error(`只支持稳定版本 ${JSON.stringify(version)}`);
	}
	return version.split(".").map(BigInt);
}

export function prepareRelease(root, current, candidate) {
	const previous = versionParts(current);
	const next = versionParts(candidate);
	const change = next.findIndex((part, index) => part !== previous[index]);
	if (change === -1) return false;
	if (next[change] < previous[change]) throw new Error(`拒绝降低适配版本 ${current} -> ${candidate}`);

	const edits = [
		["locales/zh-CN/index.mjs", `targetVersion: "${current}"`, `targetVersion: "${candidate}"`],
		["README.md", `当前规则基线为 **\`v${current}\`**`, `当前规则基线为 **\`v${candidate}\`**`],
	].map(([file, before, after]) => {
		const filename = path.join(root, file);
		const text = fs.readFileSync(filename, "utf8");
		if (text.split(before).length !== 2) throw new Error(`${file} 中无法唯一定位版本号`);
		return [filename, text.replace(before, after)];
	});
	for (const [filename, text] of edits) fs.writeFileSync(filename, text);
	return true;
}

if (import.meta.main) {
	let version = process.argv[2];
	if (version === "latest") {
		const url = `https://registry.npmjs.org/${encodeURIComponent(locale.targetPackage)}/latest`;
		const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
		if (!response.ok) throw new Error(`npm metadata HTTP ${response.status}`);
		const metadata = await response.json();
		if (metadata.name !== locale.targetPackage) throw new Error("npm 包名不匹配");
		version = metadata.version;
	}
	const updated = prepareRelease(process.cwd(), locale.targetVersion, version);
	console.log(`Pi ${locale.targetVersion} -> ${version} (${updated ? "updated" : "unchanged"})`);
	if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
	if (process.env.GITHUB_STEP_SUMMARY) {
		fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Pi 兼容性巡检\n\n原基线 ${locale.targetVersion}，检测版本 ${version}\n\n`);
	}
}
