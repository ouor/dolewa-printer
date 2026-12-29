# DOLEWA D8 웹 프린터

블루투스 열전사 프린터 DOLEWA D8(`LX-D08`)로 웹 페이지에서 이미지를 바로 인쇄합니다. 라벨 한 장을 위끝부터 아래끝까지 찍고, 틈에서 뜯을 수 있게 내보냅니다. 앱 설치와 서버가 필요 없고 이미지는 브라우저 밖으로 나가지 않습니다.

**[바로 쓰기: dorewa.ouor.me](https://dorewa.ouor.me)** (PC나 Android의 Chrome, Edge). 브라우저 메뉴에서 앱으로 설치할 수 있고, 한 번 연 뒤에는 인터넷 없이도 인쇄됩니다.

![라벨 두 장을 이어 찍은 모습](notes/images/08-final.jpg)

*English: a dependency-free Web Bluetooth page that prints images on the DOLEWA D8 (LX-D08) thermal label printer, with edge-to-edge label alignment. The BLE protocol and paper-feed measurements are in [docs/protocol.md](docs/protocol.md) (Korean).*

## 직접 실행하기

Web Bluetooth를 지원하는 브라우저와 Python 3이 필요합니다.

```sh
git clone https://github.com/ouor/dolewa-printer.git
cd dolewa-printer
npm start        # 또는: python -m http.server 8088 --bind 127.0.0.1 --directory web
```

`http://localhost:8088`을 열고 이미지를 고른 뒤 **인쇄**를 누르면 기기 선택 창에 `LX-D08`이 나옵니다. 다른 곳에서 쓰려면 `web/` 폴더를 HTTPS로 올리면 됩니다. Cloudflare Workers에는 [cloudflare.config.ts](cloudflare.config.ts)의 주소를 바꾸고 `npx cf@1 deploy web`으로 올립니다. Web Bluetooth는 localhost와 HTTPS에서만 동작합니다.

프린터는 한 번에 한 곳에만 연결됩니다. 목록에 없으면 전원과 다른 앱의 연결을 확인하세요.

## 용지

| 용지 | 설정 |
|---|---|
| 틈이 있는 라벨 | **라벨**. 폭, 높이, 간격을 넣는다 |
| 영수증 용지, 연속 라벨 | **연속**. 폭만 넣으면 길이는 그림을 따른다 |

라벨은 어디서부터 찍을지 고릅니다.

- **다음 라벨**: 틈까지 넘기고 새 라벨부터. 용지를 어떻게 끼웠든 맞지만 걸쳐 있던 라벨은 버립니다.
- **남은 칸**: 지금 걸쳐 있는 라벨의 남은 부분에. 위쪽 약 7mm는 찍을 수 없고, 뜯은 자리에 따라 1.5mm까지 밀릴 수 있습니다(틈 3mm 기준).
- **이어서**: 방금 찍은 라벨 바로 다음부터. 인쇄 뒤 자동으로 선택됩니다.

라벨을 찍은 뒤 **계속 인쇄**를 누르면 버리는 라벨 없이 이어 찍습니다. 뜯기 전에는 **작업 종료**를 누르세요. 그 전에는 마지막 라벨 끝 8mm쯤이 프린터 안에 있습니다.

## 확인한 범위

- 프린터 한 대, 50×50mm 라벨(틈 3mm), 영수증용 열전사지로 시험했습니다.
- 다른 크기의 라벨, 연속 라벨, 같은 계열의 다른 기종(`LX-D02` 등)은 확인하지 않았습니다.
- 헤드 폭은 48mm입니다. 그보다 넓은 용지의 양옆은 찍히지 않습니다.

## 라벨을 끝까지 찍는 방법

헤드와 절취선이 8.3mm 떨어져 있고 되감기 명령은 찾지 못했습니다. 그래서 길이를 계산해 맞추는 대신, **프린터가 라벨 틈에서 스스로 멈추는 동작**을 씁니다. 라벨마다 작업을 하나씩 보내면 틈마다 위치가 다시 맞습니다.

- [docs/protocol.md](docs/protocol.md): BLE 명령과 용지 이송 실측값
- [notes/](notes/README.md): 실험 20개의 과정, 사진, 틀렸던 추정

## 개발

빌드 과정과 의존성이 없습니다.

```sh
npm test                                              # 가짜 프린터로 하는 시험
uv run tools/probe.py                                 # 연속 용지에서 이송 거리 측정
uv run tools/tape.py --out tape.raw                   # 영상으로 재는 눈금 띠
uv run tools/probe.py --raw tape.raw
```

| 파일 | 하는 일 |
|---|---|
| `web/app.js` | 화면과 입력 |
| `web/session.js` | 인쇄 순서와 다음 시작 자리 |
| `web/page.js` | 한 장의 크기와 그림 |
| `web/raster.js` | 밝기, 디더링, 1비트 변환 |
| `web/feed.js` | 용지 이송 계산. 헤드~절취선 같은 실측값이 여기 있다 |
| `web/printer.js` | BLE 연결과 전송 |
| `web/head.js`, `web/timer.js` | 헤드 규격, 숨은 탭에서도 늦어지지 않는 타이머 |
| `web/sw.js`, `web/manifest.webmanifest` | 앱 설치와 오프라인 사용. `web/`에 파일을 더하면 `sw.js` 목록에도 넣는다 |

## 출처와 라이선스

[MIT](LICENSE). 제조사와 관계없는 비공식 프로젝트이며, 사용에 따른 책임은 사용자에게 있습니다.

프로토콜은 아래 프로젝트들이 먼저 밝혀 둔 내용을 바탕으로 했습니다. 코드에 참고한 두 프로젝트의 고지는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있습니다.

- [amahlaka/LX-D02](https://github.com/amahlaka/LX-D02), [antoniosolismz/Pocketprint](https://github.com/antoniosolismz/Pocketprint)
- [aamonster/dolewa-d8](https://github.com/aamonster/dolewa-d8), [itakosu55/lx-printer](https://github.com/itakosu55/lx-printer), [ValdikSS/printer-driver-funnyprint](https://github.com/ValdikSS/printer-driver-funnyprint), [Dejniel/TiMini-Print](https://github.com/Dejniel/TiMini-Print)
