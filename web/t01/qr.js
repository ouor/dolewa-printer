// QR 코드(ISO/IEC 18004), 바이트 모드, 버전 1~6. 폭 12mm 라벨에는 그보다 큰 것이 들어가지 않는다.

// 버전마다 [전체 코드워드, 묶음당 오류 정정 코드워드, 묶음 수]. 버전 1~6은 묶음 크기가 모두 같다.
const BLOCKS = {
  M: [[26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4]],
  L: [[26, 7, 1], [44, 10, 1], [70, 15, 1], [100, 20, 1], [134, 26, 1], [172, 18, 2]],
};
const LEVEL_BITS = { L: 1, M: 0 };

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
}

function errorWords(data, count) {
  let generator = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(generator.length + 1).fill(0);
    generator.forEach((g, j) => {
      next[j] ^= g;
      if (g) next[j + 1] ^= EXP[LOG[g] + i];
    });
    generator = next;
  }
  const rest = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i];
    if (lead) for (let j = 0; j <= count; j++) if (generator[j]) rest[i + j] ^= EXP[LOG[generator[j]] + LOG[lead]];
  }
  return rest.slice(data.length);
}

function codewords(bytes, [total, ecc, blocks]) {
  const capacity = total - ecc * blocks;
  let bits = `0100${bytes.length.toString(2).padStart(8, "0")}`;
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  bits += "0".repeat(Math.min(4, capacity * 8 - bits.length));
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  const size = capacity / blocks;
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
  const checks = parts.map((part) => errorWords(part, ecc));
  const weave = (lists) => lists[0].flatMap((_, i) => lists.map((list) => list[i]));
  return [...weave(parts), ...weave(checks)];
}

const MASKS = [
  (x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3),
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
];

function draw(version, words, level, mask) {
  const size = version * 4 + 17;
  const cells = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);
  const set = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    cells[y * size + x] = dark ? 1 : 0;
    fixed[y * size + x] = 1;
  };

  for (let i = 0; i < size; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const ring = Math.max(Math.abs(x), Math.abs(y));
      set(cx + x, cy + y, ring !== 2 && ring !== 4);
    }
  }
  if (version > 1) {
    const c = size - 7;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(c + x, c + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }

  const kind = (LEVEL_BITS[level] << 3) | mask;
  let rest = kind;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
  const format = ((kind << 10) | rest) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = (format >> i) & 1;
    if (i < 6) set(8, i, dark); else if (i < 8) set(8, i + 1, dark); else if (i === 8) set(7, 8, dark); else set(14 - i, 8, dark);
    if (i < 8) set(size - 1 - i, 8, dark); else set(8, size - 15 + i, dark);
  }
  set(8, size - 8, 1);

  let bit = 0;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const y = (right + 1) & 2 ? step : size - 1 - step;
      for (const x of [right, right - 1]) {
        if (fixed[y * size + x]) continue;
        const dark = bit < words.length * 8 ? (words[bit >> 3] >> (7 - (bit & 7))) & 1 : 0;
        bit++;
        cells[y * size + x] = dark ^ (MASKS[mask](x, y) === 0 ? 1 : 0);
      }
    }
  }
  return { size, modules: cells };
}

// 표준의 감점 규칙. 낮을수록 읽기 쉽다.
function penalty({ size, modules }) {
  let score = 0;
  for (const at of [(i, j) => modules[i * size + j], (i, j) => modules[j * size + i]]) {
    for (let i = 0; i < size; i++) {
      let line = "";
      for (let j = 0; j < size; j++) line += at(i, j);
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
      for (const finder of ["10111010000", "00001011101"]) for (let k = line.indexOf(finder); k >= 0; k = line.indexOf(finder, k + 1)) score += 40;
    }
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
    const i = y * size + x;
    if (modules[i] === modules[i + 1] && modules[i] === modules[i + size] && modules[i] === modules[i + size + 1]) score += 3;
  }
  const dark = modules.reduce((a, b) => a + b, 0) / modules.length;
  return score + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}

// 가장 작은 버전을 고르고, 같은 버전이면 오류 정정이 센 M을 쓴다.
export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  for (let version = 1; version <= 6; version++) {
    for (const level of ["M", "L"]) {
      const blocks = BLOCKS[level][version - 1];
      if (bytes.length + 2 > blocks[0] - blocks[1] * blocks[2]) continue;
      const words = codewords(bytes, blocks);
      const drawn = MASKS.map((_, mask) => draw(version, words, level, mask));
      return drawn.reduce((best, one) => (penalty(one) < penalty(best) ? one : best));
    }
  }
  throw new RangeError("QR에 넣기에는 내용이 너무 깁니다.");
}
