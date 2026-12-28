// 숨은 탭에서는 setTimeout이 1초에 한 번으로 늦어져, 인쇄 중 다른 탭을 보면 데이터가 늦게 간다.
// 워커의 타이머는 늦어지지 않는다.
const SOURCE = "onmessage = ({ data: [id, ms] }) => setTimeout(postMessage, ms, id);";
const waiting = new Map();
let worker;
let last = 0;

function start() {
  const url = URL.createObjectURL(new Blob([SOURCE], { type: "text/javascript" }));
  const created = new Worker(url);
  URL.revokeObjectURL(url);
  created.onmessage = ({ data: id }) => {
    waiting.get(id)();
    waiting.delete(id);
  };
  return created;
}

export function sleep(ms) {
  if (typeof document === "undefined") return new Promise((resolve) => setTimeout(resolve, ms));
  worker ??= start();
  return new Promise((resolve) => {
    waiting.set(++last, resolve);
    worker.postMessage([last, ms]);
  });
}
