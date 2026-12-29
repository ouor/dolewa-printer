// 작업을 차례로 보낸다. 작업은 줄 데이터(Uint8Array), { data, feed }, 용지만 미는 거리(mm) 가운데 하나다.
const rows = (job) => job.data ?? job;

// 끝나면 다음 시작 자리를 onStart로 알린다. 도중에 실패하면 용지 위치를 모르므로 다음 라벨부터다.
export async function send(printer, { jobs, then = "next" }, { density, onProgress = () => {}, onStart = () => {} }) {
  const total = jobs.reduce((sum, job) => sum + (rows(job).length ?? 0), 0);
  let before = 0;
  let start = "next";
  try {
    for (const job of jobs) {
      if (typeof job === "number") {
        await printer.move(job);
        continue;
      }
      const { length } = rows(job);
      await printer.print(rows(job), {
        density,
        feed: job.feed,
        onProgress: (done, count) => onProgress((before + (length * done) / count) / total),
      });
      before += length;
    }
    start = then;
  } finally {
    onStart(start);
  }
}
