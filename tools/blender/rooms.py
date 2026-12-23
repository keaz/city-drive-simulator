"""Renders the rooms seen through the city's windows.

Every room is photographed from straight in front of its window, from as far away as the room is
deep. The game bends that picture as the viewer moves, so the room seems to have real depth.

    blender -b -P tools/blender/rooms.py -- raw-assets/baked [name ...]
"""
import math
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import Kit, area_light, mat, reset  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1 :]
OUT, ONLY = os.path.abspath(args[0]), set(args[1:])
os.makedirs(OUT, exist_ok=True)

WHITE, WARM = (1, 0.96, 0.9), (1, 0.78, 0.52)
GOODS = [0xB5382C, 0xD9A441, 0x2F6B4F, 0x2B4C7E, 0xE8E2D4, 0x6B4A35, 0xC96F3B, 0x8FA89B, 0x40434A, 0xD8C3A5, 0x7A2E3A, 0x4F7CAC]
BOOKS = [0x5B1E1E, 0x1F3A4D, 0x2F4A36, 0xC7B78E, 0x8C5A2B, 0x2A2A30, 0xB9B1A0, 0x73303A, 0x3D5A80, 0xA34A28, 0xD8D2C0, 0x4B5842]
CLOTH = [0x2B3440, 0xCFC6B8, 0x7D8471, 0xA65E3A, 0xE9E5DC, 0x5A6B7B, 0x8E3B3B, 0x1C1C20, 0xB79B77, 0x4E5D52, 0x9AA5AE]


def shell(k, W, H, D, floor, walls, back, ceiling):
    k.box(0, D / 2, -0.1, W, D, 0.1, floor)
    k.box(0, D / 2, H, W, D, 0.1, ceiling)
    k.box(-W / 2 - 0.05, D / 2, 0, 0.1, D, H, walls)
    k.box(W / 2 + 0.05, D / 2, 0, 0.1, D, H, walls)
    k.box(0, D + 0.05, 0, W, 0.1, H, back)
    k.box(0, D - 0.01, 0, W, 0.02, 0.12, mat(0x2A2826, 0.5))


def spots(k, xs, ys, z, color=WHITE, glow=60, r=0.055):
    for x in xs:
        for y in ys:
            k.tube(x, y, z - 0.012, r, 0.01, mat(color, glow=glow), sides=12)
            k.tube(x, y, z - 0.02, r * 1.4, 0.03, mat(0x202022, 0.4), sides=12)


def track(k, x, y0, y1, z, n, aim, color=WHITE, glow=70):
    dark = mat(0x18181A, 0.4)
    k.box(x, (y0 + y1) / 2, z - 0.05, 0.035, y1 - y0, 0.03, dark)
    for i in range(n):
        y = y0 + (i + 0.5) * (y1 - y0) / n
        k.rod((x, y, z - 0.05), (x + aim * 0.1, y, z - 0.26), 0.045, dark)
        k.ball(x + aim * 0.105, y, z - 0.265, 0.036, mat(color, glow=glow), sides=8)


def pendant(k, x, y, z, top, r=0.16, shade=0x1D1E20, color=WARM, glow=45):
    k.rod((x, y, z + r), (x, y, top), 0.006, mat(0x101010))
    k.loft([(0, 0, 0, r, r), (r * 0.5, 0, 0, r * 0.86, r * 0.86), (r, 0, 0, r * 0.18, r * 0.18)], mat(shade, 0.35, 0.3), 20, 0, (x, y, z))
    k.ball(x, y, z + r * 0.25, r * 0.5, mat(color, glow=glow))


def plant(k, x, y, z, h, pot=0xD9D4C8):
    k.loft([(0, 0, 0, h * 0.1, h * 0.1), (h * 0.26, 0, 0, h * 0.14, h * 0.14)], mat(pot, 0.6), 18, 0, (x, y, z))
    r = k.rng
    for i in range(46):
        a, up = r.random() * math.tau, r.random()
        out = h * (0.1 + 0.3 * r.random())
        p = (x + math.cos(a) * out, y + math.sin(a) * out, z + h * (0.38 + 0.6 * up))
        s = h * (0.05 + 0.04 * r.random())
        g = mat([0x2F5A2A, 0x3E6E33, 0x24491F, 0x51803F][i % 4], 0.55)
        k.loft([(-s * 0.3, 0, 0, s * 0.2, s * 0.1), (0, 0, 0, s, s * 0.45), (s * 0.3, 0, 0, s * 0.2, s * 0.1)], g, 8, a, p)
        if i % 5 == 0:
            k.rod((x, y, z + h * 0.25), p, h * 0.008, mat(0x3B4A26))


def shelf(k, x, y, z, w, d, h, rows, m, fill, face=0.0):
    """Shelf unit with its back at y, open towards the viewer; `face` turns it."""
    c, s = math.cos(face), math.sin(face)

    def at(u, v):
        return x + u * c - v * s, y + u * s + v * c

    t = 0.03
    for u in (-w / 2 + t / 2, w / 2 - t / 2):
        px, py = at(u, -d / 2)
        k.box(px, py, z, t, d, h, m, face)
    px, py = at(0, -0.01)
    k.box(px, py, z, w, 0.02, h, m, face)
    for i in range(rows + 1):
        zz = z + i * (h - t) / rows
        px, py = at(0, -d / 2)
        k.box(px, py, zz, w, d, t, m, face)
        if i < rows:
            fill(at, zz + t, w - 2 * t, d, (h - t) / rows - t, face, i)


def books(k):
    r = k.rng

    def fill(at, z, w, d, h, face, _):
        u = -w / 2
        while u < w / 2 - 0.05:
            if r.random() < 0.05:
                u += r.uniform(0.05, 0.2)
                continue
            b = r.uniform(0.02, 0.05)
            hh = min(h * 0.96, r.uniform(0.19, 0.29))
            px, py = at(u + b / 2, -d * 0.45)
            k.box(px, py, z, b * 0.94, d * 0.72, hh, mat(r.choice(BOOKS), 0.6), face)
            u += b
        return None

    return fill


def packs(k, colors=GOODS, size=(0.08, 0.2), round_share=0.35):
    r = k.rng

    def fill(at, z, w, d, h, face, _):
        u = -w / 2 + 0.02
        while u < w / 2 - 0.08:
            b = r.uniform(*size)
            hh = h * r.uniform(0.45, 0.9)
            color, n = r.choice(colors), r.randint(1, 4)
            tin = r.random() < round_share
            for _i in range(n):
                if u + b > w / 2:
                    break
                px, py = at(u + b / 2, -d * 0.5)
                if tin:
                    k.tube(px, py, z, b * 0.42, hh, mat(color, 0.35), sides=12)
                    k.tube(px, py, z + hh * 0.3, b * 0.43, hh * 0.35, mat(0xE9E4D8, 0.5), sides=12)
                else:
                    k.box(px, py, z, b * 0.92, d * 0.6, hh, mat(color, 0.5), face)
                    ex, ey = at(u + b / 2, -d * 0.8 - 0.003)
                    k.box(ex, ey, z + hh * 0.45, b * 0.6, 0.004, hh * 0.25, mat(0xEDE8DC, 0.5), face)
                u += b
            u += r.uniform(0, 0.03)

    return fill


