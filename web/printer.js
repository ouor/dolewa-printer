// DOLEWA D8 (LX-D08), T01 (DL-T01) BLE 드라이버. 프로토콜 정리는 docs/.

import { sleep } from "./timer.js";

const PACKET_BYTES = 96;

// auth: 인증을 거쳐야 인쇄되는지. T01은 인증 명령을 그대로 되돌려 보낸다.
// settleMs: 완료 알림 뒤 자동 이송이 끝날 때까지. D8은 그 전에 다음 작업을 보내면 용지가 6mm쯤 더 나간다.
export const D8 = { namePrefix: "LX-", auth: true, settleMs: 2000 };
export const T01 = { namePrefix: "DL-T", auth: false, settleMs: 1500 };

const SERVICE = 0xffe6;
const WRITE = 0xffe1;
const NOTIFY = 0xffe2;

// 프린터는 시작하자마자 용지를 움직이고 늦게 온 줄은 비워 두므로, 인쇄 속도보다 빠르게 보낸다.
const PACE_MS = 10;
const MAX_PACE_MS = 60;
const FEED_MM_PER_S = 31;
// 상태 알림이 정상이면 버퍼에 남은 줄을 찍는 중일 수 있어, 응답 대기를 이 횟수까지 늘린다.
const MAX_WAITS = 10;

export function crc16Xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function authReply(challenge, mac) {
  return Uint8Array.from(challenge, (byte) => crc16Xmodem([byte, ...mac]) >> 8);
}

function rasterPacket(data, index) {
  const packet = new Uint8Array(PACKET_BYTES + 4);
  packet[0] = 0x55;
  packet[1] = index >> 8;
  packet[2] = index & 0xff;
  packet.set(data.subarray(index * PACKET_BYTES, (index + 1) * PACKET_BYTES), 3);
  return packet;
}

function parseStatus(v) {
  return {
    battery: v[2],
    noPaper: v[3] === 1,
    charging: v[4] === 1,
    overheated: v[5] === 1,
    lowBattery: v[6] === 1,
  };
}

class PrinterError extends Error {}

// 이벤트: "change" (연결 상태나 프린터 상태가 바뀜)
export class Printer extends EventTarget {
  #bluetooth;
  #model;
  #stallMs;
  #replyMs;
  #settleMs;
  #device = null;
  #tx = null;
  #writes = Promise.resolve();
  #waiters = new Set();
  #job = null;

  status = null;
  connected = false;

  constructor(model, { bluetooth = globalThis.navigator?.bluetooth, stallMs = 30000, replyMs = 5000, settleMs = model.settleMs } = {}) {
    super();
    this.#model = model;
    this.#bluetooth = bluetooth;
    this.#stallMs = stallMs;
    this.#replyMs = replyMs;
    this.#settleMs = settleMs;
  }

