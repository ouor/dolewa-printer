import { DOTS_PER_MM } from "./head.js";
import { drawPage, drawRuler, layoutPage } from "./page.js";
import { Printer } from "./printer.js";
import { pack, toDots, toGray } from "./raster.js";
import { ejectPlan, isOpen, printPlan, send, startAfterStatus } from "./session.js";

const $ = (id) => document.getElementById(id);
const form = $("panel");
const field = form.elements;
const stage = $("stage");
const preview = $("preview");
const printer = new Printer();

let image = null; // 원본 (ImageBitmap)
let opened = 0;
let turns = 0;
let page = null; // layoutPage의 결과
let dots = null;
let busy = false;

// ── 설정 ──────────────────────────────────────────────
const STORAGE_KEY = "dolewa-d8.settings";
const SAVED = ["paper", "width", "height", "gap", "start", "shift", "fit", "mode", "brightness", "contrast", "density"];

// 저장소가 막힌 브라우저에서도 인쇄는 되어야 하므로 실패를 무시한다.
function restore() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}; } catch {}
  for (const name of SAVED) if (name in saved) field[name].value = saved[name];
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(SAVED.map((n) => [n, field[n].value])))); } catch {}
}

const paper = () => ({
  type: field.paper.value,
  width: field.width.valueAsNumber,
  height: field.height.valueAsNumber,
  gap: field.gap.valueAsNumber,
  start: field.start.value,
  shift: field.shift.valueAsNumber,
});

function setStart(start) {
  field.start.value = start;
  save();
  renderSoon();
}

// ── 미리보기 ──────────────────────────────────────────
function render() {
  const now = paper();
  const isLabel = now.type === "label";
  for (const slider of form.querySelectorAll(".slider")) {
    slider.querySelector("output").value = slider.querySelector("input").value;
  }
  for (const input of [field.height, field.gap, field.shift, ...field.start]) input.disabled = !isLabel;
  document.body.classList.toggle("roll", !isLabel);
  if (!form.checkValidity()) return update();

  const before = page?.problem;
  page = layoutPage(now, image, { turns, fit: field.fit.value });
  if (page.problem) say(page.problem, true);
  else if (before) say("");

  const pixels = drawPage(page.problem ? null : image, page, turns);
  const gray = toGray(pixels.data, { brightness: field.brightness.valueAsNumber, contrast: field.contrast.valueAsNumber });
  dots = toDots(gray, page.width, field.mode.value);
  for (let i = 0; i < dots.length; i++) {
    pixels.data.fill(dots[i] ? 30 : 255, i * 4, i * 4 + 3);
    pixels.data[i * 4 + 3] = 255;
  }
  preview.width = page.width;
  preview.height = page.rows;
  preview.getContext("2d").putImageData(pixels, 0, 0);
  resize();
  update();
}

// 미리보기 크기만 화면에 맞춘다.
function resize() {
  if (!page) return;
  const { width, gap } = paper();
  if (!(width > 0)) return;
  const mm = Math.min(DOTS_PER_MM, (stage.clientWidth - 24) / (width + 4));
  const style = stage.style;
  style.setProperty("--mm", `${mm}px`);
  style.setProperty("--w", width);
  style.setProperty("--h", page.rows / DOTS_PER_MM);
  style.setProperty("--gap", gap || 0);
  preview.style.width = `${(page.width / DOTS_PER_MM) * mm}px`;
}

let queued = false;
function renderSoon() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}

// ── 이미지 ────────────────────────────────────────────
async function open(blob) {
  if (!blob) return;
  const turn = ++opened;
  try {
    const next = await createImageBitmap(blob);
    if (turn !== opened) return next.close(); // 그사이 다른 이미지를 열었다
    image?.close();
    image = next;
    turns = 0;
    say("");
    render();
  } catch {
    if (turn === opened) say("열 수 없는 이미지입니다.", true);
  }
}

$("pick").onclick = () => $("file").click();
$("file").onchange = (e) => { open(e.target.files[0]); e.target.value = ""; };
$("rotate").onclick = () => { turns = (turns + 1) % 4; render(); };