def rail(k, x, y, length, face, z=1.65, n=None):
    """Clothes on hangers along a rail."""
    c, s = math.cos(face), math.sin(face)
    r = k.rng
    steel = mat(0x26272A, 0.3, 0.8)
    k.rod((x - c * length / 2, y - s * length / 2, z), (x + c * length / 2, y + s * length / 2, z), 0.014, steel)
    u, color = -length / 2 + 0.06, r.choice(CLOTH)
    while u < length / 2 - 0.05:
        if r.random() < 0.22:
            color = r.choice(CLOTH)
        drop, wide = r.uniform(0.7, 1.05), r.uniform(0.2, 0.24)
        m = mat(color, 0.85, look="cloth")
        px, py = x + c * u, y + s * u
        k.loft(
            [(-drop, 0, 0, 0.03, wide * 1.05), (-0.2, 0, 0, 0.026, wide), (-0.07, 0, 0, 0.024, wide * 0.92), (-0.02, 0, 0, 0.015, 0.06)],
            m, 12, face, (px, py, z),
        )
        u += r.uniform(0.045, 0.09)


def person_shape(k, x, y, turn, skin, top, legs, coat=0.0, scale=1.0, z=0.0):
    """Shop-window figure: plain body with clothes on."""
    q = scale

    def loft(rings, m):
        k.loft([(a * q, b * q, c * q, d * q, e * q) for a, b, c, d, e in rings], m, 18, turn, (x, y, z))

    for s in (-1, 1):
        loft([(0, s * 0.1, -0.03, 0.045, 0.12), (0.06, s * 0.1, 0, 0.04, 0.07), (0.12, s * 0.1, 0, 0.05, 0.055), (0.45, s * 0.095, 0, 0.06, 0.065), (0.85, s * 0.09, 0, 0.088, 0.1)], legs)
        loft([(0.78, s * 0.27, -0.03, 0.03, 0.035), (1.05, s * 0.25, 0.01, 0.037, 0.04), (1.35, s * 0.2, 0, 0.05, 0.055), (1.42, s * 0.16, 0, 0.03, 0.05)], top)
    loft([(0.82 - coat, 0, 0, 0.19 + coat * 0.12, 0.13 + coat * 0.1), (0.98, 0, 0, 0.16, 0.11), (1.12, 0, 0, 0.15, 0.1), (1.3, 0, 0, 0.18, 0.12), (1.42, 0, 0, 0.17, 0.09), (1.47, 0, 0, 0.06, 0.055)], top)
    loft([(1.46, 0, 0, 0.05, 0.05), (1.55, 0, 0.0, 0.047, 0.05), (1.58, 0, -0.02, 0.065, 0.08), (1.67, 0, -0.01, 0.078, 0.1), (1.76, 0, 0, 0.066, 0.085), (1.8, 0, 0, 0.03, 0.04)], skin)


def table(k, x, y, w, d, h, top, legs, z=0.0):
    k.box(x, y, z + h - 0.035, w, d, 0.035, top)
    for a in (-1, 1):
        for b in (-1, 1):
            k.box(x + a * (w / 2 - 0.05), y + b * (d / 2 - 0.05), z, 0.04, 0.04, h - 0.035, legs)


def chair(k, x, y, turn, m, legs, h=0.46):
    c, s = math.cos(turn), math.sin(turn)
    k.box(x, y, h, 0.42, 0.42, 0.04, m, turn)
    k.box(x - s * 0.19, y + c * 0.19, h + 0.12, 0.4, 0.03, 0.34, m, turn)
    for a in (-1, 1):
        for b in (-1, 1):
            u, v = a * 0.17, b * 0.17
            k.box(x + u * c - v * s, y + u * s + v * c, 0, 0.025, 0.025, h, legs, turn)


def sofa(k, x, y, turn, w, color):
    m = mat(color, 0.9, look="cloth")
    c, s = math.cos(turn), math.sin(turn)

    def put(u, v, z, a, b, h):
        k.box(x + u * c - v * s, y + u * s + v * c, z, a, b, h, m, turn)

    put(0, 0, 0.12, w, 0.85, 0.2)
    n = 2 if w < 1.9 else 3
    for i in range(n):
        put(-w / 2 + 0.16 + (w - 0.32) * (i + 0.5) / n, -0.05, 0.32, (w - 0.32) / n - 0.015, 0.68, 0.14)
        put(-w / 2 + 0.16 + (w - 0.32) * (i + 0.5) / n, 0.27, 0.44, (w - 0.32) / n - 0.015, 0.18, 0.36)
    for e in (-1, 1):
        put(e * (w / 2 - 0.08), 0, 0.12, 0.16, 0.85, 0.48)
    put(0, 0.38, 0.12, w, 0.12, 0.66)


def picture(k, x, y, z, w, h, seed, face=0.0):
    r = k.rng
    k.box(x, y, z, w, 0.03, h, mat(0x1E1C1A, 0.4), face)
    cols = [0xC9B79C, 0x7B8FA1, 0xB56B4B, 0x3F5B52, 0xE2DCCB, 0x9C3F34]
    c, s = math.cos(face), math.sin(face)
    k.box(x + s * 0.018, y - c * 0.018, z + 0.03, w - 0.06, 0.004, h - 0.06, mat(0xE9E4D8, 0.7), face)
    for i in range(4):
        ww, hh = w * r.uniform(0.15, 0.5), h * r.uniform(0.15, 0.5)
        u = r.uniform(-0.2, 0.2) * w
        k.box(x + u * c + s * (0.021 + i * 0.001), y + u * s - c * (0.021 + i * 0.001), z + h * r.uniform(0.12, 0.4), ww, 0.003, hh, mat(cols[(seed + i) % 6], 0.7), face)


def text_lines(k, x, y, z, w, rows, gap, m):
    r = k.rng
    for i in range(rows):
        u = -w / 2
        while u < w / 2 - 0.1:
            b = r.uniform(0.05, 0.22)
            if u + b > w / 2 * (0.75 if i % 3 else 1):
                break
            k.box(x + u + b / 2, y, z - i * gap, b, 0.004, gap * 0.36, m)
            u += b + 0.035


# --- Shops: 10 m wide, 4 m high, 7 m deep -------------------------------------------------------


