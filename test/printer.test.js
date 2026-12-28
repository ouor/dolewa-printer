import assert from "node:assert/strict";
import test from "node:test";
import { authReply, crc16Xmodem, Printer } from "../web/printer.js";
import { AUTO_FEED, ejectJobs, HEAD_TO_TEAR, labelJobs, LEAD, restRows, rollJobs } from "../web/feed.js";
import { pack, place, toDots, toGray } from "../web/raster.js";

const MAC = [0xa2, 0xff, 0x00, 0x12, 0x34, 0x56];

// 문서화된 응답 규칙을 따르는 가짜 프린터. onRaster로 재전송·보류를 끼워 넣는다.
function fake({ onRaster, authOk = true, silent = false } = {}) {
  const rx = new EventTarget();
  rx.startNotifications = async () => {};
  const log = { control: [], rows: new Map(), order: [], overlap: false };
  let count = 0;
  let writing = false;
  let challenge;
  const notify = (...bytes) => setTimeout(() => {
    rx.value = new DataView(Uint8Array.from(bytes).buffer);
    rx.dispatchEvent(new Event("characteristicvaluechanged"));
  });
  const device = new EventTarget();
  const tx = {
    async writeValueWithoutResponse(v) {
      log.overlap ||= writing;
      writing = true;
      await null;
      writing = false;
      if (v[0] === 0x55) {
        const index = (v[1] << 8) | v[2];
        log.order.push(index);
        if (onRaster?.(index, notify, log, device)) return;
        log.rows.set(index, v.slice(3, 99));
        assert.equal(v.length, 100);
        if (log.rows.size === count && !silent) notify(0x5a, 0x06, count >> 8, count & 255);
        return;
      }
      log.control.push([...v]);
      if (v[1] === 0x01) notify(0x5a, 0x01, 0, 3, ...MAC, 0, 0);
      if (v[1] === 0x0a) { challenge = v.slice(2); notify(0x5a, 0x0a, 0, 0); }
      if (v[1] === 0x0b) {
        const ok = authOk && v.slice(2).every((b, i) => b === authReply(challenge, MAC)[i]);
        notify(0x5a, 0x0b, ok ? 1 : 0);
      }
      if (v[1] === 0x03) notify(0x5a, 0x03, v[2]);
      if (v[1] === 0x0c) notify(0x5a, 0x0c, v[2]);
      if (v[1] === 0x04) {
        if (v[4] === 0) count = (v[2] << 8) | v[3];
        else notify(0x5a, 0x04, v[2], v[3], 1);
      }
    },
  };
  device.name = "LX-D08";
  device.gatt = {
    connected: false,
    async connect() {
      this.connected = true;
      return { getPrimaryService: async (id) => {
        assert.equal(id, 0xffe6);
        return { getCharacteristic: async (c) => (c === 0xffe1 ? tx : rx) };
      } };
    },
    disconnect() { this.connected = false; device.dispatchEvent(new Event("gattserverdisconnected")); },
  };
  return { bluetooth: { requestDevice: async () => device }, log, notify, device };
}

const sample = (rows) => Uint8Array.from({ length: rows * 48 }, (_, i) => (i * 31) & 255);
const received = (log) => Buffer.concat([...log.rows.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v));

test("CRC-16/XMODEM 표준 확인값", () => {
  assert.equal(crc16Xmodem(new TextEncoder().encode("123456789")), 0x31c3);
});

test("인증 후 홀수 줄 이미지를 그대로 보내고 작업을 닫는다", async () => {
  const f = fake();
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth });
  await p.connect();
  const data = sample(9);
  await p.print(data, { density: 7 });
  assert.deepEqual(received(f.log).subarray(0, data.length), Buffer.from(data));
  assert.ok(received(f.log).subarray(data.length).every((b) => b === 0));
  assert.deepEqual(f.log.control.slice(-3), [[0x5a, 0x0c, 6], [0x5a, 4, 0, 6, 0, 0], [0x5a, 4, 0, 6, 1, 0]]);
  assert.equal(f.log.overlap, false);
  assert.equal(p.printing, false);
});

