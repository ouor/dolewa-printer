import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const web = new URL("../web/", import.meta.url);

test("오프라인 목록에 web 폴더의 파일이 모두 있다", async () => {
  const source = await readFile(new URL("sw.js", web), "utf8");
  const listed = source.match(/FILES = \[([^\]]+)\]/)[1].match(/"[^"]+"/g).map((s) => s.slice(1, -1));
  const files = (await readdir(web, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
    .map((entry) => relative(fileURLToPath(web), join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .filter((name) => name !== "sw.js").map((name) => (name === "index.html" ? "./" : name));
  assert.deepEqual(listed.sort(), files.sort());
});

test("앱 정보의 아이콘은 적힌 크기의 PNG다", async () => {
  const { icons } = JSON.parse(await readFile(new URL("manifest.webmanifest", web), "utf8"));
  for (const { src, sizes } of icons) {
    const png = await readFile(new URL(src, web));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
  }
});