def cafe(k):
    shell(k, 10, 4, 7, mat(0x8A6444, 0.45, look="planks"), mat(0x2F4A40, 0.6), mat(0xE6E0D2, 0.5, look="bricks", scale=0.9), mat(0x2B2A28, 0.8))
    wood, stone = mat(0x7B4F2E, 0.4, look="wood"), mat(0xDAD6CC, 0.2, look="marble", second=0x9C988E)
    k.box(-0.6, 4.5, 0, 6.6, 0.75, 1.02, wood)
    for i in range(22):
        k.box(-3.75 + i * 0.3, 4.11, 0.08, 0.03, 0.03, 0.9, mat(0x5B3820, 0.4))
    k.box(-0.6, 4.45, 1.02, 6.8, 0.9, 0.05, stone)
    k.box(1.4, 4.35, 1.07, 1.7, 0.55, 0.42, mat((0.9, 0.95, 0.95), 0.05, alpha=0.18))
    r = k.rng
    for i in range(2):
        k.box(1.4, 4.35, 1.1 + i * 0.19, 1.62, 0.48, 0.012, mat(0xCFCFCF, 0.2, 0.6))
        for j in range(9):
            k.ball(0.68 + j * 0.18, 4.28, 1.15 + i * 0.19, 0.055, mat(r.choice([0xB9783A, 0x8A4B22, 0xD8A55C, 0xE9D3A9]), 0.7), 0.6, 10)
    k.box(-2.2, 4.5, 1.07, 0.95, 0.5, 0.44, mat(0xB9BBBD, 0.22, 0.95))
    k.box(-2.2, 4.24, 1.2, 0.8, 0.04, 0.12, mat(0x151517, 0.3))
    for i in range(9):
        k.tube(-2.55 + i * 0.09, 4.5, 1.51, 0.035, 0.07, mat(0xF1EEE6, 0.3), 0.04, 10)
    k.box(-0.5, 6.88, 1.05, 6, 0.3, 0.05, wood)
    k.box(-0.5, 6.9, 1.6, 6, 0.22, 0.035, wood)
    k.box(-0.5, 6.9, 2.05, 6, 0.22, 0.035, wood)
    for zz in (1.1, 1.635, 2.085):
        u = -3.3
        while u < 2.4:
            h = r.uniform(0.1, 0.3)
            k.tube(u, 6.86, zz, r.uniform(0.035, 0.055), h, mat(r.choice([0x3A2A1C, 0xD9CDB4, 0x7A3B22, 0x2F4F43, 0xE9E4D8, 0x1C1C1E]), 0.3), sides=12)
            u += r.uniform(0.1, 0.2)
    for i, x in enumerate((-2.3, -0.6, 1.1)):
        k.box(x, 6.93, 2.55, 1.5, 0.04, 1.0, mat(0x17191A, 0.7))
        text_lines(k, x, 6.905, 3.4, 1.2, 7, 0.115, mat(0xE8E2D0, 0.6))
    for x in (-3.0, -1.4, 0.2, 1.8):
        pendant(k, x, 4.3, 2.45, 4, 0.19)
    dark = mat(0x1B1B1D, 0.4, 0.5)
    for x, y in ((-3.6, 2.4), (-1.2, 2.0), (3.6, 2.2), (3.9, 4.4)):
        k.tube(x, y, 0.71, 0.36, 0.03, wood, sides=28)
        k.tube(x, y, 0, 0.03, 0.71, dark, sides=10)
        k.tube(x, y, 0, 0.22, 0.02, dark)
        for a in (0.4, 0.4 + math.pi):
            chair(k, x + math.cos(a) * 0.62, y + math.sin(a) * 0.62, a - math.pi / 2, wood, dark)
        k.tube(x + 0.1, y, 0.74, 0.04, 0.07, mat(0xF1EEE6, 0.3), 0.045, 12)
        pendant(k, x, y, 2.3, 4, 0.14)
    plant(k, 4.4, 6.1, 0, 1.9)
    plant(k, -4.5, 5.9, 0, 1.7, 0x3A3A3C)
    picture(k, -4.97, 3.2, 1.5, 1.0, 0.8, 2, math.pi / 2)
    picture(k, 4.97, 3.4, 1.5, 1.2, 0.8, 1, -math.pi / 2)
    spots(k, (-3.5, 0, 3.5), (1.6, 3.2, 5.8), 4, WARM, 45)


def clothes(k):
    shell(k, 10, 4, 7, mat(0xB99B76, 0.4, look="planks"), mat(0xE7E3DB, 0.7), mat(0xD9D3C8, 0.7), mat(0xEDEBE6, 0.8))
    r = k.rng
    white, oak = mat(0xEEEBE4, 0.5), mat(0xA8855C, 0.45, look="wood")
    for x, f in ((-4.55, math.pi / 2), (4.55, -math.pi / 2)):
        for y in (2.4, 4.9):
            rail(k, x, y, 2.1, f, 1.62)
            k.box(x, y, 2.05, 0.5, 2.2, 0.04, oak)
            for i in range(9):
                k.box(x, y - 0.95 + i * 0.235, 2.09, 0.34, 0.19, r.uniform(0.08, 0.3), mat(r.choice(CLOTH), 0.85, look="cloth"))
    for x in (-2.9, 2.9):
        rail(k, x, 6.55, 2.4, 0, 1.62)
        k.box(x, 6.75, 2.05, 2.6, 0.5, 0.04, oak)
        for i in range(8):
            k.box(x - 1.1 + i * 0.3, 6.72, 2.09, 0.25, 0.34, r.uniform(0.1, 0.32), mat(r.choice(CLOTH), 0.85, look="cloth"))
    k.box(0, 6.9, 0, 2.2, 0.16, 3.2, mat(0x2B2C2E, 0.5))
    k.box(0, 6.8, 2.35, 1.3, 0.03, 0.22, mat((1, 0.93, 0.82), glow=9))
    k.box(0, 6.2, 0, 2.0, 0.6, 1.0, oak)
    k.box(0, 6.2, 1.0, 2.1, 0.7, 0.04, white)
    for x, y in ((-1.6, 3.0), (1.6, 3.0), (0, 4.4)):
        table(k, x, y, 1.6, 0.9, 0.78, oak, mat(0x222224, 0.4, 0.6))
        for i in range(4):
            for j in range(2):
                n = r.randint(3, 6)
                c = r.choice(CLOTH)
                for q in range(n):
                    k.box(x - 0.6 + i * 0.4, y - 0.2 + j * 0.42, 0.78 + q * 0.035, 0.31, 0.34, 0.032, mat(c if q % 3 else r.choice(CLOTH), 0.9, look="cloth"), r.uniform(-0.05, 0.05))
    skin = mat(0xE8E3DA, 0.35)
    person_shape(k, -3.0, 4.0, 0.3, skin, mat(0x2B3440, 0.9), mat(0xC6B79C, 0.9), 0.35)
    person_shape(k, 3.0, 4.2, -0.4, skin, mat(0xA65E3A, 0.9), mat(0x23252A, 0.9), 0.05)
    track(k, -3.2, 1.2, 6.4, 4, 6, -1)
    track(k, 3.2, 1.2, 6.4, 4, 6, 1)
    spots(k, (-1.4, 1.4), (1.8, 3.2, 4.8), 4, WHITE, 50)
    plant(k, 4.4, 6.4, 0, 1.6)


