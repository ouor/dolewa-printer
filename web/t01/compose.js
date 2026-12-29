// 라벨 한 장을 가로로 놓고 그림, 코드, 글자를 배치해 점(1=검정)으로 만든다.
import { DOTS_PER_MM } from "../head.js";
import { toDots, toGray } from "../raster.js";
import { CODES } from "./codes.js";
import { HEAD_DOTS } from "./head.js";

const MARGIN = 4; // 위아래 0.5mm
const SPACE = 16; // QR 옆에 필요한 네 칸(한 칸 최대 4점)
const MODULE = 2; // 코드 한 칸의 최소 점 수. 0.25mm보다 가늘면 읽히지 않는다
const LINE = 1.16;
const FONT = '"Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

const context = (w, h) => {
  const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  return ctx;
};

function stamp(dots, width, box, source, sourceWidth) {
  for (let i = 0; i < source.length; i++) {
    if (source[i]) dots[(box.y + Math.floor(i / sourceWidth)) * width + box.x + (i % sourceWidth)] = 1;
  }
}

function drawText(text, { w, h }, { bold, align, scale }) {
  const ctx = context(w, h);
  const lines = text.split("\n");
  const font = (size) => `${bold ? 700 : 400} ${size}px ${FONT}`;
  ctx.font = font(100);
  const widest = Math.max(1, ...lines.map((line) => ctx.measureText(line).width));
  const size = Math.max(6, Math.floor(Math.min((w / widest) * 100, h / (lines.length * LINE)) * scale));
  ctx.font = font(size);
  ctx.fillStyle = "#000";
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  const x = align === "left" ? 0 : align === "right" ? w : w / 2;
  const top = (h - lines.length * size * LINE) / 2;
  lines.forEach((line, i) => ctx.fillText(line, x, top + (i + 0.5) * size * LINE + size * 0.36));
  return toDots(toGray(ctx.getImageData(0, 0, w, h).data), w, "threshold");
}

function drawImage(image, w, h, { mode, brightness }) {
  const ctx = context(w, h);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, w, h);
  return toDots(toGray(ctx.getImageData(0, 0, w, h).data, { brightness }), w, mode);
}

function drawQr({ size, modules }, k) {
  const side = size * k;
  return Uint8Array.from({ length: side * side }, (_, i) => modules[Math.floor(i / side / k) * size + Math.floor((i % side) / k)]);
}

// design: { text, bold, align, scale, code: { type, value }, image, mode, brightness }
// 결과: { width, dots, problem }
export function compose(design, { length, edge }) {
  const width = Math.round(length * DOTS_PER_MM);
  const dots = new Uint8Array(width * HEAD_DOTS);
  const side = Math.ceil(edge * DOTS_PER_MM);
  const area = { x: side, y: MARGIN, w: width - side * 2, h: HEAD_DOTS - MARGIN * 2 };
  const fail = (problem) => ({ width, dots, problem });
  // 왼쪽부터 w만큼 쓰고 나머지를 남긴다.
  const take = (w) => {
    const box = { ...area, w };
    area.x += w + SPACE;
    area.w -= w + SPACE;
    return box;
  };

  let { text } = design;
  let code = null;
  if (design.code.type && design.code.value) {
    try {
      code = CODES[design.code.type](design.code.value);
    } catch (error) {
      if (error instanceof RangeError) return fail(error.message);
      throw error;
    }
  }

  if (design.image) {
    const { image } = design;
    const room = text || code ? Math.floor(area.w / 2) : area.w;
    const ratio = Math.min(room / image.width, area.h / image.height);
    const w = Math.max(1, Math.round(image.width * ratio));
    const h = Math.max(1, Math.round(image.height * ratio));
    const box = text || code ? take(w) : { ...area, x: area.x + Math.floor((area.w - w) / 2) };
    stamp(dots, width, { x: box.x, y: box.y + Math.floor((area.h - h) / 2) }, drawImage(image, w, h, design), w);
  }

  if (code?.modules) {
    const k = Math.min(4, Math.floor(area.h / code.size), Math.floor(area.w / code.size));
    if (k < MODULE) return fail("코드가 라벨보다 큽니다.");
    const size = code.size * k;
    const box = text ? take(size) : { ...area, x: area.x + Math.floor((area.w - size) / 2) };
    stamp(dots, width, { x: box.x, y: box.y + Math.floor((area.h - size) / 2) }, drawQr(code, k), size);
  } else if (code) {
    // 이미지 옆에서는 열 칸을 비워야 읽힌다. 라벨 끝 쪽은 여백과 간격이 대신한다.
    const quiet = design.image ? 10 : 0;
    if (quiet) { area.x -= SPACE; area.w += SPACE; }
    const k = Math.min(4, Math.floor(area.w / (code.bits.length + quiet)));
    if (k < MODULE) return fail("코드가 라벨보다 깁니다.");
    text ||= code.label;
    const below = Math.min(48, 24 * text.split("\n").length);
    const w = code.bits.length * k;
    area.x += quiet * k;
    area.w -= quiet * k;
    const h = area.h - below - 2;
    const bars = Uint8Array.from({ length: w * h }, (_, i) => Number(code.bits[Math.floor((i % w) / k)]));
    stamp(dots, width, { x: area.x + Math.floor((area.w - w) / 2), y: area.y }, bars, w);
    area.y += h + 2;
    area.h = below;
  }

  if (text) {
    if (area.w < 16) return fail("글자를 넣을 자리가 없습니다.");
    stamp(dots, width, area, drawText(text, area, design), area.w);
  }
  return { width, dots };
}
