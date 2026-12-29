// 1차원 바코드. 폭 1짜리 칸의 문자열("1"이 검정)을 만든다. 양옆 여백은 넣지 않는다.
import { qr } from "./qr.js";

const C128 = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 "
  + "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 "
  + "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 "
  + "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 "
  + "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 "
  + "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 "
  + "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112").split(" ");
const CODE_C = 99, CODE_B = 100, START_B = 104, START_C = 105, STOP = 106;

// 막대와 빈칸의 폭을 번갈아 적은 것을 칸으로 편다.
const bars = (widths) => [...widths].map((n, i) => (i % 2 ? "0" : "1").repeat(n)).join("");
const need = (ok, message) => { if (!ok) throw new RangeError(message); };

function code128(text) {
  need(/^[\x20-\x7e]+$/.test(text), "Code 128은 영문, 숫자, 기호만 됩니다.");
  const values = [];
  let set = null;
  for (let i = 0; i < text.length;) {
    // 숫자 두 개를 한 글자로 줄이는 C는 바꾸는 값을 치를 만큼 이어질 때만 쓴다.
    const run = /^\d*/.exec(text.slice(i))[0].length;
    const useC = set === "C" ? run >= 2 : run >= (i === 0 || i + run === text.length ? 4 : 6) || (i === 0 && run === 2 && text.length === 2);
    const next = useC && !(set !== "C" && run % 2 && i > 0) ? "C" : "B";
    if (next !== set) values.push(set === null ? (next === "C" ? START_C : START_B) : next === "C" ? CODE_C : CODE_B);
    set = next;
    if (set === "C") { values.push(Number(text.slice(i, i + 2))); i += 2; } else values.push(text.charCodeAt(i++) - 32);
  }
  values.push(values.reduce((sum, v, i) => sum + v * Math.max(1, i), 0) % 103, STOP);
  return values.map((v) => bars(C128[v])).join("");
}

const C39 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*";
const C39_WIDE = [0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064, 0x109, 0x049, 0x148, 0x019, 0x118,
  0x058, 0x00d, 0x10c, 0x04c, 0x01c, 0x103, 0x043, 0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016, 0x181, 0x0c1,
  0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4, 0x0a8, 0x0a2, 0x08a, 0x02a, 0x094];
const wide = (mask, length, w) => bars(Array.from({ length }, (_, i) => (mask >> (length - 1 - i) & 1 ? w : 1)));

function code39(text) {
  const value = text.toUpperCase();
  need(/^[0-9A-Z\-. $/+%]+$/.test(value), "Code 39는 영문 대문자, 숫자, - . $ / + % 만 됩니다.");
  return [...`*${value}*`].map((c) => wide(C39_WIDE[C39.indexOf(c)], 9, 2)).join("0");
}

const CODABAR = "0123456789-$:/.+ABCD";
const CODABAR_WIDE = [0x03, 0x06, 0x09, 0x60, 0x12, 0x42, 0x21, 0x24, 0x30, 0x48, 0x0c, 0x18, 0x45, 0x51, 0x54, 0x15, 0x1a, 0x29, 0x0b, 0x0e];

function codabar(text) {
  need(/^[0-9\-$:/.+]+$/.test(text), "Codabar는 숫자와 - $ : / . + 만 됩니다.");
  return [...`A${text}A`].map((c) => wide(CODABAR_WIDE[CODABAR.indexOf(c)], 7, 2)).join("0");
}

const EAN = "0001101 0011001 0010011 0111101 0100011 0110001 0101111 0111011 0110111 0001011".split(" ");
const PARITY = "LLLLLL LLGLGG LLGGLG LLGGGL LGLLGG LGGLLG LGGGLL LGLGLG LGLGGL LGGLGL".split(" ");
const flip = (bits) => bits.replace(/./g, (b) => 1 - b);
const EAN_SETS = { L: (d) => EAN[d], R: (d) => flip(EAN[d]), G: (d) => [...flip(EAN[d])].reverse().join("") };

// 검사 숫자가 빠졌으면 붙이고, 있으면 맞는지 본다.
function checked(text, length, name) {
  need(/^\d+$/.test(text) && (text.length === length || text.length === length - 1), `${name}은 숫자 ${length - 1}자리나 ${length}자리입니다.`);
  const body = text.slice(0, length - 1);
  const sum = [...body].reverse().reduce((total, d, i) => total + d * (i % 2 ? 1 : 3), 0);
  const full = body + (10 - (sum % 10)) % 10;
  need(text.length < length || text === full, `검사 숫자가 맞지 않습니다. 끝자리는 ${full.at(-1)}입니다.`);
  return full;
}

function ean13(full) {
  const left = [...full.slice(1, 7)].map((d, i) => EAN_SETS[PARITY[full[0]][i]](d)).join("");
  return `101${left}01010${[...full.slice(7)].map(EAN_SETS.R).join("")}101`;
}
const ean8 = (full) => `101${[...full.slice(0, 4)].map(EAN_SETS.L).join("")}01010${[...full.slice(4)].map(EAN_SETS.R).join("")}101`;

const ITF = "11331 31113 13113 33111 11313 31311 13311 11133 31131 13131".split(" ");
function itf(text) {
  need(/^(\d\d)+$/.test(text), "ITF는 짝수 자리 숫자만 됩니다.");
  const pairs = text.match(/\d\d/g).map(([a, b]) => [...ITF[a]].map((w, i) => w + ITF[b][i]).join(""));
  return bars(`1111${pairs.join("")}311`);
}

const plain = (encode) => (text) => ({ bits: encode(text), label: text });
const withCheck = (encode, length, name) => (text) => {
  const label = checked(text, length, name);
  return { bits: encode(label), label };
};

// 결과는 { bits, label }(1차원) 또는 { size, modules }(QR)
export const CODES = {
  qr,
  code128: plain(code128),
  code39: (text) => ({ bits: code39(text), label: text.toUpperCase() }), // 소문자가 없는 코드
  ean13: withCheck(ean13, 13, "EAN-13"),
  ean8: withCheck(ean8, 8, "EAN-8"),
  upca: withCheck((full) => ean13(`0${full}`), 12, "UPC-A"),
  itf: plain(itf),
  codabar: plain(codabar),
};