def bookshop(k):
    dark = mat(0x4A2F1D, 0.45, look="wood")
    shell(k, 10, 4, 7, mat(0x6E4B31, 0.45, look="planks"), mat(0x3B4A44, 0.7), mat(0x3B4A44, 0.7), mat(0xCFC7B6, 0.8))
    for x in (-3.75, -1.25, 1.25, 3.75):
        shelf(k, x, 6.98, 0, 2.4, 0.34, 3.1, 8, dark, books(k))
    for y in (2.2, 4.7):
        shelf(k, -4.98, y, 0, 2.4, 0.34, 3.1, 8, dark, books(k), math.pi / 2)
        shelf(k, 4.98, y, 0, 2.4, 0.34, 3.1, 8, dark, books(k), -math.pi / 2)
    r = k.rng
    for x, y in ((-1.8, 3.0), (1.8, 3.2), (0, 5.0)):
        table(k, x, y, 1.9, 1.0, 0.76, dark, dark)
        for i in range(6):
            for j in range(3):
                hh, c = 0.76, r.choice(BOOKS)
                for q in range(r.randint(1, 7)):
                    t = r.uniform(0.02, 0.035)
                    k.box(x - 0.78 + i * 0.31, y - 0.32 + j * 0.32, hh, 0.17, 0.24, t * 0.94, mat(c, 0.55), r.uniform(-0.12, 0.12))
                    hh += t
    k.box(0, 3.1, 0.005, 3.4, 3.2, 0.012, mat(0x7A2E2E, 0.95, look="cloth"))
    for x, y in ((-1.8, 3.0), (1.8, 3.2), (0, 5.0), (-3.4, 4.6), (3.4, 4.6)):
        pendant(k, x, y, 2.5, 4, 0.22, 0x2F4F43)
    for x in (-3.75, -1.25, 1.25, 3.75):
        k.box(x, 6.45, 3.3, 1.5, 0.05, 0.05, mat(0xB08D57, 0.3, 0.9))
        k.box(x, 6.45, 3.28, 1.4, 0.03, 0.02, mat(WARM, glow=30))
    k.rod((2.3, 6.2, 0), (2.3, 6.6, 3.1), 0.025, mat(0xA9814F, 0.4))
    k.rod((2.75, 6.2, 0), (2.75, 6.6, 3.1), 0.025, mat(0xA9814F, 0.4))
    for i in range(9):
        k.rod((2.3, 6.24 + i * 0.043, 0.3 + i * 0.33), (2.75, 6.24 + i * 0.043, 0.3 + i * 0.33), 0.016, mat(0xA9814F, 0.4))


def grocer(k):
    shell(k, 10, 4, 7, mat(0xCFCBC2, 0.25, look="tiles"), mat(0xE9E6DD, 0.6), mat(0x3E5B46, 0.6), mat(0xE9E9E6, 0.8))
    r = k.rng
    grey = mat(0xD5D3CC, 0.4)
    for i in range(6):
        x = -4.1 + i * 1.64
        k.box(x, 6.75, 0, 1.6, 0.5, 2.25, mat(0x2A2C2E, 0.4))
        for j in range(5):
            k.box(x, 6.55, 0.22 + j * 0.4, 1.46, 0.3, 0.02, grey)
            u = -0.68
            while u < 0.62:
                b, c = r.uniform(0.06, 0.1), r.choice([0xE9E4D8, 0x9C2F2A, 0x2F6B4F, 0xD9A441, 0x2B4C7E, 0xF3F1EA, 0xC96F3B])
                for _q in range(r.randint(2, 5)):
                    if u > 0.66:
                        break
                    k.tube(x + u, 6.46, 0.24 + j * 0.4, b * 0.42, r.uniform(0.2, 0.3), mat(c, 0.25), b * 0.2, 10)
                    u += b
        k.box(x, 6.49, 2.1, 1.5, 0.03, 0.05, mat((0.92, 0.97, 1), glow=16))
        k.box(x, 6.42, 0.2, 1.52, 0.01, 1.95, mat((0.85, 0.95, 0.95), 0.03, alpha=0.1))
    for x in (-2.4, 0.4):
        for side in (-1, 1):
            shelf(k, x + side * 0.02, 3.9, 0, 2.6, 0.42, 1.75, 5, grey, packs(k), math.pi / 2 if side < 0 else -math.pi / 2)
        k.box(x, 2.56, 0, 0.9, 0.05, 1.8, grey)
        k.box(x, 2.52, 1.25, 0.6, 0.02, 0.4, mat(0xB5382C, 0.5))
    crate = mat(0xA67C4D, 0.7, look="wood")
    fruits = [(0xD9731B, 0.045), (0xB3221B, 0.045), (0x7FA334, 0.048), (0xE2B22B, 0.05), (0x5A8F3A, 0.06), (0x7A2A55, 0.03), (0xE7D9B0, 0.055), (0xC4391F, 0.04)]
    for i in range(6):
        for j in range(2):
            x, y, z = 2.35 + i * 0.44, 2.2 + j * 0.62, 0.55 + j * 0.28
            k.box(x, y, z - 0.5 if j == 0 else 0, 0.42, 0.58, 0.5 if j == 0 else z, crate)
            c, q = r.choice(fruits)
            for a in range(int(0.38 / (q * 2))):
                for b in range(int(0.52 / (q * 2))):
                    k.ball(x - 0.19 + q + a * q * 2, y - 0.26 + q + b * q * 2, z + 0.02 + r.uniform(0, 0.03), q, mat(c, 0.4), 1, 10)
    k.box(3.4, 5.0, 0, 2.2, 0.7, 0.95, mat(0x8A6A48, 0.5, look="wood"))
    k.box(3.4, 5.0, 0.95, 2.3, 0.8, 0.04, mat(0x2A2B2D, 0.3))
    k.box(3.0, 5.0, 0.99, 0.36, 0.3, 0.3, mat(0x1C1D20, 0.3))
    for x in (-3.8, -1.0, 1.8, 4.0):
        k.box(x, 3.9, 3.35, 0.09, 4.8, 0.05, mat((0.96, 0.98, 1), glow=17))
    for x in (-3.2, 0.2, 3.4):
        k.box(x, 5.6, 2.65, 1.5, 0.03, 0.4, mat(0x2F5A40, 0.6))
        text_lines(k, x, 5.58, 2.9, 1.0, 1, 0.3, mat(0xF1EEE6, 0.6))


