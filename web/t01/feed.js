// 용지 이송 계산. 실측은 notes/2026-12-29-t01.md.
import { DOTS_PER_MM } from "../head.js";
import { HEAD_DOTS, ROW_BYTES } from "./head.js";

// 틈이 8.5mm인 12×40mm 라벨에서 잰 값. 다음 작업의 첫 줄이 라벨 앞끝에서 얼마나 안쪽인지(mm).
const START = 0.7; // 이동 0으로 끝낸 다음
const START_AFTER_EJECT = 1.6; // 이동 EJECT로 끝낸 다음
const EJECT = 3; // 라벨 끝이 절취선을 0.5mm 지나 멈춘다

// 첫 장은 앞을 못 찍는다. 양 끝에 같은 여백을 두어 모든 장이 같고 가운데에 오게 한다.
export const EDGE = 2;

// 가로로 놓인 라벨 그림(폭 = 라벨 길이)을 프린터가 받는 줄로 돌린다. 그림의 오른쪽 끝이 먼저 나온다.
export function toRows(dots, width) {
  const rows = new Uint8Array(width * ROW_BYTES);
  for (let row = 0; row < width; row++) {
    for (let y = 0; y < HEAD_DOTS; y++) {
      if (dots[y * width + width - 1 - row]) rows[row * ROW_BYTES + (y >> 3)] |= 0x80 >> (y & 7);
    }
  }
  return rows;
}

// 매수만큼의 작업 [{ data, feed }]. shift(mm)가 양수면 그림이 라벨 뒤쪽으로 간다.
export function labelJobs(rows, shift, copies) {
  let end = rows.length;
  while (end > ROW_BYTES && rows[end - 1] === 0) end--;
  const used = rows.subarray(0, Math.ceil(end / ROW_BYTES) * ROW_BYTES);
  return Array.from({ length: copies }, (_, i) => {
    const start = (i === 0 ? START_AFTER_EJECT : START) - shift; // 라벨 앞끝에서 헤드까지
    const skip = Math.round(start * DOTS_PER_MM) * ROW_BYTES;
    const data = skip >= 0 ? used.slice(skip) : new Uint8Array(used.length - skip);
    if (skip < 0) data.set(used, -skip);
    return { data: data.length ? data : new Uint8Array(ROW_BYTES), feed: i === copies - 1 ? EJECT : 0 };
  });
}

// 용지를 새로 끼웠을 때 틈을 찾는다. 빈 줄만 보낸다.
export const alignJobs = () => [{ data: new Uint8Array(ROW_BYTES), feed: EJECT }];
