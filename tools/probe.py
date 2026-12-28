# /// script
# requires-python = ">=3.10"
# dependencies = ["bleak", "pillow>=10.1"]
# ///
"""D8 용지 이송 측정. 전원이 켜지기를 기다렸다가 짧은 눈금 네 개를 찍는다. 연속 용지에서만 쓴다.

한 줄기 용지에서 읽는 값:
  용지 끝(절취면에서 뜯은 자리) ~ A 첫 줄 → 헤드~절취면 거리
  A 끝줄 ~ B 첫 줄            → 작업이 끝날 때 프린터가 스스로 미는 양
  B 끝줄 ~ C 첫 줄            → 끝나자마자 새 작업을 시작하면 그 이송이 줄어드는지
  D 끝줄 ~ 절취면             → 자동 이송량과 절취면 거리의 차이

작업의 마지막 두 줄은 찍히지 않으므로 작업마다 빈 두 줄을 덧붙인다. 그만큼(0.25mm) 끝줄 뒤가 길어진다.

사용: uv run tools/probe.py                  눈금 네 개
      uv run tools/probe.py --raw tape.raw   한 줄 48바이트로 묶은 그림(tools/tape.py)
      uv run tools/probe.py --preview 파일.png
"""
import argparse
import asyncio
import os
import sys
import time

from PIL import Image, ImageDraw, ImageFont

WRITE = "0000ffe1-0000-1000-8000-00805f9b34fb"
NOTIFY = "0000ffe2-0000-1000-8000-00805f9b34fb"
NAME = "LX-D08"
WIDTH, MM = 384, 8
PACKET = WIDTH // 8 * 2  # 두 줄
DENSITY = 4
SETTLE = 3  # 자동 이송이 끝나기까지 기다리는 초


def load_font(path, size):
    return ImageFont.truetype(path, size) if path else ImageFont.load_default(size)


def pattern(name, mm, font=None):
    """첫 줄과 끝줄이 굵은 선이고 양쪽에 1mm 눈금이 있는 막대."""
    height = mm * MM
    image = Image.new("1", (WIDTH, height), 0)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, WIDTH, 2), fill=1)
    draw.rectangle((0, height - 3, WIDTH, height), fill=1)
    for y in range(1, mm):
        length = 44 if y % 5 == 0 else 22
        draw.rectangle((0, y * MM, length, y * MM + 1), fill=1)
        draw.rectangle((WIDTH - length, y * MM, WIDTH, y * MM + 1), fill=1)
    draw.text((WIDTH // 2, height // 2), name, fill=1, anchor="mm", font=load_font(font, 44))
    return image


def crc_high(data):
    crc = 0
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021 if crc & 0x8000 else crc << 1) & 0xFFFF
    return crc >> 8


class Probe:
    def __init__(self, client):
        self.client = client
        self.inbox = asyncio.Queue()
        self.start = time.monotonic()

    def log(self, *text):
        print(f"[{time.monotonic() - self.start:7.3f}]", *text, flush=True)

    def on_notify(self, _, data):
        self.log("<-", data.hex(" "))
        self.inbox.put_nowait(bytes(data))

    async def send(self, data, quiet=False):
        if not quiet:
            self.log("->", bytes(data).hex(" "))
        await self.client.write_gatt_char(WRITE, bytes(data), response=False)

    async def expect(self, opcode, timeout=5):
        async def find():
            while (v := await self.inbox.get())[1] != opcode:
                pass
            return v
        return await asyncio.wait_for(find(), timeout)

    async def login(self):
        await self.client.start_notify(NOTIFY, self.on_notify)
        await self.send(b"\x5a\x01" + bytes(10))
        info = await self.expect(0x01)
        challenge = os.urandom(10)
        await self.send(b"\x5a\x0a" + challenge)
        await self.expect(0x0A)
        await self.send(b"\x5a\x0b" + bytes(crc_high(bytes([c]) + info[4:10]) for c in challenge))
        if (await self.expect(0x0B))[2] != 1:
            sys.exit("인증 거부")

    async def job(self, name, raw):
        count = -(-len(raw) // PACKET) + 1
        raw = raw.ljust(count * PACKET, b"\0")
        self.log(f"== {name}: {count}패킷")
        while not self.inbox.empty():
            self.inbox.get_nowait()
        head = b"\x5a\x04" + count.to_bytes(2, "big")
        await self.send(head + b"\0\0")
        index = 0
        deadline = time.monotonic() + 20 + count * 2 / MM / 4  # 가장 느린 인쇄를 4mm/s로 본다
        held = False
        while time.monotonic() < deadline:
            if not held and index < count:
                await self.send(b"\x55" + index.to_bytes(2, "big") + raw[index * PACKET:(index + 1) * PACKET] + b"\0", quiet=True)
                index += 1
                await asyncio.sleep(0.005)
            try:
                v = self.inbox.get_nowait() if not held and index < count else await asyncio.wait_for(self.inbox.get(), 1)
            except (asyncio.QueueEmpty, asyncio.TimeoutError):
                continue
            if v[1] == 0x05:
                index, held = max(0, int.from_bytes(v[2:4], "big") - 1), False
            elif v[1] == 0x08:
                held = True
            elif v[1] == 0x06:
                await self.send(head + b"\x01\0")
                return
        sys.exit("인쇄 완료 신호가 오지 않음")


async def main(options):
    from bleak import BleakClient, BleakScanner

    def wanted(device, advertisement):
        if options.address:
            return device.address.upper() == options.address.upper()
        return (advertisement.local_name or device.name or "").upper().startswith(NAME)

    raw = None
    if options.raw:
        with open(options.raw, "rb") as file:
            raw = file.read()
    print(f"{options.address or NAME}을 기다리는 중", flush=True)
    device = await BleakScanner.find_device_by_filter(wanted, timeout=options.wait)
    if not device:
        sys.exit("프린터를 찾지 못함")
    async with BleakClient(device) as client:
        probe = Probe(client)
        probe.log("연결:", device.name)
        await probe.login()
        await probe.send(bytes((0x5A, 0x0C, DENSITY - 1)))
        await asyncio.sleep(0.3)
        if raw is not None:
            await probe.job(options.raw, raw)
        else:
            for name in "ABCD":
                await probe.job(name, pattern(name, 10, options.font).tobytes())
                if name != "B":  # C는 B의 자동 이송을 기다리지 않고 보낸다
                    await asyncio.sleep(SETTLE)
        await asyncio.sleep(1)


def preview(path, font):
    sheet = Image.new("1", (WIDTH, 7 * 10 * MM), 0)
    for i, name in enumerate("ABCD"):
        sheet.paste(pattern(name, 10, font), (0, i * 20 * MM))
    sheet.convert("L").point(lambda v: 255 - v).save(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="D8 용지 이송 측정")
    parser.add_argument("--wait", type=float, default=600, help="프린터를 기다리는 초 (기본 600)")
    parser.add_argument("--address", help="프린터 주소. 없으면 처음 보이는 LX-D08에 찍는다")
    parser.add_argument("--raw", help="눈금 대신 찍을 데이터 파일")
    parser.add_argument("--font", help="글자에 쓸 글꼴 파일")
    parser.add_argument("--preview", help="찍지 않고 눈금을 PNG로 저장")
    options = parser.parse_args()
    if options.preview:
        preview(options.preview, options.font)
    else:
        asyncio.run(main(options))
