import { HEAD_DOTS, ROW_BYTES } from "./head.js";

// RGBA 픽셀을 0~255 밝기로 바꾼다. 투명한 곳은 종이색(흰색)으로 본다.
export function toGray(rgba, { brightness = 0, contrast = 0 } = {}) {
  const gray = new Float32Array(rgba.length / 4);
  const gain = contrast >= 0 ? 1 + contrast / 33 : 1 + contrast / 100;
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const alpha = rgba[p + 3] / 255;
    const luma = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    const flat = luma * alpha + 255 * (1 - alpha);
    // 순백은 보정해도 점이 찍히지 않게 둔다.
    gray[i] = flat >= 254.5 ? 255 : Math.min(255, Math.max(0, (flat - 128) * gain + 128 + brightness * 1.28));
  }
  return gray;
}

// 밝기 배열을 점 배열(1=검정)로 바꾼다.
export function toDots(gray, width, mode) {
  const dots = new Uint8Array(gray.length);
  if (mode === "threshold") {
    for (let i = 0; i < gray.length; i++) dots[i] = gray[i] < 128 ? 1 : 0;
    return dots;
  }
  const work = Float32Array.from(gray); // Floyd–Steinberg
  const height = gray.length / width;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const black = work[i] < 128;
      dots[i] = black ? 1 : 0;
      const error = work[i] - (black ? 0 : 255);
      if (x + 1 < width) work[i + 1] += (error * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) work[i + width - 1] += (error * 3) / 16;
        work[i + width] += (error * 5) / 16;
        if (x + 1 < width) work[i + width + 1] += error / 16;
      }
    }
  }
  return dots;
}

// 헤드 폭 가운데에 맞춰 1비트로 묶는다.
export function pack(dots, width) {
  const height = dots.length / width;
  const left = Math.floor((HEAD_DOTS - width) / 2);
  const out = new Uint8Array(height * ROW_BYTES);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (dots[y * width + x]) out[y * ROW_BYTES + ((left + x) >> 3)] |= 0x80 >> ((left + x) & 7);
    }
  }
  return out;
}

// 이미지를 놓을 위치. fit: "contain" | "cover"
export function place(sw, sh, dw, dh, fit) {
  const scale = fit === "cover" ? Math.max(dw / sw, dh / sh) : Math.min(dw / sw, dh / sh);
  const w = sw * scale;
  const h = sh * scale;
  return { x: (dw - w) / 2, y: (dh - h) / 2, w, h };
}