def phones(k):
    shell(k, 10, 4, 7, mat(0xC9C6C0, 0.2, look="tiles", scale=1.6), mat(0xEDEDEB, 0.6), mat(0x26282B, 0.5), mat(0xF1F1EF, 0.8))
    oak, r = mat(0xC9A778, 0.4, look="wood"), k.rng
    for x in (-2.6, 0.3, 3.1):
        for y in (2.5, 4.6):
            k.box(x, y, 0.82, 1.9, 0.8, 0.07, oak)
            for e in (-0.8, 0.8):
                k.box(x + e, y, 0, 0.07, 0.7, 0.82, oak)
            for i in range(5):
                u = x - 0.72 + i * 0.36
                if i % 2:
                    k.box(u, y - 0.12, 0.89, 0.3, 0.2, 0.012, mat(0xB9BBBE, 0.3, 0.8))
                    k.box(u, y, 0.9, 0.3, 0.012, 0.2, mat(r.choice([(0.2, 0.45, 0.9), (0.9, 0.5, 0.2), (0.3, 0.75, 0.6)]), glow=1.6), 0, 0.2)
                else:
                    k.box(u, y - 0.1, 0.89, 0.02, 0.02, 0.08, mat(0xD0D0D0, 0.3, 0.6))
                    k.box(u, y - 0.12, 0.95, 0.075, 0.008, 0.15, mat(r.choice([(0.5, 0.3, 0.9), (0.95, 0.6, 0.3), (0.3, 0.6, 0.95)]), glow=1.4), 0, 0.25)
    for i, c in enumerate(((0.05, 0.22, 0.75), (0.85, 0.3, 0.12), (0.1, 0.5, 0.42))):
        x = -3.1 + i * 3.1
        k.box(x, 6.93, 1.1, 2.7, 0.05, 1.7, mat(0x0C0C0E, 0.2))
        for j in range(9):
            t = j / 8
            k.box(x, 6.9, 1.15 + j * 0.178, 2.6, 0.01, 0.178, mat(tuple(a * (0.35 + 0.65 * t) + 0.25 * (1 - t) * (1 - a) for a in c), glow=1.5))
        k.box(x + 0.5, 6.885, 1.4, 0.55, 0.012, 1.1, mat(0x101114, 0.15))
        k.box(x + 0.5, 6.876, 1.44, 0.49, 0.008, 1.02, mat(tuple(1 - a * 0.7 for a in c), glow=1.7))
    for x, f in ((-4.9, math.pi / 2), (4.9, -math.pi / 2)):
        for y in (2.2, 3.7, 5.2):
            for z in (0.9, 1.5, 2.1):
                k.box(x, y, z, 0.18, 1.3, 0.03, mat(0xF6F6F4, 0.4))
                k.box(x + (0.07 if x > 0 else -0.07), y, z + 0.03, 0.01, 1.25, 0.45, mat((1, 0.98, 0.94), glow=1.4))
                for i in range(6):
                    k.box(x, y - 0.52 + i * 0.21, z + 0.03, 0.08, 0.12, r.uniform(0.1, 0.24), mat(r.choice([0x1C1D20, 0xF2F2F0, 0x3A5A8C, 0xB9BBBE]), 0.4))
    for y in (1.8, 3.4, 5.0, 6.4):
        k.box(0, y, 3.94, 8.6, 0.14, 0.04, mat((1, 0.99, 0.97), glow=9))


def bakery(k):
    shell(k, 10, 4, 7, mat(0x9B6B4A, 0.5, look="tiles", second=0x7E523A, scale=0.5), mat(0xD9C7A4, 0.7), mat(0x9A5038, 0.8, look="bricks", second=0x74382A), mat(0x3A2E26, 0.8))
    wood, r = mat(0x6A4327, 0.45, look="wood"), k.rng
    bread = [0xB9783A, 0x9C5A26, 0xD09A55, 0x8A4B22, 0xC68A48]
    k.box(-0.8, 4.4, 0, 6.6, 0.8, 0.95, wood)
    k.box(-0.8, 4.35, 0.95, 6.8, 0.95, 0.05, mat(0xE1DACB, 0.25, look="marble", second=0xB0A898))
    k.box(-1.6, 4.15, 1.0, 3.6, 0.5, 0.45, mat((0.9, 0.95, 0.95), 0.04, alpha=0.15))
    for i in range(3):
        for j in range(16):
            k.ball(-3.3 + j * 0.22, 4.05 + i * 0.12, 1.06 + i * 0.1, 0.07, mat(r.choice(bread), 0.75), 0.62, 10)
    for zz in (1.15, 1.6, 2.05, 2.5):
        k.box(-0.8, 6.7, zz, 6.4, 0.42, 0.04, wood)
        for i in range(26):
            x = -3.85 + i * 0.24
            if r.random() < 0.12:
                continue
            if zz < 1.5:
                k.loft([(0, -0.1, 0, 0.02, 0.02), (0.05, 0, 0, 0.12, 0.06), (0.1, 0.02, 0, 0.06, 0.03)], mat(r.choice(bread), 0.8), 10, r.uniform(-0.3, 0.3), (x, 6.6, zz + 0.04))
            else:
                k.ball(x, 6.6, zz + 0.11, r.uniform(0.08, 0.11), mat(r.choice(bread), 0.8), 0.7, 12)
    for i in range(5):
        x = 2.3 + i * 0.45
        k.loft([(0, 0, 0, 0.13, 0.13), (0.5, 0, 0, 0.17, 0.17)], mat(0xA8814F, 0.8, look="wood"), 14, 0, (x, 6.6, 0.9))
        for q in range(6):
            a = q / 6 * math.tau
            k.rod((x + math.cos(a) * 0.06, 6.6 + math.sin(a) * 0.06, 1.0), (x + math.cos(a) * 0.15, 6.6 + math.sin(a) * 0.1, 1.85), 0.028, mat(r.choice(bread), 0.8))
    k.box(3.2, 6.65, 0, 2.4, 0.6, 0.9, wood)
    for x in (-3.4, -1.7, 0.0, 1.7):
        pendant(k, x, 4.2, 2.35, 4, 0.2, 0xB9592F, WARM, 45)
    dark = mat(0x201E1C, 0.4, 0.3)
    for x, y in ((3.3, 2.4), (3.6, 4.4), (-3.7, 2.3)):
        table(k, x, y, 0.8, 0.8, 0.74, wood, dark)
        chair(k, x - 0.62, y, math.pi / 2, wood, dark)
        chair(k, x + 0.62, y, -math.pi / 2, wood, dark)
        pendant(k, x, y, 2.2, 4, 0.15, 0xB9592F, WARM, 38)
    k.box(-0.8, 6.93, 2.95, 4.4, 0.04, 0.75, mat(0x1A1C1B, 0.7))
    text_lines(k, -0.8, 6.905, 3.55, 3.8, 4, 0.16, mat(0xE9DFC8, 0.6))
    spots(k, (-3.4, 0, 3.4), (1.7, 3.2, 5.6), 4, WARM, 42)
    plant(k, 4.5, 6.2, 0, 1.6, 0x8A4B32)


