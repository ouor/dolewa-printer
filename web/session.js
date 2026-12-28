// 인쇄 한 번과 작업(이어 찍는 여러 번)의 흐름. 화면 요소는 다루지 않는다.
//
// paper: { type: "label" | "roll", width, height, gap, start, shift }
// start는 다음 인쇄를 시작할 자리다(feed.js의 labelJobs). "gap"이면 찍은 라벨을 아직 내보내지 않은 상태다.
import { ejectJobs, labelJobs, rollJobs } from "./feed.js";

export const isOpen = (paper) => paper.type === "label" && paper.start === "gap";

// 모두 { jobs, then }. then은 끝까지 성공했을 때의 시작 자리다.
export const printPlan = (page, paper, copies) =>
  paper.type === "label"
    ? { jobs: labelJobs(page, { ...paper, copies }), then: "gap" }
    : { jobs: rollJobs(page, { copies }), then: "next" };

export const ejectPlan = (paper) => ({ jobs: ejectJobs(paper), then: "next" });

// 용지를 갈면 헤드가 더는 틈에 있지 않다.
export const startAfterStatus = (status, start) => (status?.noPaper && start === "gap" ? "next" : start);

// 끝나면 다음 시작 자리를 onStart로 알린다. 도중에 실패하면 용지 위치를 모르므로 다음 라벨부터다.
export async function send(printer, { jobs, then }, { density, onProgress = () => {}, onStart }) {
  const total = jobs.reduce((sum, job) => sum + (job.length ?? 0), 0);
  let before = 0;
  let start = "next";
  try {
    for (const job of jobs) {
      if (typeof job === "number") {
        await printer.move(job);
        continue;
      }
      await printer.print(job, {
        density,
        onProgress: (done, count) => onProgress((before + (job.length * done) / count) / total),
      });
      before += job.length;
    }
    start = then;
  } finally {
    onStart(start);
  }
}
