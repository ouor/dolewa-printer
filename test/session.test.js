import assert from "node:assert/strict";
import test from "node:test";
import { layoutPage } from "../web/d8/page.js";
import { ejectPlan, isOpen, printPlan, startAfterStatus } from "../web/d8/session.js";
import { send } from "../web/send.js";

const label = { type: "label", width: 50, height: 50, gap: 3, start: "next", shift: 0 };
const roll = { ...label, type: "roll" };
const page = new Uint8Array(400 * 48);

// 보낸 일을 적는 프린터. failAt번째 일에서 실패한다.
function recorder(failAt = Infinity) {
  const log = [];
  const act = (entry) => {
    if (log.length === failAt) throw new Error("끊김");
    log.push(entry);
  };
  return {
    log,
    print: async (data, { onProgress }) => { act(`인쇄 ${data.length / 384}`); onProgress(1, 2); onProgress(2, 2); },
    move: async (mm) => act(`이동 ${mm}`),
  };
}

async function run(plan, failAt) {
  const printer = recorder(failAt);
  let start;
  const ratios = [];
  const options = { density: 4, onStart: (value) => { start = value; }, onProgress: (r) => ratios.push(r) };
  const failed = await send(printer, plan, options).then(() => false, () => true);
  return { log: printer.log, start, ratios, failed };
}

test("라벨은 찍고 나면 이어서, 작업을 끝내면 다음 라벨부터 시작한다", async () => {
  const first = await run(printPlan(page, label, 1));
  assert.deepEqual([first.start, first.log.length, first.failed], ["gap", 2, false]);
  assert.equal(first.ratios.at(-1), 1);
  const open = { ...label, start: first.start };
  assert.ok(isOpen(open));
  assert.equal((await run(printPlan(page, open, 1))).log.length, 1); // 버리는 라벨이 없다
  assert.deepEqual(await run(ejectPlan(open)), { log: ["이동 8"], start: "next", ratios: [], failed: false });
});

test("도중에 실패하면 다음 라벨부터 시작한다", async () => {
  for (const failAt of [0, 1]) {
    const result = await run(printPlan(page, { ...label, start: "gap" }, 2), failAt);
    assert.deepEqual([result.failed, result.start], [true, "next"]);
  }
  assert.equal((await run(ejectPlan({ ...label, start: "gap" }), 0)).start, "next");
});

test("연속 용지에 찍으면 이어서가 남지 않는다", async () => {
  const paper = { ...roll, start: "gap" };
  assert.equal(isOpen(paper), false);
  assert.equal((await run(printPlan(page, paper, 1))).start, "next");
});

test("용지가 떨어지면 이어서만 다음 라벨로 돌아간다", () => {
  assert.equal(startAfterStatus({ noPaper: true }, "gap"), "next");
  assert.equal(startAfterStatus({ noPaper: true }, "rest"), "rest");
  assert.equal(startAfterStatus({ noPaper: false }, "gap"), "gap");
  assert.equal(startAfterStatus(null, "gap"), "gap");
});

test("남은 칸에 찍을 자리가 모자라면 막고, 허용한 높이는 모두 찍을 수 있다", () => {
  for (let height = 5; height <= 60; height++) {
    for (const shift of [-5, 0, 5]) {
      const paper = { ...label, height, shift, start: "rest" };
      const { rows, problem } = layoutPage(paper, { width: 10, height: 10 });
      if (problem) continue;
      const { jobs } = printPlan(new Uint8Array(rows * 48), paper, 1);
      assert.ok(jobs[0].length >= 48 * 40, `높이 ${height}, 위치 ${shift}`);
    }
  }
  assert.ok(layoutPage({ ...label, height: 7, start: "rest" }, null).problem);
  assert.ok(layoutPage({ ...label, height: 10, shift: -5, start: "rest" }, null).problem);
  assert.equal(layoutPage({ ...label, start: "rest" }, null).problem, undefined);
});

test("연속 용지의 길이는 그림을 따르고 3m를 넘으면 막는다", () => {
  assert.equal(layoutPage(roll, { width: 100, height: 200 }).rows, 768);
  assert.equal(layoutPage(roll, { width: 100, height: 200 }, { turns: 1 }).rows, 192);
  assert.ok(layoutPage(roll, { width: 100, height: 18000 }).problem);
});
