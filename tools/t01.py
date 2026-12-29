"""DL-T01 시험용 연결. 실험 스크립트에서 불러 쓴다."""
import asyncio
import time

from bleak import BleakClient, BleakScanner

WRITE = "0000ffe1-0000-1000-8000-00805f9b34fb"
NOTIFY = "0000ffe2-0000-1000-8000-00805f9b34fb"
NAME = "DL-T01"
CHUNK = 96


class T01:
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

    async def job(self, raw, density=3, blank=1, pace=0.01, timeout=15, move=None):
        """raw를 96바이트씩 보낸다. 완료 알림이 오면 True. move를 주면 마지막 데이터 직후 그만큼(mm) 이동을 보낸다."""
        count = -(-len(raw) // CHUNK) + blank
        raw = raw.ljust(count * CHUNK, b"\0")
        await self.send((0x5A, 0x0C, density))
        await asyncio.sleep(0.3)
        while not self.inbox.empty():
            self.inbox.get_nowait()
        head = b"\x5a\x04" + count.to_bytes(2, "big")
        self.log(f"== {count}패킷")
        await self.send(head + b"\0\0")
        index, held, done = 0, False, False
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline and not done:
            if not held and index < count:
                await self.send(b"\x55" + index.to_bytes(2, "big") + raw[index * CHUNK:(index + 1) * CHUNK] + b"\0", quiet=True)
                index += 1
                if index == count:
                    self.log("모두 보냄")
                    if move is not None:
                        await self.send(bytes((0x5A, 0x03, move, 0, 3)) + bytes(7))
                await asyncio.sleep(pace)
            try:
                v = self.inbox.get_nowait() if not held and index < count else await asyncio.wait_for(self.inbox.get(), 1)
            except (asyncio.QueueEmpty, asyncio.TimeoutError):
                continue
            if v[1] == 0x05:
                index, held = max(0, int.from_bytes(v[2:4], "big") - 1), False
            elif v[1] == 0x08:
                held = True
            elif v[1] == 0x06:
                done = True
        await self.send(head + b"\x01\0")
        return done


async def connect(work, wait=9):
    device = await BleakScanner.find_device_by_filter(
        lambda d, a: (a.local_name or d.name or "") == NAME, timeout=wait)
    if not device:
        raise SystemExit("T01이 보이지 않음")
    async with BleakClient(device, timeout=8) as client:
        printer = T01(client)
        await client.start_notify(NOTIFY, printer.on_notify)
        await work(printer)
