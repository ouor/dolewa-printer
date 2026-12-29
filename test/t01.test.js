import assert from "node:assert/strict";
import test from "node:test";
import { CODES } from "../web/t01/codes.js";
import { alignJobs, EDGE, labelJobs, toRows } from "../web/t01/feed.js";
import { Printer, T01 } from "../web/printer.js";
import { send } from "../web/send.js";
import { fake, received, sample } from "./fake.js";

async function connected(options, extra) {
  const f = fake({ name: "DL-T01", ...options });
  const printer = new Printer(T01, { settleMs: 0, bluetooth: f.bluetooth, ...extra });
  await printer.connect();
  return { f, printer };
}
const moves = (f) => f.log.control.filter((v) => v[1] === 3).map((v) => v[2]);

test("인증 없이 연결하고 그림 전체를 빈 패킷 하나와 함께 보낸다", async () => {
  const { f, printer } = await connected();
  const data = sample(11);
  await printer.print(data, { feed: 3 });
  assert.deepEqual(f.log.control.map((v) => v[1]), [0x01, 0x0c, 0x04, 0x03, 0x04]);
  const got = received(f.log);
  assert.equal(got.length, 7 * 96);
  assert.deepEqual([...got.subarray(0, data.length)], [...data]);
  assert.ok(got.subarray(data.length).every((b) => b === 0));
  assert.equal(f.log.overlap, false);
  assert.deepEqual(moves(f), [3]);
});

test("끝에서 재전송을 요청해도 이동은 한 번만 보낸다", async () => {
  let once = true;
  const { f, printer } = await connected({ onRaster: (i, notify) => {
    if (i === 5 && once) { once = false; notify(0x5a, 0x05, 0, 4); return true; }
  } });
  await printer.print(sample(10), { feed: 0 });
  assert.deepEqual(moves(f), [0]);
  assert.equal(f.log.rows.size, 6);
});

test("쓰기가 실패하면 연결을 끊는다", async () => {
  const { printer } = await connected({ onRaster: (i) => { if (i === 2) throw new Error("GATT"); } });
  await assert.rejects(printer.print(sample(10)), /보내지 못했습니다/);
  assert.equal(printer.connected, false);
});

test("응답이 없으면 멈추지 않고 알린다", async () => {
  const { printer } = await connected({ silent: true }, { stallMs: 30 });
  await assert.rejects(printer.print(sample(2)), /응답하지 않습니다/);
});

test("가로 그림의 오른쪽 끝이 첫 줄, 위쪽이 첫 비트가 된다", () => {
  const dots = new Uint8Array(320 * 96);
  dots[319] = 1; // 오른쪽 위
  dots[95 * 320] = 1; // 왼쪽 아래
  const rows = toRows(dots, 320);
  assert.equal(rows[0], 0x80);
  assert.equal(rows.at(-1), 0x01);
  assert.equal(rows.filter(Boolean).length, 2);
});

test("모든 장에서 그림이 라벨의 같은 자리에 오고, 마지막 장만 뜯을 만큼 민다", () => {
  const rows = new Uint8Array(320 * 12);
  rows[100 * 12] = 0xff; // 라벨 앞끝에서 12.5mm
  const heads = [1.6, 0.7, 0.7]; // 라벨 앞끝에서 잰 헤드 자리
  for (const shift of [-3, 0, 3]) {
    const jobs = labelJobs(rows, shift, 3);
    assert.deepEqual(jobs.map((j) => j.feed), [0, 0, 3]);
    jobs.forEach(({ data }, i) => {
      const row = data.findIndex(Boolean) / 12;
      assert.ok(Math.abs(heads[i] + row / 8 - 12.5 - shift) < 0.1, `${i + 1}장, 위치 ${shift}`);
    });
  }
});

test("여백 안쪽은 첫 장에서도 잘리지 않는다", () => {
  const rows = new Uint8Array(320 * 12);
  rows[EDGE * 8 * 12] = 0xff;
  assert.ok(labelJobs(rows, 0, 1)[0].data.some(Boolean));
  assert.equal(alignJobs()[0].feed, 3);
});

test("검사 숫자를 붙이고, 틀리면 맞는 숫자를 알려 준다", () => {
  assert.equal(CODES.ean13("880123456789").label, "8801234567893");
  assert.equal(CODES.upca("03600029145").label, "036000291452");
  assert.throws(() => CODES.ean13("8801234567890"), /끝자리는 3/);
  assert.throws(() => CODES.ean8("12"), RangeError);
});

test("코드의 칸 수가 규격과 같다", () => {
  assert.equal(CODES.ean13("8801234567893").bits.length, 95);
  assert.equal(CODES.ean8("96385074").bits.length, 67);
  assert.equal(CODES.code128("12345678").bits.length, 11 * 6 + 13);
  assert.equal(CODES.qr("A").size, 21);
  assert.equal(CODES.qr("가".repeat(40)).size, 41);
});

test("넣을 수 없는 내용을 거절한다", () => {
  for (const [type, value] of [["code128", "한글"], ["code39", "a_b"], ["itf", "123"], ["codabar", "12A"], ["qr", "x".repeat(200)]]) {
    assert.throws(() => CODES[type](value), RangeError, type);
  }
});

test("여러 장은 장마다 정한 이동을 보내고 진행률이 끝까지 간다", async () => {
  const { f, printer } = await connected();
  const ratios = [];
  await send(printer, { jobs: labelJobs(new Uint8Array(320 * 12).fill(1), 0, 3) }, { density: 7, onProgress: (r) => ratios.push(r) });
  assert.deepEqual(moves(f), [0, 0, 3]);
  assert.equal(ratios.at(-1), 1);
  assert.ok(ratios.every((r, i) => i === 0 || r >= ratios[i - 1]));
});