def furniture(k):
    shell(k, 10, 4, 7, mat(0xA98C6B, 0.45, look="planks"), mat(0xDAD5CB, 0.75), mat(0x5B6B66, 0.75), mat(0xE9E6E0, 0.85))
    oak, r = mat(0x9A7048, 0.4, look="wood"), k.rng
    k.box(-2.0, 3.6, 0.004, 3.6, 2.6, 0.015, mat(0xC9BFAE, 0.95, look="cloth"))
    sofa(k, -2.0, 4.6, 0, 2.3, 0x4D6470)
    sofa(k, -3.8, 3.0, math.pi / 2, 0.95, 0xB07B45)
    k.tube(-2.0, 3.3, 0.34, 0.5, 0.04, oak, sides=32)
    k.tube(-2.0, 3.3, 0, 0.05, 0.34, mat(0x202022, 0.4))
    k.box(2.6, 4.2, 0.004, 3.2, 2.4, 0.015, mat(0x8A8F86, 0.95, look="cloth"))
    table(k, 2.6, 4.2, 2.0, 0.95, 0.75, oak, oak)
    for i in (-0.6, 0.6):
        chair(k, 2.6 + i, 3.45, math.pi, mat(0x2E3338, 0.7), oak)
        chair(k, 2.6 + i, 4.95, 0, mat(0x2E3338, 0.7), oak)
    for i in range(3):
        k.tube(2.2 + i * 0.4, 4.2, 0.75, 0.06, 0.16 + i * 0.08, mat([0xC98B6B, 0xE6E0D4, 0x6E7F78][i], 0.4), 0.035, 16)
    pendant(k, 2.6, 4.2, 2.0, 4, 0.34, 0xE8E0CF, WARM, 20)
    shelf(k, 3.4, 6.98, 0, 2.6, 0.36, 2.4, 5, oak, packs(k, [0xC98B6B, 0xE6E0D4, 0x6E7F78, 0x3E4A52, 0xB9A17C], (0.12, 0.3), 0.7))
    k.box(-2.4, 6.7, 0.25, 2.6, 0.45, 0.6, oak)
    picture(k, -3.0, 6.96, 1.5, 1.3, 1.0, 3)
    picture(k, -1.5, 6.96, 1.6, 0.8, 1.1, 5)
    for x, y, c in ((-0.4, 4.9, 0xE8E0CF), (4.4, 2.5, 0xD9CDB4), (-4.4, 5.6, 0xE8E0CF)):
        k.tube(x, y, 0, 0.14, 0.02, mat(0x202022, 0.4))
        k.rod((x, y, 0), (x, y, 1.5), 0.012, mat(0x202022, 0.4))
        k.loft([(0, 0, 0, 0.21, 0.21), (0.28, 0, 0, 0.15, 0.15)], mat(srgb_warm(c), 0.8, glow=3.2), 20, 0, (x, y, 1.45))
    plant(k, 0.7, 6.3, 0, 2.0)
    plant(k, 4.4, 6.0, 0, 1.4, 0x40464A)
    track(k, -2.0, 1.4, 6.2, 4, 5, -1, WARM, 55)
    track(k, 2.4, 1.4, 6.2, 4, 5, 1, WARM, 55)
    spots(k, (0,), (2.0, 4.0, 5.8), 4, WARM, 50)


def srgb_warm(h):
    from kit import srgb

    c = srgb(h)
    return c[0], c[1] * 0.82, c[2] * 0.6


def bank(k):
    shell(k, 10, 4, 7, mat(0xB7B2A8, 0.12, look="marble", second=0x8E897F), mat(0xD6D2CA, 0.5), mat(0x3A3F45, 0.35), mat(0xEDEBE7, 0.8))
    walnut = mat(0x5A3A25, 0.35, look="wood")
    for i in range(40):
        k.box(-4.9 + i * 0.25, 6.9, 0, 0.12, 0.08, 4, walnut)
    k.box(0, 6.8, 1.9, 2.6, 0.06, 0.7, mat(0x23272C, 0.3))
    k.ball(-0.75, 6.72, 2.25, 0.2, mat((0.95, 0.75, 0.35), glow=2.5), 1, 20)
    text_lines(k, 0.35, 6.76, 2.24, 1.3, 1, 0.4, mat((1, 0.95, 0.85), glow=4))
    k.box(0, 5.0, 0, 4.0, 0.7, 1.08, mat(0xE5E1D8, 0.15, look="marble", second=0xBDB7AB))
    k.box(0, 4.63, 0.06, 3.9, 0.02, 0.05, mat(WARM, glow=9))
    for x in (-1, 1):
        k.box(x, 5.0, 1.08, 0.5, 0.03, 0.34, mat(0x17181A, 0.3))
    for x in (-3.4, 3.4):
        k.box(x, 4.2, 0, 0.6, 0.6, 4, mat(0xCBC6BC, 0.2, look="marble", second=0xA9A498))
        sofa(k, x * 1.03, 2.9, math.pi, 1.6, 0x3C4650)
        k.tube(x * 0.72, 2.3, 0.36, 0.32, 0.03, walnut, sides=28)
        k.tube(x * 0.72, 2.3, 0, 0.03, 0.36, mat(0xB08D57, 0.3, 0.9))
        plant(k, x * 1.3, 5.9, 0, 2.1, 0x2B2D30)
        picture(k, x * 1.462, 4.8, 1.3, 1.4, 1.1, 4, math.pi / 2 if x < 0 else -math.pi / 2)
    for y in (1.9, 3.4, 4.9, 6.2):
        for x in (-3.4, -1.7, 0, 1.7, 3.4):
            k.tube(x, y, 3.985, 0.09, 0.01, mat(WHITE, glow=30))
    k.box(0, 3.1, 0.004, 2.6, 2.0, 0.015, mat(0x59636C, 0.95, look="cloth"))


# --- Rooms upstairs: 3.4 m wide, 3.2 m high, 4.6 m deep ------------------------------------------


def ceiling_grid(k, W, D, H, glow=7.0, tone=(0.97, 0.98, 1)):
    for x in (-W / 4, W / 4):
        for y in (0.9, 2.3, 3.7):
            k.box(x, y, H - 0.02, 0.3, 1.0, 0.015, mat(tone, glow=glow))
    for i in range(6):
        k.box(-W / 2 + i * W / 5, D / 2, H - 0.008, 0.02, D, 0.008, mat(0xBDBDBB, 0.6))


