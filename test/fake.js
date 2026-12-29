import assert from "node:assert/strict";
import { authReply } from "../web/printer.js";

const MAC = [0xa2, 0xff, 0x00, 0x12, 0x34, 0x56];

// 문서화된 응답 규칙을 따르는 가짜 프린터. onRaster로 재전송·보류를 끼워 넣는다.
export function fake({ name = "LX-D08", onRaster, authOk = true, silent = false } = {}) {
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
      if (name === "DL-T01" && (v[1] === 0x0a || v[1] === 0x0b)) { notify(...v); return; } // 그대로 되돌린다
      if (v[1] === 0x0a) { challenge = v.slice(2); notify(0x5a, 0x0a, 0, 0); }
      if (v[1] === 0x0b) {
        const ok = authOk && v.slice(2).every((b, i) => b === authReply(challenge, MAC)[i]);
        notify(0x5a, 0x0b, ok ? 1 : 0);
      }
      if (v[1] === 0x03) notify(0x5a, 0x03, v[2]);
      if (v[1] === 0x0c) notify(0x5a, 0x0c, v[2]);
      if (v[1] === 0x04) {
        if (v[4] === 0) { count = (v[2] << 8) | v[3]; log.rows.clear(); }
        else notify(0x5a, 0x04, v[2], v[3], 1);
      }
    },
  };
  device.name = name;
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
  return { bluetooth: { requestDevice: async ({ filters }) => { assert.ok(name.startsWith(filters[0].namePrefix)); return device; } }, log, notify, device };
}

export const sample = (rows) => Uint8Array.from({ length: rows * 48 }, (_, i) => (i * 31) & 255);
export const received = (log) => Buffer.concat([...log.rows.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v));
