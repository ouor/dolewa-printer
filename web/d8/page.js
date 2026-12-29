// 인쇄할 한 장의 크기를 정하고 그린다.
import { restRows } from "./feed.js";
import { DOTS_PER_MM } from "../head.js";
import { place } from "../raster.js";
import { HEAD_DOTS } from "./head.js";

// 캔버스는 65,535줄을 넘으면 오류 없이 백지가 되고, 그 전에도 메모리를 많이 쓴다.
const MAX_ROLL_MM = 3000;
const MIN_REST_MM = 5;

// size: 원본 이미지의 { width, height } 또는 null. turns: 시계 방향 90° 회전 수
// problem이 있으면 찍을 수 없다.
export function layoutPage(paper, size, { turns = 0, fit = "contain" } = {}) {
  const width = Math.min(HEAD_DOTS, Math.round(paper.width * DOTS_PER_MM));
  const turned = turns % 2 === 1;
  const source = size && (turned ? { width: size.height, height: size.width } : size);

  if (paper.type === "roll") {
    const rows = source ? Math.max(1, Math.round((width * source.height) / source.width)) : width;
    if (rows > MAX_ROLL_MM * DOTS_PER_MM) return { width, rows: width, problem: `인쇄 길이가 ${MAX_ROLL_MM / 1000}m를 넘습니다.` };
    return { width, rows, top: 0, at: source && place(source.width, source.height, width, rows, fit) };
  }

  const rows = Math.round(paper.height * DOTS_PER_MM);
  const rest = restRows(paper);
  const lifted = Math.max(0, -paper.shift) * DOTS_PER_MM; // 위로 옮긴 만큼도 헤드를 지나 있다
  if (paper.start === "rest" && rows - rest.top - rest.bottom - lifted < MIN_REST_MM * DOTS_PER_MM) {
    return { width, rows, problem: "라벨이 낮아 남은 칸에 찍을 수 없습니다." };
  }
  const bottom = fit === "contain" ? rest.bottom : 0;
  return { width, rows, top: rest.top, at: source && place(source.width, source.height, width, rows - rest.top - bottom, fit) };
}

export function drawPage(image, { width, rows, top, at }, turns) {
  const ctx = new OffscreenCanvas(width, rows).getContext("2d", { willReadFrequently: true });
  if (image && at) {
    ctx.imageSmoothingQuality = "high";
    ctx.beginPath();
    ctx.rect(0, top, width, rows - top);
    ctx.clip();
    ctx.translate(at.x + at.w / 2, top + at.y + at.h / 2);
    ctx.rotate((turns * Math.PI) / 2);
    const [w, h] = turns % 2 === 1 ? [at.h, at.w] : [at.w, at.h];
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
  }
  return ctx.getImageData(0, 0, width, rows);
}

// 테두리와 왼쪽 mm 눈금. 높이·간격·위치 값이 실제 용지와 맞는지 확인하는 용도.
export function drawRuler(width, rows) {
  const ctx = new OffscreenCanvas(width, rows).getContext("2d");
  ctx.fillRect(0, 0, 2, rows);
  ctx.fillRect(width - 2, 0, 2, rows);
  // 가로로 꽉 찬 선은 헤드 전력이 모자라 흐리게 찍히므로 끊어서 그린다.
  for (let x = 0; x < width; x += 16) {
    ctx.fillRect(x, 0, 8, 3);
    ctx.fillRect(x, rows - 3, 8, 3);
  }
  ctx.font = "20px sans-serif";
  ctx.textBaseline = "middle";
  for (let mm = 1; mm * DOTS_PER_MM < rows; mm++) {
    const length = mm % 10 === 0 ? 40 : mm % 5 === 0 ? 28 : 16;
    ctx.fillRect(0, mm * DOTS_PER_MM, length, 2);
    if (mm % 10 === 0) ctx.fillText(mm, 48, mm * DOTS_PER_MM);
  }
  return ctx.getImageData(0, 0, width, rows);
}
