// `cf deploy web`: web/ 폴더를 그대로 정적 자산으로 올린다. 다른 계정에서는 domains를 바꾼다.
export default {
  worker: {
    name: "dolewa-printer",
    compatibilityDate: "2026-09-21",
    domains: ["dorewa.ouor.me"],
  },
};
