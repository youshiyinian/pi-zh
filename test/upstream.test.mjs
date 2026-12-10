import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { extractTarBuffer } from "../src/upstream.mjs";

function makeTarHeader(name, size, typeflag = "0") {
	const hdr = Buffer.alloc(512, 0);
	hdr.write(name, 0, Math.min(100, Buffer.byteLength(name)), "utf8");
	hdr.write("0000644\0", 100, "utf8");
	hdr.write("0000000\0", 108, "utf8");
	hdr.write("0000000\0", 116, "utf8");
	hdr.write(size.toString(8).padStart(11, "0") + "\0", 124, "utf8");
	hdr.write("00000000000\0", 136, "utf8");
	hdr.fill(0x20, 148, 156);
	hdr.write(typeflag, 156, 1, "utf8");
	hdr.write("ustar\0", 257, "utf8");
	hdr.write("00", 263, "utf8");
	let sum = 0;
	for (const b of hdr) sum += b;
	hdr.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "utf8");
	return hdr;
}

function makeTarEntry(name, contentBuf, typeflag = "0", headerSizeOverride = null) {
	const declaredSize = headerSizeOverride ?? contentBuf.length;
	const hdr = makeTarHeader(name, declaredSize, typeflag);
	const paddedLen = Math.ceil(contentBuf.length / 512) * 512;
	const padded = Buffer.alloc(paddedLen, 0);
	contentBuf.copy(padded);
	return Buffer.concat([hdr, padded]);
}

function makePaxRecord(key, value) {
	const body = `${key}=${value}\n`;
	let len = Buffer.byteLength(body) + 2;
	while (true) {
		const line = `${len} ${body}`;
		const byteLen = Buffer.byteLength(line);
		if (byteLen === len) return Buffer.from(line, "utf8");
		len = byteLen;
	}
}

test("extractTarBuffer extracts valid ustar entries and respects PAX size override", () => {
	const dest = fs.mkdtempSync(path.join(os.tmpdir(), "pi-zh-tar-ok-"));
	try {
		const paxData = makePaxRecord("size", "4");
		const tar = Buffer.concat([
			makeTarEntry("package/hello.txt", Buffer.from("world", "utf8")),
			makeTarEntry("PaxHeaders.0/file", paxData, "x"),
			makeTarEntry("package/pax.txt", Buffer.from("abcd", "utf8"), "0", 0),
			Buffer.alloc(1024, 0),
		]);
		extractTarBuffer(tar, dest);
		assert.equal(fs.readFileSync(path.join(dest, "package", "hello.txt"), "utf8"), "world");
		assert.equal(fs.readFileSync(path.join(dest, "package", "pax.txt"), "utf8"), "abcd");
	} finally {
		fs.rmSync(dest, { recursive: true, force: true });
	}
});

test("extractTarBuffer rejects truncated data blocks and path traversal", () => {
	const dest = fs.mkdtempSync(path.join(os.tmpdir(), "pi-zh-tar-bad-"));
	try {
		const truncated = Buffer.concat([
			makeTarHeader("package/cut.txt", 10, "0"),
			Buffer.from("abc", "utf8"),
		]);
		assert.throws(() => extractTarBuffer(truncated, dest), /truncated/i);

		const traversal = Buffer.concat([
			makeTarEntry("../evil.txt", Buffer.from("bad", "utf8")),
			Buffer.alloc(1024, 0),
		]);
		assert.throws(() => extractTarBuffer(traversal, dest), /path traversal/i);
	} finally {
		fs.rmSync(dest, { recursive: true, force: true });
	}
});