def desk(k, x, y, turn=0.0):
    c, s = math.cos(turn), math.sin(turn)
    dark = mat(0x1B1D20, 0.35)
    k.box(x, y, 0.7, 1.4, 0.7, 0.03, mat(0xD9D3C7, 0.45), turn)
    for e in (-0.65, 0.65):
        k.box(x + e * c, y + e * s, 0, 0.04, 0.6, 0.7, mat(0x9A9CA0, 0.4, 0.6), turn)
    for e in (-0.32, 0.32):
        px, py = x + e * c - 0.18 * s, y + e * s + 0.18 * c
        k.box(px, py, 0.88, 0.54, 0.03, 0.32, dark, turn)
        k.box(px + 0.02 * s, py - 0.02 * c, 0.9, 0.5, 0.004, 0.28, mat((0.45, 0.6, 0.8), glow=0.8), turn)
        k.box(px, py, 0.73, 0.05, 0.05, 0.16, dark, turn)
    chair(k, x + 0.65 * s, y - 0.65 * c, turn + math.pi, mat(0x26292E, 0.7), dark)
    r = k.rng
    for _ in range(3):
        k.box(x + r.uniform(-0.6, 0.6) * c, y + r.uniform(-0.6, 0.6) * s, 0.73, 0.22, 0.3, r.uniform(0.01, 0.07), mat(r.choice([0xF1EFEA, 0x3E5B7A, 0xB5653A]), 0.7), r.uniform(-0.4, 0.4))


def office_a(k):
    shell(k, 3.4, 3.2, 4.6, mat(0x5E656C, 0.9, look="cloth"), mat(0xDEDCD6, 0.7), mat(0xCBD0D2, 0.7), mat(0xEDEDEA, 0.85))
    ceiling_grid(k, 3.4, 4.6, 3.2)
    desk(k, -0.8, 1.9)
    desk(k, 0.85, 3.2)
    k.box(1.3, 4.4, 0, 0.9, 0.36, 1.5, mat(0xB9BBBD, 0.4))
    k.box(-1.1, 4.56, 0, 0.9, 0.05, 2.1, mat(0x6B5138, 0.4, look="wood"))
    plant(k, -1.4, 3.9, 0, 1.2)


def office_b(k):
    shell(k, 3.4, 3.2, 4.6, mat(0x44505A, 0.9, look="cloth"), mat(0xE5E3DD, 0.7), mat(0x33424F, 0.6), mat(0xEDEDEA, 0.85))
    ceiling_grid(k, 3.4, 4.6, 3.2, 6)
    k.box(0, 2.6, 0.7, 1.3, 2.5, 0.05, mat(0x8A6647, 0.35, look="wood"))
    k.box(0, 2.6, 0, 0.4, 1.6, 0.7, mat(0x2A2B2D, 0.4))
    for y in (1.8, 2.6, 3.4):
        chair(k, -0.95, y, math.pi / 2, mat(0x202327, 0.6), mat(0x9A9CA0, 0.3, 0.8))
        chair(k, 0.95, y, -math.pi / 2, mat(0x202327, 0.6), mat(0x9A9CA0, 0.3, 0.8))
    k.box(0, 4.55, 1.1, 1.7, 0.05, 1.0, mat(0x0E0F11, 0.2))
    k.box(0, 4.52, 1.15, 1.6, 0.01, 0.9, mat((0.25, 0.45, 0.7), glow=1.2))


def office_c(k):
    shell(k, 3.4, 3.2, 4.6, mat(0x8C8377, 0.9, look="cloth"), mat(0xE9E2D2, 0.7), mat(0xE1D8C4, 0.7), mat(0xEDEDEA, 0.85))
    ceiling_grid(k, 3.4, 4.6, 3.2, 6, (1, 0.94, 0.84))
    shelf(k, 0, 4.58, 0, 3.2, 0.34, 2.3, 6, mat(0x7A5637, 0.45, look="wood"), books(k))
    desk(k, 0.6, 2.2, math.pi)
    desk(k, -0.9, 3.4, math.pi / 2)
    picture(k, 1.68, 2.5, 1.4, 0.9, 0.7, 2, -math.pi / 2)


def office_d(k):
    shell(k, 3.4, 3.2, 4.6, mat(0x9C7D5B, 0.45, look="planks"), mat(0xF0EEE8, 0.7), mat(0xB9583A, 0.7), mat(0x3A3C3F, 0.85))
    for y in (1.4, 2.8, 4.0):
        k.box(0, y, 2.75, 2.4, 0.07, 0.05, mat((1, 0.97, 0.92), glow=14))
    desk(k, -0.7, 2.2, 0.0)
    desk(k, 0.8, 2.2, 0.0)
    desk(k, 0.0, 3.8, 0.0)
    plant(k, 1.4, 3.9, 0, 1.7)
    k.box(-1.0, 4.56, 1.2, 1.1, 0.03, 0.9, mat(0xF6F6F4, 0.3))


def home_a(k):
    shell(k, 3.4, 3.2, 4.6, mat(0x8A6644, 0.45, look="planks"), mat(0xDCCFB8, 0.8), mat(0xC9B79A, 0.8), mat(0xEFEBE2, 0.85))
    k.box(0, 2.4, 0.004, 2.4, 1.9, 0.015, mat(0x8A3F36, 0.95, look="cloth"))
    sofa(k, -0.2, 3.9, 0, 1.9, 0x7D8A80)
    table(k, -0.2, 2.6, 0.9, 0.5, 0.4, mat(0x5E3D25, 0.4, look="wood"), mat(0x5E3D25, 0.4))
    picture(k, -0.2, 4.56, 1.5, 1.1, 0.8, 1)
    k.rod((1.25, 4.1, 0), (1.25, 4.1, 1.5), 0.012, mat(0x2A2826, 0.4))
    k.loft([(0, 0, 0, 0.24, 0.24), (0.3, 0, 0, 0.16, 0.16)], mat((1, 0.72, 0.42), 0.8, glow=5), 20, 0, (1.25, 4.1, 1.45))
    pendant(k, 0, 2.3, 2.3, 3.2, 0.2, 0xE8E0CF, WARM, 26)
    plant(k, -1.4, 3.3, 0, 1.3)


