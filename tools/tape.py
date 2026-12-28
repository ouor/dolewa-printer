# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "pillow>=10.1"]
# ///
"""영상으로 용지 이동을 재는 눈금 띠를 만든다. 찍은 뒤 되감아 끼우고 그 위에서 시험한다.

0mm가 먼저 나온다. 바깥부터 1mm 줄무늬, 5mm 블록, 가운데에 10mm 선과 숫자와 사선이 있다.
사선은 10mm마다 되풀이되어 한 칸 안의 위치를 읽는 데 쓴다.

사용: uv run tools/tape.py --out tape.raw --preview tape.png
      uv run tools/probe.py --raw tape.raw
"""
import argparse

import numpy as np
from PIL import Image, ImageDraw, ImageFont

WIDTH, MM = 384, 8  # 헤드 점 수, 1mm의 점 수


def load_font(path, size):
    return ImageFont.truetype(path, size) if path else ImageFont.load_default(size)


def fill(tape, left, right, rows):
    tape[rows, int(left * MM):int(right * MM)] = 1


def number(text, font):
    """옆에서 찍는 카메라에 바로 서 보이도록 돌린 숫자."""
    image = Image.new("L", (74, 64))
    ImageDraw.Draw(image).text((37, 32), text, 255, font=font, anchor="mm")
    return np.array(image.rotate(90, expand=True)) > 128


def make_tape(length, font_path=None):
    y = np.arange(length * MM)
    mm = y // MM
    tape = np.zeros((length * MM, WIDTH), np.uint8)
    for left in (0, 44.5):
        fill(tape, left, left + 3.5, mm % 2 == 0)
    for left in (4, 40.5):
        fill(tape, left, left + 3.5, mm // 5 % 2 == 0)
    # 7.5~16mm와 32~40.5mm는 센서가 지나는 줄이라 비워 둔다.
    for row in y:
        x = int(24.6 * MM + (row % (10 * MM)) / (10 * MM) * 7 * MM)
        tape[row, x - 2:x + 3] = 1
    for start in range(0, length, 10):
        top = start * MM
        tape[top:top + 3, 16 * MM:32 * MM] = 1
        glyph = number(str(start), load_font(font_path, 44 if start < 100 else 40))
        area = tape[top + 4:top + 4 + glyph.shape[0], 16 * MM + 2:16 * MM + 2 + glyph.shape[1]]
        area |= glyph[:area.shape[0]].astype(np.uint8)
    return tape


def main():
    parser = argparse.ArgumentParser(description="용지 이동을 재는 눈금 띠")
    parser.add_argument("--length", type=int, default=600, help="mm (기본 600)")
    parser.add_argument("--out", default="tape.raw", help="인쇄용 1비트 데이터")
    parser.add_argument("--preview", help="확인용 PNG")
    parser.add_argument("--font", help="숫자에 쓸 글꼴 파일")
    options = parser.parse_args()
    tape = make_tape(options.length, options.font)
    np.packbits(tape, axis=1).tofile(options.out)
    if options.preview:
        Image.fromarray((1 - tape) * 255).save(options.preview)


if __name__ == "__main__":
    main()
