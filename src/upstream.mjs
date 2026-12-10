import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

const TARGET_PACKAGE = "@earendil-works/pi-coding-agent";

function parseOctal(buf, start, end) {
	const raw = buf.subarray(start, end).toString("utf8").replace(/\0.*$/, "").trim();
	if (!raw) return 0;
	if (!/^[0-7]+$/.test(raw)) {
		throw new Error(`Tarball header contains invalid octal size: ${raw}`);
	}
	return Number.parseInt(raw, 8);
}

function readCString(buf, start, end) {
	const slice = buf.subarray(start, end);
	const zero = slice.indexOf(0);
	return (zero === -1 ? slice : slice.subarray(0, zero)).toString("utf8");
}

function parsePaxRecords(buf) {
	const records = {};
	let offset = 0;
	while (offset < buf.length) {
		const spaceIdx = buf.indexOf(0x20, offset);
		if (spaceIdx === -1) break;
		const lenStr = buf.subarray(offset, spaceIdx).toString("utf8");
		const recordLen = Number.parseInt(lenStr, 10);
		if (!Number.isFinite(recordLen) || recordLen <= 0 || offset + recordLen > buf.length) {
			break;
		}
		const record = buf.subarray(spaceIdx + 1, offset + recordLen - 1).toString("utf8");
		const eqIdx = record.indexOf("=");
		if (eqIdx !== -1) {
			records[record.slice(0, eqIdx)] = record.slice(eqIdx + 1);
		}
		offset += recordLen;
	}
	return records;
}

function safeJoinInside(rootDir, relativeTarPath) {
	const cleaned = relativeTarPath.replace(/\\/g, "/").replace(/^\/+/, "");
	const segments = cleaned.split("/").filter((s) => s && s !== ".");
	if (segments.some((s) => s === "..")) {
		throw new Error(`Tarball contains unsafe path traversal: ${relativeTarPath}`);
	}
	const resolvedRoot = path.resolve(rootDir);
	const resolvedTarget = path.resolve(resolvedRoot, ...segments);
	if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
		throw new Error(`Tarball entry escapes target directory: ${relativeTarPath}`);
	}
	return resolvedTarget;
}

function resolveEffectiveSize(headerSize, paxSizeStr, entryLabel) {
	if (paxSizeStr === undefined) return headerSize;
	if (!/^\d+$/.test(paxSizeStr)) {
		throw new Error(`Tarball PAX size is invalid for ${entryLabel}: ${paxSizeStr}`);
	}
	const parsed = Number(paxSizeStr);
	if (!Number.isSafeInteger(parsed) || parsed < 0) {
		throw new Error(`Tarball PAX size out of range for ${entryLabel}: ${paxSizeStr}`);
	}
	return parsed;
}

/**
 * Extract a decompressed tar Buffer into destDir.
 * Supports ustar prefix, GNU LongName ('L'), PAX extended headers ('x'/'g' incl. size), and truncation checks.
 */
export function extractTarBuffer(tarBuffer, destDir) {
	let offset = 0;
	let gnuLongName = null;
	let paxGlobal = {};
	let paxNext = {};

	while (offset + 512 <= tarBuffer.length) {
		const header = tarBuffer.subarray(offset, offset + 512);
		if (header.every((b) => b === 0)) {
			return;
		}

		const namePart = readCString(header, 0, 100);
		const prefixPart = readCString(header, 345, 500);
		const typeflag = String.fromCharCode(header[156] || 0);
		const headerSize = parseOctal(header, 124, 136);
		offset += 512;

		const isMetaHeader = typeflag === "L" || typeflag === "x" || typeflag === "g";
		const entrySize = isMetaHeader
			? headerSize
			: resolveEffectiveSize(headerSize, paxNext.size ?? paxGlobal.size, namePart || "<entry>");
		const paddedSize = Math.ceil(entrySize / 512) * 512;

		if (offset + entrySize > tarBuffer.length || offset + paddedSize > tarBuffer.length) {
			throw new Error(`Tarball entry is truncated: ${namePart || "<entry>"}`);
		}

		const data = tarBuffer.subarray(offset, offset + entrySize);
		offset += paddedSize;

		if (typeflag === "L") {
			gnuLongName = data.toString("utf8").replace(/\0+$/, "");
			continue;
		}
		if (typeflag === "x") {
			paxNext = { ...paxNext, ...parsePaxRecords(data) };
			continue;
		}
		if (typeflag === "g") {
			paxGlobal = { ...paxGlobal, ...parsePaxRecords(data) };
			continue;
		}

		const paxPath = paxNext.path ?? paxGlobal.path;
		const defaultPath = prefixPart ? `${prefixPart}/${namePart}` : namePart;
		const entryPath = gnuLongName ?? paxPath ?? defaultPath;
		gnuLongName = null;
		paxNext = {};

		if (!entryPath) continue;

		const targetPath = safeJoinInside(destDir, entryPath);
		if (typeflag === "5") {
			fs.mkdirSync(targetPath, { recursive: true });
		} else if (typeflag === "0" || typeflag === "\0") {
			fs.mkdirSync(path.dirname(targetPath), { recursive: true });
			fs.writeFileSync(targetPath, data);
		}
	}

	if (offset < tarBuffer.length) {
		const trailing = tarBuffer.subarray(offset);
		if (!trailing.every((b) => b === 0)) {
			throw new Error("Tarball archive ended unexpectedly with a truncated header block");
		}
	}
}

/**
 * Fetch metadata and tarball for @earendil-works/pi-coding-agent from npm,
 * extract to a temporary directory, and return a cleanup handle.
 * @param {string} [version="latest"]
 */
export async function downloadNpmPackage(version = "latest") {
	const encodedPkg = encodeURIComponent(TARGET_PACKAGE);
	const encodedVer = encodeURIComponent(version);
	const metaUrl = `https://registry.npmjs.org/${encodedPkg}/${encodedVer}`;

	const metaRes = await fetch(metaUrl, {
		headers: { Accept: "application/json" },
	});
	if (!metaRes.ok) {
		throw new Error(`获取 npm 元数据失败 (${metaRes.status} ${metaRes.statusText}): ${metaUrl}`);
	}
	const meta = await metaRes.json();
	const tarballUrl = meta?.dist?.tarball;
	if (!tarballUrl) {
		throw new Error(`npm 元数据中缺少 dist.tarball (${metaUrl})`);
	}

	const tgzRes = await fetch(tarballUrl);
	if (!tgzRes.ok) {
		throw new Error(`下载 npm 压缩包失败 (${tgzRes.status} ${tgzRes.statusText}): ${tarballUrl}`);
	}
	const tgzBuf = Buffer.from(await tgzRes.arrayBuffer());
	const tarBuf = gunzipSync(tgzBuf);

	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-zh-upstream-"));
	try {
		extractTarBuffer(tarBuf, tempDir);
	} catch (err) {
		fs.rmSync(tempDir, { recursive: true, force: true });
		throw err;
	}

	const packageDir = path.join(tempDir, "package");
	if (!fs.existsSync(path.join(packageDir, "dist", "bundle"))) {
		fs.rmSync(tempDir, { recursive: true, force: true });
		throw new Error(`解压后的 npm 包结构异常，缺少 package/dist/bundle`);
	}

	return {
		tempDir,
		packageDir,
		version: meta.version || version,
		tarballUrl,
		cleanup() {
			fs.rmSync(tempDir, { recursive: true, force: true });
		},
	};
}
