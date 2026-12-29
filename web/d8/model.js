// D8: 이미지 한 장을 라벨이나 연속 용지에 찍는다.
import { DOTS_PER_MM } from "../head.js";
import { D8 } from "../printer.js";
import { pack, toDots, toGray } from "../raster.js";
import { HEAD_DOTS } from "./head.js";
import { drawPage, drawRuler, layoutPage } from "./page.js";
import { ejectPlan, isOpen, printPlan, startAfterStatus } from "./session.js";

const paperOf = (field) => ({
  type: field.paper.value,
  width: field.width.valueAsNumber,
  height: field.height.valueAsNumber,
  gap: field.gap.valueAsNumber,
  start: field.start.value,
  shift: field.shift.valueAsNumber,
});

const packed = (dots, width) => pack(dots, width, HEAD_DOTS);

export const d8 = {
  printer: D8,
  storage: "dolewa-d8.settings",
  saved: ["paper", "width", "height", "gap", "start", "shift", "fit", "mode", "brightness", "contrast", "density"],
  defaults: { mode: "dither" },
  maxShift: 5,

  // 결과: { width, rows, dots, problem }
  render(field, image, turns) {
    const paper = paperOf(field);
    const isLabel = paper.type === "label";
    for (const input of [field.height, field.gap, field.shift, ...field.start]) input.disabled = !isLabel;
    document.body.classList.toggle("roll", !isLabel);
    if (!field.width.form.checkValidity()) return null;

    const page = layoutPage(paper, image, { turns, fit: field.fit.value });
    const { data } = drawPage(page.problem ? null : image, page, turns);
    const gray = toGray(data, { brightness: field.brightness.valueAsNumber, contrast: field.contrast.valueAsNumber });
    return { ...page, dots: toDots(gray, page.width, field.mode.value) };
  },

  // 미리보기의 1mm를 몇 px로 할지와 스타일 변수(mm)
  frame(field, page, room) {
    const { width, gap } = paperOf(field);
    if (!(width > 0)) return null;
    const mm = Math.min(DOTS_PER_MM, room / (width + 4));
    return { mm, canvas: (page.width / DOTS_PER_MM) * mm, vars: { w: width, h: page.rows / DOTS_PER_MM, gap: gap || 0 } };
  },

  state(field, image) {
    const paper = paperOf(field);
    return { empty: !image, open: isOpen(paper), canAlign: paper.type === "label" && !isOpen(paper) };
  },

  print: (field, page, copies) => printPlan(packed(page.dots, page.width), paperOf(field), copies),
  eject: (field) => ejectPlan(paperOf(field)),
  ruler(field) {
    const { width, rows } = layoutPage(paperOf(field), null);
    return printPlan(packed(toDots(toGray(drawRuler(width, rows).data), width, "threshold"), width), paperOf(field), 1);
  },

  startAfterStatus,
};