test("잃어버린 패킷(1부터 센 번호)부터 다시 보낸다", async () => {
  let lost = false;
  const f = fake({ onRaster: (i, notify) => {
    if (i === 3 && !lost) { lost = true; notify(0x5a, 0x05, 0, 4); return true; }
  } });
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth });
  await p.connect();
  const data = sample(20);
  await p.print(data);
  assert.deepEqual(received(f.log), Buffer.concat([data, Buffer.alloc(96)]));
  assert.equal(f.log.order.filter((i) => i === 3).length, 2);
});

test("보류 중에는 보내지 않고 재전송 신호로 이어 간다", async () => {
  let held = false;
  let sentAtResume;
  const f = fake({ onRaster: (i, notify, log) => {
    if (i === 4 && !held) {
      held = true;
      notify(0x5a, 0x08);
      setTimeout(() => { sentAtResume = log.order.length; notify(0x5a, 0x05, 0, 5); }, 200);
      return true;
    }
  } });
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth });
  await p.connect();
  const data = sample(20);
  await p.print(data);
  assert.equal(sentAtResume, 5);
  assert.deepEqual(received(f.log), Buffer.concat([data, Buffer.alloc(96)]));
});

test("인증 거부, 무응답, 도중 끊김은 오류로 끝난다", async () => {
  const denied = new Printer({ settleMs: 0, bluetooth: fake({ authOk: false }).bluetooth });
  await assert.rejects(denied.connect(), /인증/);
  assert.equal(denied.connected, false);

  const quiet = new Printer({ settleMs: 0, bluetooth: fake({ silent: true }).bluetooth, stallMs: 50 });
  await quiet.connect();
  await assert.rejects(quiet.print(sample(4)), /응답하지/);
  assert.equal(quiet.connected, false);
  await quiet.connect(); // 다시 연결할 수 있다
  assert.equal(quiet.connected, true);

  const cut = new Printer({ settleMs: 0, bluetooth: fake({ onRaster: (i, n, l, device) => {
    if (i === 2) device.gatt.disconnect();
  } }).bluetooth });
  await cut.connect();
  await assert.rejects(cut.print(sample(20)), /끊어졌/);
  assert.equal(cut.printing, false);
});

test("쓰기가 실패하면 닫지 못한 작업이 남지 않게 연결을 끊는다", async () => {
  const f = fake({ onRaster: (i) => { if (i === 3) throw new Error("GATT operation failed"); } });
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth });
  await p.connect();
  await assert.rejects(p.print(sample(20)), /보내지 못했습니다/);
  assert.equal(p.connected, false);
  assert.equal(p.printing, false);
});

test("연결 문제를 기기 선택 취소와 구분한다", async () => {
  const notFound = () => Object.assign(new Error("no service"), { name: "NotFoundError" });
  const f = fake();
  f.device.gatt.connect = async () => { throw notFound(); };
  await assert.rejects(new Printer({ bluetooth: f.bluetooth }).connect(), { message: /연결하지 못했습니다/, name: "Error" });
  const off = { getAvailability: async () => false, requestDevice: async () => assert.fail() };
  await assert.rejects(new Printer({ bluetooth: off }).connect(), /꺼져/);
  const closed = { requestDevice: async () => { throw notFound(); } };
  await assert.rejects(new Printer({ bluetooth: closed }).connect(), { name: "NotFoundError" });
});

test("상태 알림이 오는 동안은 늦게 끝나는 작업을 기다린다", async () => {
  const f = fake({ silent: true });
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth, stallMs: 60 });
  await p.connect();
  const alive = setInterval(() => f.notify(0x5a, 0x02, 80, 0, 0, 0, 0, 3), 20);
  setTimeout(() => f.notify(0x5a, 0x06, 0, 3), 300);
  await p.print(sample(4));
  clearInterval(alive);
  assert.equal(p.connected, true);
});

test("상태 알림을 읽는다", async () => {
  const f = fake();
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth });
  await p.connect();
  f.notify(0x5a, 0x02, 87, 1, 0, 1, 0, 3, 0, 0, 0, 0);
  await new Promise((r) => p.addEventListener("change", r, { once: true }));
  assert.deepEqual(p.status, { battery: 87, noPaper: true, charging: false, overheated: true, lowBattery: false });
});