  get supported() {
    return Boolean(this.#bluetooth);
  }

  get printing() {
    return this.#job !== null;
  }

  get name() {
    return this.#device?.name ?? "";
  }

  // 사용자 입력(클릭) 안에서 불러야 한다. 브라우저의 기기 선택 창이 뜬다.
  async connect() {
    if (this.connected) return;
    if (!this.supported) throw new PrinterError("이 브라우저는 웹 블루투스를 지원하지 않습니다.");
    if ((await this.#bluetooth.getAvailability?.()) === false) throw new PrinterError("블루투스가 꺼져 있습니다.");
    const device = await this.#bluetooth.requestDevice({
      filters: [{ namePrefix: this.#model.namePrefix }],
      optionalServices: [SERVICE],
    });
    if (device !== this.#device) {
      this.#device = device;
      device.addEventListener("gattserverdisconnected", () => {
        if (device === this.#device) this.#onDisconnect();
      });
    }
    try {
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE);
      this.#tx = await service.getCharacteristic(WRITE);
      const rx = await service.getCharacteristic(NOTIFY);
      rx.addEventListener("characteristicvaluechanged", this.#onNotify);
      await rx.startNotifications();
      await this.#handshake();
    } catch (error) {
      this.disconnect();
      if (error instanceof PrinterError) throw error;
      throw new PrinterError("프린터에 연결하지 못했습니다.", { cause: error });
    }
    this.connected = true;
    this.#changed();
  }

  disconnect() {
    if (this.#device?.gatt.connected) this.#device.gatt.disconnect();
    this.#onDisconnect();
  }

  // data: 헤드 폭만큼을 한 줄로 이은 것. MSB가 왼쪽, 1이 검정. density: 1(연함)~7(진함)
  // feed: 주면 끝난 뒤의 자동 이송을 이 값의 이동 명령으로 바꾼다. 기종마다 거리가 다르다(docs/).
  async print(data, { density = 4, feed = null, onProgress = () => {} } = {}) {
    if (!this.connected) throw new PrinterError("프린터가 연결되어 있지 않습니다.");
    if (this.#job) throw new PrinterError("이미 인쇄 중입니다.");
    // 작업의 마지막 패킷은 찍히지 않으므로 빈 패킷을 하나 덧붙인다.
    const count = Math.ceil(data.length / PACKET_BYTES) + 1;
    if (count < 2 || count > 0xffff) throw new PrinterError("인쇄할 수 없는 길이입니다.");

    const job = { count, feed, next: 0, held: false, alive: false, finished: false, pace: PACE_MS, wake: () => {} };
    this.#job = job;
    this.#changed();
    try {
      const densityAck = this.#expect((v) => v[1] === 0x0c, 1000).catch(() => {});
      await this.#write([0x5a, 0x0c, density - 1]);
      await densityAck;

      await this.#write([0x5a, 0x04, count >> 8, count & 0xff, 0, 0]);
      await this.#stream(job, data, onProgress);

      const closed = this.#expect((v) => v[1] === 0x04 && v[4] === 1, 2000).catch(() => {});
      await this.#write([0x5a, 0x04, count >> 8, count & 0xff, 1, 0]);
      await closed;
      await sleep(this.#settleMs);
    } catch (error) {
      // 취소 명령이 없어, 닫지 못한 작업은 연결을 끊어 정리한다.
      this.disconnect();
      throw error;
    } finally {
      this.#job = null;
      this.#changed();
    }
  }

  // 용지를 정수 mm만큼 민다. 움직이는 중에 보낸 이동은 프린터가 버리므로 끝날 때까지 기다린다.
  async move(mm) {
    if (!this.connected) throw new PrinterError("프린터가 연결되어 있지 않습니다.");
    if (this.#job) throw new PrinterError("이미 인쇄 중입니다.");
    if (!Number.isInteger(mm) || mm < 1 || mm > 130) throw new PrinterError("이동할 수 없는 거리입니다.");
    this.#job = { count: 0, wake: () => {} };
    this.#changed();
    try {
      const ack = this.#expect((v) => v[1] === 0x03);
      await this.#write([0x5a, 0x03, mm, 0, 3, 0, 0, 0, 0, 0, 0, 0]);
      await ack;
      await sleep((mm / FEED_MM_PER_S) * 1000 + this.#settleMs / 2);
    } finally {
      this.#job = null;
      this.#changed();
    }
  }

  async #stream(job, data, onProgress) {
    while (!job.finished) {
      if (!this.connected) throw new PrinterError("프린터 연결이 끊어졌습니다.");
      if (job.held || job.next >= job.count) {
        await this.#waitForPrinter(job);
      } else {
        // 쓰는 동안 재전송 요청이 오면 next가 되돌아가므로 먼저 증가시킨다.
        const index = job.next++;
        await this.#write(rasterPacket(data, index));
        // 완료되기 전에 보내야 듣는다. 재전송이 있어도 한 번만 보낸다.
        if (index === job.count - 1 && job.feed !== null) {
          await this.#write([0x5a, 0x03, job.feed, 0, 3, 0, 0, 0, 0, 0, 0, 0]);
          job.feed = null;
        }
        onProgress(index + 1, job.count);
        await sleep(job.pace);
      }
    }
  }

  async #waitForPrinter(job) {
    for (let waits = 0; waits < MAX_WAITS; waits++) {
      job.alive = false;
      let timer;
      const stalled = await new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), this.#stallMs);
        job.wake = () => resolve(false);
      });
      clearTimeout(timer);
      if (!stalled) return;
      if (!job.alive) break;
    }
    const { noPaper, overheated } = this.status ?? {};
    if (noPaper) throw new PrinterError("용지가 없습니다.");
    if (overheated) throw new PrinterError("프린터 헤드가 과열되었습니다.");
    throw new PrinterError("프린터가 응답하지 않습니다.");
  }

  async #handshake() {
    const hello = this.#expect((v) => v[1] === 0x01 && v.length >= 10);
    await this.#write([0x5a, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const mac = (await hello).slice(4, 10);
    if (!this.#model.auth) return;

    const challenge = Uint8Array.from({ length: 10 }, () => 1 + Math.floor(Math.random() * 254));
    const accepted = this.#expect((v) => v[1] === 0x0a);
    await this.#write([0x5a, 0x0a, ...challenge]);
    await accepted;

    const result = this.#expect((v) => v[1] === 0x0b);
    await this.#write([0x5a, 0x0b, ...authReply(challenge, mac)]);
    if ((await result)[2] !== 1) throw new PrinterError("프린터가 인증을 거부했습니다.");
  }

  #expect(match, timeout = this.#replyMs) {
    const promise = new Promise((resolve, reject) => {
      const waiter = { match, resolve, reject };
      const timer = setTimeout(() => waiter.reject(new PrinterError("프린터가 응답하지 않습니다.")), timeout);
      waiter.resolve = (v) => { clearTimeout(timer); this.#waiters.delete(waiter); resolve(v); };
      waiter.reject = (e) => { clearTimeout(timer); this.#waiters.delete(waiter); reject(e); };
      this.#waiters.add(waiter);
    });
    promise.catch(() => {}); // 쓰기가 먼저 실패해도 미처리 거부로 남지 않게 한다.
    return promise;
  }

  // GATT 쓰기는 겹치면 실패하므로 한 줄로 세운다.
  #write(bytes) {
    const tx = this.#tx;
    if (!tx) return Promise.reject(new PrinterError("프린터 연결이 끊어졌습니다."));
    const write = this.#writes
      .then(() => tx.writeValueWithoutResponse(Uint8Array.from(bytes)))
      .catch((cause) => { throw new PrinterError("프린터에 보내지 못했습니다.", { cause }); });
    this.#writes = write.catch(() => {});
    return write;
  }

  #onNotify = (event) => {
    const view = event.target.value;
    const v = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
    if (v[0] !== 0x5a) return;
    for (const waiter of [...this.#waiters]) if (waiter.match(v)) waiter.resolve(v);

    if (v[1] === 0x02 && v.length >= 7) {
      this.status = parseStatus(v);
      if (this.#job && !this.status.noPaper && !this.status.overheated) this.#job.alive = true;
      this.#changed();
    }
    const job = this.#job;
    if (!job) return;
    if (v[1] === 0x05) {
      // 번호는 1부터 센다. 보류 해제 신호를 겸한다.
      job.next = Math.min(job.count - 1, Math.max(0, ((v[2] << 8) | v[3]) - 1));
      job.held = false;
      job.wake();
    } else if (v[1] === 0x06 && ((v[2] << 8) | v[3]) === job.count) {
      // D8은 라벨 틈에 닿으면 데이터를 다 보내기 전에도 온다. 남은 줄은 버려진다.
      job.finished = true;
      job.wake();
    } else if (v[1] === 0x08) {
      job.held = true;
      job.pace = Math.min(MAX_PACE_MS, job.pace * 1.5);
    }
  };

  #onDisconnect() {
    this.connected = false;
    this.status = null;
    this.#tx = null;
    this.#writes = Promise.resolve();
    for (const waiter of [...this.#waiters]) waiter.reject(new PrinterError("프린터 연결이 끊어졌습니다."));
    this.#job?.wake();
    this.#changed();
  }

  #changed() {
    this.dispatchEvent(new Event("change"));
  }
}
