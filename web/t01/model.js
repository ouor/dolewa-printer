// T01: 폭 12mm 라벨에 글자, 코드, 이미지를 배치해 찍는다.
import { DOTS_PER_MM } from "../head.js";
import { T01 } from "../printer.js";
import { compose } from "./compose.js";
import { alignJobs, EDGE, labelJobs, toRows } from "./feed.js";
import { HEAD_DOTS } from "./head.js";

// 연하게 찍은 1차원 바코드는 휴대폰이 읽지 못했고 7에서 읽혔다.
const BARCODE_DENSITY = 7;

const isBarcode = (field) => field.type.value !== "" && field.type.value !== "qr";

export const t01 = {
  printer: T01,
  storage: "dl-t01.settings",
  saved: ["text", "weight", "align", "scale", "type", "value", "mode", "brightness", "span", "shift", "density"],
  defaults: { mode: "threshold" },
  maxShift: 3,
  fixedDensity: (field) => (isBarcode(field) ? BARCODE_DENSITY : null),

  render(field, image) {
    field.value.disabled = !field.type.value;
    for (const input of [...field.mode, field.brightness]) input.disabled = !image;
    if (!field.span.form.checkValidity()) return null;
    return {
      rows: HEAD_DOTS,
      ...compose({
        text: field.text.value.replace(/\s+$/, ""),
        bold: field.weight.value === "bold",
        align: field.align.value,
        scale: field.scale.valueAsNumber / 100,
        code: { type: field.type.value, value: field.value.value.trim() },
        image,
        mode: field.mode.value,
        brightness: field.brightness.valueAsNumber,
      }, { length: field.span.valueAsNumber, edge: EDGE }),
    };
  },

  frame(field, page, room) {
    const mm = Math.min(16, room / (field.span.valueAsNumber + 8));
    if (!(mm > 0)) return null;
    return { mm, canvas: (page.width / DOTS_PER_MM) * mm, vars: { w: page.width / DOTS_PER_MM, h: HEAD_DOTS / DOTS_PER_MM, gap: 8.5 } };
  },

  state: (field, image) => ({
    empty: !image && !field.text.value.trim() && !(field.type.value && field.value.value.trim()),
    open: false,
    canAlign: true,
  }),

  print: (field, page, copies) => ({ jobs: labelJobs(toRows(page.dots, page.width), field.shift.valueAsNumber, copies) }),
  eject: () => ({ jobs: alignJobs() }),
};
