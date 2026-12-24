"""外部ライブラリを使わず、財布を描いた PNG を生成する。"""
import pathlib
import struct
import zlib

ROOT = pathlib.Path(__file__).resolve().parent.parent


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)


def make_icon(size):
    pixels = bytearray()
    for y in range(size):
        pixels.append(0)
        for x in range(size):
            u, v = x / size, y / size
            color = (29, 101, 88)
            if .19 <= u <= .81 and .31 <= v <= .73:
                color = (245, 244, 238)
            if .25 <= u <= .72 and .26 <= v < .31:
                color = (203, 218, 186)
            if .63 <= u <= .84 and .45 <= v <= .59:
                color = (203, 218, 186)
            if (u - .73) ** 2 + (v - .52) ** 2 <= .018 ** 2:
                color = (29, 101, 88)
            pixels.extend(color)
    header = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(bytes(pixels), 9)) + chunk(b'IEND', b'')
    (ROOT / 'icons' / f'icon-{size}.png').write_bytes(data)


if __name__ == '__main__':
    (ROOT / 'icons').mkdir(exist_ok=True)
    for dimension in (180, 192, 512):
        make_icon(dimension)
        print(f'icon-{dimension}.png: {dimension} x {dimension}')