test("이미지 변환: 투명은 흰색, 왼쪽이 MSB, 좁은 라벨은 가운데", () => {
  const gray = toGray(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255]), { brightness: -100 });
  assert.deepEqual([...gray], [255, 0, 255]);
  const row = pack(Uint8Array.from({ length: 384 }, (_, x) => (x === 0 || x === 383 ? 1 : 0)), 384);
  assert.equal(row.length, 48);
  assert.equal(row[0], 0x80);
  assert.equal(row[47], 0x01);
  assert.equal(pack(Uint8Array.of(1, 1, 1, 1, 1, 1, 1, 1), 8)[23], 0x0f);
  assert.deepEqual(place(200, 100, 384, 400, "contain"), { x: 0, y: 104, w: 384, h: 192 });
});

test("디더링은 평균 밝기를 유지한다", () => {
  const dots = toDots(new Float32Array(64 * 64).fill(191), 64, "dither");
  const black = dots.reduce((a, b) => a + b) / dots.length;
  assert.ok(Math.abs(black - 0.25) < 0.02, `${black}`);
});

test("라벨 틈에서 먼저 온 완료 신호로 끝내고, 다른 작업의 완료 신호는 무시한다", async () => {
  const f = fake({ silent: true, onRaster: (i, notify) => {
    if (i === 2) notify(0x5a, 0x06, 0, 99);
    if (i === 10) notify(0x5a, 0x06, 0, 201);
  } });
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth, stallMs: 200 });
  await p.connect();
  await p.print(sample(400));
  assert.ok(f.log.order.length > 10 && f.log.order.length < 30, `${f.log.order.length}`);
  assert.deepEqual(f.log.control.at(-1), [0x5a, 4, 0, 201, 1, 0]);
});

// 실물로 확인한 D8의 동작: 헤드가 틈에 닿으면 남은 줄을 버리고 멈추고, 끝난 뒤의 자동 이송도 틈에서 멈춘다.
// head는 첫 라벨 위끝부터 잰 줄 수, marks는 라벨 위에 찍힌 줄(틈에는 찍히지 않는다).
const HEIGHT = 400;
const PITCH = 53 * 8;
const STOP = PITCH - Math.round(LEAD * 8);
function press(head, jobs) {
  const marks = [];
  for (const job of jobs) {
    if (typeof job === "number") {
      head += Math.round((job + 0.2) * 8);
      continue;
    }
    let y = 0;
    const rows = job.length / 48;
    const end = rows + Math.round(AUTO_FEED * 8);
    do {
      if (y < rows && job[y * 48]) {
        const at = ((head % PITCH) + PITCH) % PITCH;
        if (at < HEIGHT) marks.push([Math.floor(head / PITCH), at, job[y * 48]]);
      }
      head++;
      y++;
    } while (y < end && ((head % PITCH) + PITCH) % PITCH !== STOP);
  }
  return { head, marks };
}
const tearAt = (head) => ((head / 8 - HEAD_TO_TEAR) % 53 + 53) % 53; // 라벨 위끝부터 절취면까지
const page = Uint8Array.from({ length: HEIGHT * 48 }, (_, i) => 1 + (Math.floor(i / 48) % 251));
const paper = { height: 50, gap: 3 };
const full = (label, from = 0) => Array.from({ length: HEIGHT - from }, (_, i) => [label, from + i, 1 + ((from + i) % 251)]);

test("틈에서 이어 찍으면 라벨을 버리지 않고 여러 장이 위끝부터 아래끝까지 찍힌다", () => {
  const { head, marks } = press(STOP - PITCH, labelJobs(page, { ...paper, start: "gap", copies: 5 }));
  assert.deepEqual(marks, [0, 1, 2, 3, 4].flatMap((n) => full(n)));
  assert.equal(head, STOP + 4 * PITCH);
  assert.deepEqual(press(head, labelJobs(page, { ...paper, start: "gap" })).marks, full(5));
});