def home_b(k):
    shell(k, 3.4, 3.2, 4.6, mat(0xB9A88F, 0.95, look="cloth"), mat(0xC3CCD0, 0.8), mat(0x8FA3AD, 0.8), mat(0xEFEDE8, 0.85))
    k.box(-0.3, 3.5, 0.1, 1.6, 2.0, 0.28, mat(0x7A5637, 0.45, look="wood"))
    k.box(-0.3, 3.45, 0.38, 1.56, 1.9, 0.2, mat(0xEDE8DE, 0.95, look="cloth"))
    k.box(-0.3, 3.1, 0.56, 1.62, 1.3, 0.06, mat(0x5B6F86, 0.95, look="cloth"))
    for e in (-0.38, 0.38):
        k.box(-0.3 + e, 4.2, 0.58, 0.6, 0.36, 0.14, mat(0xF4F1EA, 0.95), 0, 0.3)
    k.box(-0.3, 4.53, 0.3, 1.7, 0.08, 0.95, mat(0x5E3D25, 0.5, look="wood"))
    k.box(0.85, 4.3, 0, 0.45, 0.4, 0.5, mat(0x7A5637, 0.45, look="wood"))
    k.loft([(0, 0, 0, 0.14, 0.14), (0.2, 0, 0, 0.09, 0.09)], mat((1, 0.7, 0.4), 0.8, glow=7), 18, 0, (0.85, 4.3, 0.75))
    k.box(1.42, 2.6, 0, 0.55, 1.5, 2.3, mat(0xE6E0D4, 0.5))
    picture(k, -0.3, 4.56, 1.6, 0.9, 0.6, 3)
    pendant(k, 0, 2.3, 2.5, 3.2, 0.22, 0xE8E0CF, WARM, 18)


def home_c(k):
    shell(k, 3.4, 3.2, 4.6, mat(0xBDB6A8, 0.3, look="tiles", scale=0.7), mat(0xE9E4D8, 0.7), mat(0xDDE3DE, 0.4, look="bricks", scale=1.2), mat(0xF1EFEA, 0.85))
    white, r = mat(0x46606A, 0.45), k.rng
    k.box(0, 4.28, 0, 3.4, 0.62, 0.88, white)
    k.box(0, 4.26, 0.88, 3.4, 0.66, 0.04, mat(0xB08A5E, 0.4, look="wood"))
    k.box(-0.9, 4.42, 1.5, 1.6, 0.35, 0.8, white)
    k.box(1.1, 4.42, 1.5, 1.2, 0.35, 0.8, white)
    k.box(-0.9, 4.3, 1.47, 1.5, 0.1, 0.02, mat(WARM, glow=14))
    for i in range(7):
        k.tube(-1.4 + i * 0.4, 4.35, 0.92, 0.05, r.uniform(0.1, 0.28), mat(r.choice(GOODS), 0.35), sides=14)
    table(k, 0, 2.6, 1.3, 0.8, 0.75, mat(0xB08A5E, 0.4, look="wood"), mat(0xF1EFEA, 0.5))
    chair(k, -0.9, 2.6, math.pi / 2, mat(0xD9A441, 0.6), mat(0xB08A5E, 0.5))
    chair(k, 0.9, 2.6, -math.pi / 2, mat(0xD9A441, 0.6), mat(0xB08A5E, 0.5))
    pendant(k, 0, 2.6, 1.9, 3.2, 0.24, 0x2B2D30, WARM, 48)


def home_d(k):
    shell(k, 3.4, 3.2, 4.6, mat(0x6E4B31, 0.45, look="planks"), mat(0x46564E, 0.8), mat(0x46564E, 0.8), mat(0xE9E4D8, 0.85))
    shelf(k, -0.8, 4.58, 0, 1.6, 0.34, 2.5, 7, mat(0xB08A5E, 0.45, look="wood"), books(k))
    k.box(0.95, 4.4, 0.3, 1.2, 0.36, 0.4, mat(0x5E3D25, 0.45, look="wood"))
    k.box(0.95, 4.5, 0.85, 1.1, 0.04, 0.64, mat(0x0D0E10, 0.2))
    k.box(0.95, 4.475, 0.88, 1.05, 0.005, 0.58, mat((0.3, 0.42, 0.62), glow=1.6))
    sofa(k, 0.2, 2.5, math.pi, 1.7, 0xB07B45)
    k.rod((-1.35, 3.4, 0), (-1.35, 3.4, 1.55), 0.012, mat(0xB08D57, 0.3, 0.9))
    k.loft([(0, 0, 0, 0.22, 0.22), (0.26, 0, 0, 0.15, 0.15)], mat((1, 0.72, 0.42), 0.8, glow=6), 20, 0, (-1.35, 3.4, 1.5))
    pendant(k, 0.1, 2.2, 2.4, 3.2, 0.2, 0xE8E0CF, WARM, 22)


# Rooms with big lamps need less light in the camera.
EXPOSURE = {
    "cafe": 2.0, "bookshop": 2.0, "bakery": 2.1, "home_d": 2.0, "home_a": 1.4, "home_b": 1.5, "home_c": 1.2, "bank": 1.2,
    "grocer": -0.3, "phones": -0.6, "office_a": 0.1, "office_b": 0.4, "office_c": 0.4, "office_d": 0.1,
}  # fmt: skip
SHOPS = [cafe, clothes, bookshop, grocer, phones, bakery, furniture, bank]
ROOMS = [office_a, office_b, office_c, office_d, home_a, home_b, home_c, home_d]


def render(fn, size, W, H, D, seed):
    scene = reset(96)
    k = Kit(seed)
    fn(k)
    k.build()
    # A little daylight falls in through the window.
    area_light((0, -0.3, H * 0.6), (W, H * 0.8), W * H * 1.6, (0.8, 0.9, 1), (0, 1, -0.25))
    cam = bpy.data.cameras.new("cam")
    o = bpy.data.objects.new("cam", cam)
    bpy.context.collection.objects.link(o)
    o.location = (0, -D, H / 2)
    o.rotation_euler = (math.pi / 2, 0, 0)
    cam.sensor_fit = "HORIZONTAL"
    cam.angle = 2 * math.atan(W / 2 / D)
    cam.clip_start = 0.01
    scene.camera = o
    r = scene.render
    r.resolution_x, r.resolution_y = size
    # Pictures are squeezed to the size of their place in the atlas.
    k2 = (W / H) / (size[0] / size[1])
    r.pixel_aspect_x, r.pixel_aspect_y = (k2, 1) if k2 >= 1 else (1, 1 / k2)
    scene.view_settings.exposure = EXPOSURE.get(fn.__name__, 1.7)
    r.image_settings.color_depth = "16"
    r.filepath = os.path.join(OUT, f"room_{fn.__name__}.png")
    bpy.ops.render.render(write_still=True)
    print("DONE", fn.__name__, flush=True)


for i, fn in enumerate(SHOPS):
    if not ONLY or fn.__name__ in ONLY:
        render(fn, (768, 480), 10, 4, 7, 11 + i)
for i, fn in enumerate(ROOMS):
    if not ONLY or fn.__name__ in ONLY:
        render(fn, (384, 384), 3.4, 3.2, 4.6, 31 + i)
