// 용지 이송 계획. 길이는 mm, 결과는 프린터에 차례로 보낼 작업의 배열.
// 작업은 줄 데이터(Uint8Array)이거나 용지만 미는 거리(숫자)다.
//
// 프린터는 헤드가 라벨 사이 틈에 닿으면 데이터가 남아 있어도 멈추고 작업을 끝낸다.
// 다음 작업은 그 자리(라벨 위끝 바로 앞)에서 시작한다. 그래서 라벨마다 작업을 하나씩 보내면
// 치수 오차가 쌓이지 않는다. 연속 용지에는 틈이 없으므로 전부 한 작업으로 보낸다.
import { DOTS_PER_MM } from "../head.js";
import { ROW_BYTES } from "./head.js";

// D8 실측값(docs/protocol-d8.md)
export const HEAD_TO_TEAR = 8.3;
export const AUTO_FEED = 9.8; // 작업이 끝난 뒤 스스로 미는 거리. 틈을 만나면 거기서 멈춘다.
export const LEAD = 1.1; // 틈에서 멈춘 헤드부터 다음 라벨 위끝까지
const OVERFEED = 0.2; // 이동 명령이 더 가는 거리

const dots = (mm) => Math.round(mm * DOTS_PER_MM);
const blank = (rows) => new Uint8Array(rows * ROW_BYTES);

// 틈 가운데가 절취면에 있을 때 헤드가 들어가 있는 라벨의 깊이.
// 뜯은 끝은 틈의 어디든 될 수 있으므로 실제 깊이는 이 값에서 틈의 절반까지 벗어난다.
const depth = (gap) => Math.max(0, HEAD_TO_TEAR - gap / 2);

// 남은 칸에서 인쇄할 수 없는 위쪽 줄 수와, 뜯은 위치가 달라도 그림이 잘리지 않게 비워 둘 아래쪽 줄 수
export const restRows = ({ gap, start }) =>
  start === "rest" ? { top: dots(depth(gap)), bottom: dots(gap / 2) } : { top: 0, bottom: 0 };

// 그림의 from번째 줄이 작업 첫 줄에 오게 한다. 음수면 그만큼 빈 줄이 앞에 온다.
function job(page, from) {
  if (from >= 0) return page.slice(from * ROW_BYTES);
  const out = blank(page.length / ROW_BYTES - from);
  out.set(page, -from * ROW_BYTES);
  return out;
}

// 다음 틈까지 빈 줄로 넘긴다. 틈에서 멈추므로 한 칸보다 길게 보낸다.
const toGap = ({ height, gap }) => blank(dots(height + gap + 5));
// 틈에 멈춘 헤드에서 틈 가운데가 절취면에 오는 거리. 앞뒤 어느 쪽으로 빗나가게 뜯어도 라벨이 덜 다친다.
const eject = (gap) => Math.max(1, Math.round(LEAD + depth(gap) - OVERFEED));

// 끝나면 헤드가 틈에 멈춰 있어 "gap"으로 이어 찍을 수 있다. 뜯을 때만 ejectJobs로 내보낸다.
// start: "next" 다음 라벨부터, "rest" 내보낸 뒤 헤드 아래 라벨의 남은 부분부터, "gap" 헤드가 틈에 있음
export function labelJobs(page, { height, gap, copies = 1, start = "next", shift = 0 }) {
  const jobs = start === "next" ? [toGap({ height, gap })] : [];
  for (let i = 0; i < copies; i++) {
    const at = i === 0 && start === "rest" ? depth(gap) : -LEAD;
    jobs.push(job(page, dots(at - shift)));
  }
  return jobs;
}

// 어느 자세에서든 틈이 절취면에 오게 한다.
export const ejectJobs = ({ height, gap, start }) => (start === "gap" ? [eject(gap)] : [toGap({ height, gap }), eject(gap)]);

export function rollJobs(page, { copies = 1, between = 6 }) {
  const step = page.length + dots(between) * ROW_BYTES;
  const tail = dots(Math.max(0, HEAD_TO_TEAR + 2 - AUTO_FEED)) * ROW_BYTES;
  const out = new Uint8Array(step * (copies - 1) + page.length + tail);
  for (let i = 0; i < copies; i++) out.set(page, i * step);
  return [out];
}