addEventListener("paste", (e) => open([...e.clipboardData.files].find((f) => f.type.startsWith("image/"))));
addEventListener("dragover", (e) => { e.preventDefault(); stage.classList.add("drop"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) stage.classList.remove("drop"); });
addEventListener("drop", (e) => {
  e.preventDefault();
  stage.classList.remove("drop");
  open(e.dataTransfer.files[0]);
});

// ── 프린터 ────────────────────────────────────────────
const ASK_MORE = "계속 인쇄할까요?";

function say(text, error = false) {
  $("message").textContent = text;
  $("message").classList.toggle("error", error);
}

function update() {
  const { connected, status, name, supported } = printer;
  const now = paper();
  const open = isOpen(now);
  const ready = !busy && supported && form.checkValidity();
  const parts = [];
  if (status?.noPaper) parts.push("용지 없음");
  if (status?.overheated) parts.push("과열");
  if (status?.lowBattery) parts.push("배터리 부족");
  if (!parts.length) parts.push(name);
  if (status) parts.push(`${status.battery}%`);
  $("device").textContent = connected ? parts.join(" · ") : "연결 안 됨";
  if (!open && $("message").textContent === ASK_MORE) say("");
  $("connect").textContent = connected ? "연결 끊기" : "연결";
  $("connect").disabled = !supported || (busy && !connected); // 인쇄 중에 누르면 멈춘다
  $("print").textContent = open ? "계속 인쇄" : "인쇄";
  $("print").disabled = !ready || !image || Boolean(page?.problem);
  $("ruler").disabled = !ready || Boolean(page?.problem);
  $("finish").disabled = !ready || !open;
  $("align").disabled = !ready || now.type !== "label" || open;
  $("rotate").disabled = !image;
}

// 버튼 하나의 동작: 필요하면 먼저 연결하고, 실패는 한 줄로 알린다.
async function run(action) {
  if (busy) return;
  busy = true;
  say("");
  $("progress").value = 0;
  update();
  try {
    if (!printer.connected) {
      say("연결 중");
      await printer.connect();
      say("");
    }
    await action?.();
  } catch (error) {
    // NotFoundError: 기기 선택 창을 닫음
    if (error.name === "NotFoundError") say("");
    else say(error.message, true);
  } finally {
    busy = false;
    $("progress").value = 0;
    update();
    if (page?.problem && !$("message").textContent) say(page.problem, true);
  }
}

const sendPlan = (plan) => send(printer, plan, {
  density: field.density.valueAsNumber,
  onProgress: (ratio) => { $("progress").value = ratio; },
  onStart: setStart,
});

function print(pixelDots, copies) {
  const now = paper();
  const plan = printPlan(pack(pixelDots, page.width), now, copies);
  run(async () => {
    say("인쇄 중");
    await sendPlan(plan);
    say(now.type === "label" ? ASK_MORE : "인쇄 완료");
  });
}

// 틈을 절취면에 맞춘다. 작업 종료는 찍은 라벨을 뜯을 때, 틈 맞추기는 용지를 새로 끼웠을 때 쓴다.
function eject() {
  const plan = ejectPlan(paper());
  run(() => sendPlan(plan));
}

form.onsubmit = (e) => {
  e.preventDefault();
  if (!image) return;
  render();
  if (!page.problem) print(dots, field.copies.valueAsNumber);
};

$("connect").onclick = () => (printer.connected ? printer.disconnect() : run());
$("finish").onclick = eject;
$("align").onclick = eject;
$("ruler").onclick = () => {
  const { width, rows } = layoutPage(paper(), null);
  print(toDots(toGray(drawRuler(width, rows).data), width, "threshold"), 1);
};

printer.addEventListener("change", () => {
  const start = startAfterStatus(printer.status, field.start.value);
  if (!busy && start !== field.start.value) setStart(start);
  update();
});
form.addEventListener("input", () => { save(); renderSoon(); });
new ResizeObserver(resize).observe(stage);

// 설치와 오프라인 사용. 등록에 실패해도 인쇄에는 지장이 없다.
navigator.serviceWorker?.register("sw.js").catch(() => {});

restore();
render();
if (!printer.supported) say("Chrome이나 Edge에서 localhost 또는 HTTPS로 열어야 합니다.", true);