test("다음 라벨부터는 라벨 어디에서 시작해도 제자리에 찍히고, 내보내면 틈 근처가 절취면에 온다", () => {
  for (const mm of [7, 9, 25, 42]) {
    const { head, marks } = press(mm * 8, [...labelJobs(page, { ...paper, copies: 2 }), ...ejectJobs({ ...paper, start: "gap" })]);
    assert.deepEqual(marks, [...full(1), ...full(2)]);
    assert.ok(Math.abs(tearAt(head) - 51.5) < 0.6, `${tearAt(head)}`);
  }
});

test("남은 칸은 첫 장의 윗부분만 빠지고 다음 장은 전체가 찍힌다", () => {
  const { top } = restRows({ ...paper, start: "rest" });
  const { marks } = press(top, labelJobs(page, { ...paper, start: "rest", copies: 2 }));
  assert.deepEqual(marks, [...full(0, top), ...full(1)]);
});

test("틈의 앞쪽, 가운데, 뒤쪽 어디를 뜯어 끼워도 그림이 잘리지 않고 다음 라벨은 제자리에 찍힌다", () => {
  for (const paper of [{ height: 50, gap: 3 }, { height: 50, gap: 0.5 }]) {
    const { top, bottom } = restRows({ ...paper, start: "rest" });
    const rest = page.slice();
    rest.fill(0, (HEIGHT - bottom) * 48);
    for (let left = 0; left <= paper.gap; left += 0.25) {
      // left: 뜯은 끝에 남은 틈. 그만큼 라벨이 안쪽에 있다.
      const head = Math.round((HEAD_TO_TEAR - left) * 8);
      if (paper.gap === 3) {
        const next = press(head, labelJobs(page, { ...paper, copies: 2 }));
        assert.deepEqual(next.marks, [...full(1), ...full(2)], `${left}`);
        const now = press(head, labelJobs(rest, { ...paper, start: "rest" }));
        assert.equal(now.marks.length, HEIGHT - bottom - top, `${left}`);
        assert.ok(Math.abs(now.marks[0][1] - top) <= bottom, `${left}`);
      }
      assert.ok(Math.abs(head - top) <= bottom + 1, `${left}`);
    }
  }
});

test("이동은 거리를 그대로 보내고, 잘못된 거리와 인쇄 중 이동은 거부한다", async () => {
  const f = fake();
  const p = new Printer({ settleMs: 0, bluetooth: f.bluetooth });
  await p.connect();
  await p.move(8);
  assert.deepEqual(f.log.control.at(-1), [0x5a, 3, 8, 0, 3, 0, 0, 0, 0, 0, 0, 0]);
  await assert.rejects(p.move(0), /거리/);
  await assert.rejects(p.move(7.5), /거리/);
  const printing = p.print(sample(20));
  await assert.rejects(p.move(8), /인쇄 중/);
  await printing;
  await p.move(1);
});

test("내보내기는 어느 자세에서든 틈 근처를 절취면에 둔다", () => {
  for (const [head, start] of [[STOP, "gap"], [72, "next"], [200, "next"]]) {
    const at = tearAt(press(head, ejectJobs({ ...paper, start })).head);
    assert.ok(Math.abs(at - 51.5) < 0.6, `${at}`);
  }
});

test("위치 보정은 그림만 옮긴다", () => {
  const base = labelJobs(page, { ...paper, start: "gap" })[0];
  const moved = labelJobs(page, { ...paper, start: "gap", shift: 1 })[0];
  assert.deepEqual(moved.subarray(8 * 48), base);
  assert.ok(moved.subarray(0, 8 * 48).every((b) => b === 0));
});

test("연속 용지는 여러 장도 한 작업이고 사이가 6mm 빈다", () => {
  const [job, ...rest] = rollJobs(page, { copies: 2 });
  assert.equal(rest.length, 0);
  assert.deepEqual(job.subarray(0, page.length), page);
  assert.ok(job.subarray(page.length, page.length + 48 * 48).every((b) => b === 0));
  assert.deepEqual(job.subarray(page.length + 48 * 48, 2 * page.length + 48 * 48), page);
});
