// 화면. 기종마다 다른 용지 계산과 배치는 d8/model.js와 t01/model.js에 있다.
import { d8 } from "./d8/model.js";
import { Printer } from "./printer.js";
import { send } from "./send.js";
import { t01 } from "./t01/model.js";

const MODELS = { d8, t01 };

const $ = (id) => document.getElementById(id);
const form = $("panel");
const field = form.elements;
const stage = $("stage");
const preview = $("preview");

let model = null; // MODELS의 값
let printer = null;
let density; // 사용자가 고른 농도
let image = null; // 원본 (ImageBitmap)
let opened = 0;
let turns = 0; // 시계 방향 90° 회전 수
let page = null; // model.render의 결과
let busy = false;

const printers = new Map(Object.values(MODELS).map((one) => [one, new Printer(one.printer)]));

// ── 설정 ──────────────────────────────────────────────
const MODEL_KEY = "dolewa.model";
const initial = new Map(Object.values(MODELS).flatMap((one) => one.saved).map((name) => [name, field[name].value]));
const settings = new Map(); // 기종 → 저장된 값

// 저장소가 막힌 브라우저에서도 인쇄는 되어야 하므로 실패를 무시한다.
function load(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function save() {
  const values = { ...Object.fromEntries(model.saved.map((name) => [name, field[name].value])), density };
  settings.set(model, values);
  store(model.storage, values);
}

function use(name) {
  if (printer?.connected) printer.disconnect();
  model = MODELS[name] ?? d8;
  printer = printers.get(model);
  const id = model === t01 ? "t01" : "d8";
  field.model.value = id;
  document.body.dataset.model = id;
  document.body.classList.remove("roll");
  // 다른 기종의 입력은 숨기고, 값 검사에서도 빠지게 끈다.
  for (const part of document.querySelectorAll("[data-for]")) {
    part.hidden = part.dataset.for !== id;
    for (const input of part.querySelectorAll("input, select, textarea")) input.disabled = part.hidden;
  }
  for (const input of [...field.mode, field.brightness, field.shift]) input.disabled = false;
  field.shift.min = -model.maxShift;
  field.shift.max = model.maxShift;
  const saved = settings.get(model) ?? load(model.storage) ?? {};
  for (const key of model.saved) field[key].value = saved[key] ?? model.defaults[key] ?? initial.get(key);
  density = field.density.value;
  page = null;
  say("");
  render();
  if (!printer.supported) say("Chrome이나 Edge에서 localhost 또는 HTTPS로 열어야 합니다.", true);
}

function setStart(start) {
  if (!model.startAfterStatus) return;
  field.start.value = start;
  save();
  renderSoon();
}

// ── 미리보기 ──────────────────────────────────────────
function render() {
  const fixed = model.fixedDensity?.(field) ?? null;
  field.density.disabled = fixed !== null;
  field.density.value = fixed ?? density;
  for (const slider of form.querySelectorAll(".slider")) {
    slider.querySelector("output").value = slider.querySelector("input").value;
  }
  const next = model.render(field, image, turns);
  if (!next) return update();

  const before = page?.problem;
  page = next;
  if (page.problem) say(page.problem, true);
  else if (before) say("");

  const { width, rows, dots } = page;
  const pixels = new ImageData(width, rows);
  for (let i = 0; i < dots.length; i++) {
    pixels.data.fill(dots[i] ? 30 : 255, i * 4, i * 4 + 3);
    pixels.data[i * 4 + 3] = 255;
  }
  preview.width = width;
  preview.height = rows;
  preview.getContext("2d").putImageData(pixels, 0, 0);
  resize();
  update();
}

// 미리보기 크기만 화면에 맞춘다.
function resize() {
  const frame = page && model.frame(field, page, stage.clientWidth - 24);
  if (!frame) return;
  stage.style.setProperty("--mm", `${frame.mm}px`);
  for (const [name, value] of Object.entries(frame.vars)) stage.style.setProperty(`--${name}`, value);
  preview.style.width = `${frame.canvas}px`;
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

for (const id of ["pick", "load"]) $(id).onclick = () => $("file").click();
$("file").onchange = (e) => { open(e.target.files[0]); e.target.value = ""; };
$("rotate").onclick = () => { turns = (turns + 1) % 4; render(); };
$("clear").onclick = () => {
  opened++;
  image?.close();
  image = null;
  render();
};

addEventListener("paste", (e) => {
  const file = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
  if (file) { e.preventDefault(); open(file); }
});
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
  const { empty, open, canAlign } = model.state(field, image);
  const ready = !busy && supported && form.checkValidity();
  const blocked = !page || Boolean(page.problem);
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
  $("print").disabled = !ready || empty || blocked;
  $("ruler").disabled = !ready || blocked;
  $("finish").disabled = !ready || !open;
  $("align").disabled = !ready || !canAlign;
  $("rotate").disabled = !image;
  $("clear").disabled = !image;
  for (const radio of field.model) radio.disabled = busy;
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

const print = (plan) => run(async () => {
  say("인쇄 중");
  await sendPlan(plan);
  say(plan.then === "gap" ? ASK_MORE : "인쇄 완료");
});

// 틈을 절취면에 맞춘다. 작업 종료는 찍은 라벨을 뜯을 때, 틈 맞추기는 용지를 새로 끼웠을 때 쓴다.
function eject() {
  const plan = model.eject(field);
  run(() => sendPlan(plan));
}

form.onsubmit = (e) => {
  e.preventDefault();
  if (model.state(field, image).empty) return;
  render();
  if (page && !page.problem) print(model.print(field, page, field.copies.valueAsNumber));
};

$("connect").onclick = () => (printer.connected ? printer.disconnect() : run());
$("finish").onclick = eject;
$("align").onclick = eject;
$("ruler").onclick = () => print(model.ruler(field));

for (const [owner, one] of printers) {
  one.addEventListener("change", () => {
    if (owner !== model) return;
    const start = model.startAfterStatus?.(one.status, field.start.value);
    if (!busy && start && start !== field.start.value) setStart(start);
    update();
  });
}
form.addEventListener("input", (e) => {
  if (e.target.name === "model") {
    store(MODEL_KEY, e.target.value);
    return use(e.target.value);
  }
  if (e.target === field.density) density = field.density.value;
  save();
  renderSoon();
});
new ResizeObserver(resize).observe(stage);

// 설치와 오프라인 사용. 등록에 실패해도 인쇄에는 지장이 없다.
navigator.serviceWorker?.register("sw.js").catch(() => {});

use(load(MODEL_KEY));
