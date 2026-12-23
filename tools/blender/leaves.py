"""Renders twigs, shrubs and grass as flat pictures for the game's plants.

Each picture shows one square metre, with the stem at the bottom edge. Two sheets come out: colour
with a mask, and the direction every leaf faces.

    blender -b -P tools/blender/leaves.py -- raw-assets/baked
"""
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import reset, srgb  # noqa: E402

OUT = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
os.makedirs(OUT, exist_ok=True)
SIZE = 512


class Sheet:
    def __init__(self, seed):
        self.v, self.f, self.c = [], [], []
        self.r = random.Random(seed)

    def tri(self, pts, faces, cols):
        b = len(self.v)
        self.v += [tuple(p) for p in pts]
        self.c += cols
        self.f += [tuple(b + i for i in q) for q in faces]

    def stem(self, a, b, r0, r1, col):
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        u = d.cross(Vector((0, 0, 1)))
        u = u.normalized() if u.length > 1e-3 else Vector((1, 0, 0))
        w = d.cross(u)
        pts = []
        for p, r in ((a, r0), (b, r1)):
            for i in range(6):
                t = i / 6 * math.tau
                pts.append(p + (u * math.cos(t) + w * math.sin(t)) * r)
        self.tri(pts, [(i, (i + 1) % 6, 6 + (i + 1) % 6, 6 + i) for i in range(6)], [col] * 12)

    def leaf(self, at, turn, tilt, roll, size, shape, col, vein):
        """Leaf growing from `at` in direction `turn`, bent a little along its veins."""
        m = Matrix.Translation(at) @ Matrix.Rotation(turn, 4, "Z") @ Matrix.Rotation(tilt, 4, "Y") @ Matrix.Rotation(roll, 4, "X")
        pts, cols, faces = [Vector((0, 0, 0))], [vein], []
        n = len(shape)
        droop, fold = self.r.uniform(0.1, 0.5), self.r.uniform(0.05, 0.3)
        for ring, k in enumerate((0.5, 1.0)):
            for a, rad, ribbed in shape:
                x, y = math.cos(a) * rad * k * size, math.sin(a) * rad * k * size
                z = abs(y) * fold - droop * (x * x + y * y) / size
                pts.append(Vector((x, y, z)))
                t = 0.55 if ribbed else 0.0
                cols.append(tuple(c * (1 - t * (1 - 0.6 * ring)) + v * t * (1 - 0.6 * ring) for c, v in zip(col, vein)))
        for i in range(n - 1):
            faces.append((0, 1 + i, 2 + i))
            faces.append((1 + i, 1 + n + i, 2 + n + i, 2 + i))
        self.tri([m @ p for p in pts], faces, cols)

    def build(self):
        me = bpy.data.meshes.new("leaves")
        me.from_pydata(self.v, [], self.f)
        a = me.color_attributes.new("col", "FLOAT_COLOR", "POINT")
        a.data.foreach_set("color", [x for c in self.c for x in (*c, 1)])
        me.polygons.foreach_set("use_smooth", [True] * len(self.f))
        o = bpy.data.objects.new("leaves", me)
        bpy.context.collection.objects.link(o)
        return o


def plane_shape():
    lobes = ((0, 1.0), (0.85, 0.86), (-0.85, 0.86), (1.75, 0.5), (-1.75, 0.5))
    out = []
    for i in range(61):
        a = -2.7 + 5.4 * i / 60
        r = max(l * math.exp(-(((a - c) / 0.36) ** 2)) for c, l in lobes)
        r = max(r, 0.4 * (1 - 0.35 * max(0, abs(a) - 1.8)))
        r *= 1 + 0.05 * (1 if i % 4 < 2 else -1)
        out.append((a, r, any(abs(a - c) < 0.05 for c, _ in lobes)))
    return out


def oval_shape(wide, teeth=0.03, heart=0.0):
    """Outline seen from the stalk: x = length, y = width."""
    pts = []
    for side in (-1, 1):
        run = range(0, 17) if side < 0 else range(16, -1, -1)
        for i in run:
            t = i / 16
            w = wide * math.sin(math.pi * t**0.72) ** 0.85 * (1 + teeth * (1 if i % 2 else -1))
            x = t - heart * math.sin(math.pi * min(t * 3, 1)) * 0.5 * (1 - t)
            pts.append((x, side * w))
    return [(math.atan2(y, x if abs(x) + abs(y) > 1e-6 else 1e-6), math.hypot(x, y), abs(y) < 0.02) for x, y in pts]


def tone(r, greens, spread=0.12):
    c = srgb(r.choice(greens))
    k = r.uniform(1 - spread * 2, 1 + spread * 2)
    warm = r.uniform(-spread, spread)
    return (c[0] * k * (1 + warm), c[1] * k, c[2] * k * (1 - warm))


BARK = srgb(0x5A4A38)


def twig(s, shape, greens, size, count, side, angle=0.85, reach=0.62):
    """A main shoot with side shoots, leaves on both sides of each."""
    r = s.r
    y = -0.5
    x = 0.0
    main = [Vector((0, -0.5, 0))]
    for i in range(6):
        y += 0.135
        x += r.uniform(-0.02, 0.02)
        main.append(Vector((x, y, r.uniform(-0.02, 0.02))))
    for i in range(6):
        s.stem(main[i], main[i + 1], 0.0075 - i * 0.001, 0.0068 - i * 0.001, BARK)
    shoots = [(main[5], main[6], 1.0)]
    for i in range(side):
        t = (i + 0.7) / side * 5.4
        k = int(t)
        p = main[k].lerp(main[k + 1], t - k)
        d = (1 if i % 2 else -1) * r.uniform(angle - 0.2, angle + 0.25)
        long = reach * (1 - 0.5 * i / side) * r.uniform(0.75, 1.05)
        q = p + Vector((math.sin(d) * long, math.cos(d) * long, r.uniform(-0.06, 0.06)))
        q.x = max(-0.42, min(0.42, q.x))
        q.y = min(0.4, q.y)
        mid = p.lerp(q, 0.5) + Vector((0, 0.02, 0.01))
        s.stem(p, mid, 0.004, 0.003, BARK)
        s.stem(mid, q, 0.003, 0.0018, BARK)
        shoots += [(p, mid, 0.8), (mid, q, 1.2)]
    total = sum((b - a).length * w for a, b, w in shoots)
    for a, b, w in shoots:
        n = max(1, round(count * (b - a).length * w / total))
        run = math.atan2(b.y - a.y, b.x - a.x)
        for i in range(n):
            p = a.lerp(b, (i + r.random()) / n)
            turn = run + (1 if i % 2 else -1) * r.uniform(0.35, 1.35)
            l = size * r.uniform(0.7, 1.15)
            stalk = l * 0.28
            q = p + Vector((math.cos(turn) * stalk, math.sin(turn) * stalk, r.uniform(-0.03, 0.05)))
            ends = q + Vector((math.cos(turn) * l, math.sin(turn) * l, 0))
            if max(abs(ends.x), abs(ends.y)) > 0.495:
                turn += math.pi * 0.6 * (-1 if ends.x * math.sin(turn) > 0 else 1)
                q = p
                ends = q + Vector((math.cos(turn) * l, math.sin(turn) * l, 0))
                if max(abs(ends.x), abs(ends.y)) > 0.495:
                    continue
            c = tone(r, greens)
            s.stem(p, q, 0.0014, 0.001, tuple(v * 1.2 for v in c))
            s.leaf(q, turn, r.uniform(-0.55, 0.35), r.uniform(-0.75, 0.75), l, shape, c, tuple(min(1, v * 1.7 + 0.03) for v in c))


def hedge(s, shape, greens, size, stems, count):
    r = s.r
    for i in range(stems):
        x0 = r.uniform(-0.36, 0.36)
        top = r.uniform(0.1, 0.42) * (1 - 0.5 * abs(x0))
        a = Vector((x0, -0.5, r.uniform(-0.05, 0.05)))
        b = Vector((max(-0.44, min(0.44, x0 * 1.15 + r.uniform(-0.08, 0.08))), top, r.uniform(-0.05, 0.05)))
        s.stem(a, b, 0.004, 0.002, BARK)
        for k in range(count):
            p = a.lerp(b, 0.12 + 0.88 * k / count)
            turn = math.pi / 2 + (1 if k % 2 else -1) * r.uniform(0.3, 1.2)
            l = size * r.uniform(0.7, 1.2)
            if abs(p.x + math.cos(turn) * l) > 0.495:
                continue
            c = tone(r, greens)
            s.leaf(p, turn, r.uniform(-0.6, 0.3), r.uniform(-0.8, 0.8), l, shape, c, tuple(min(1, v * 1.5 + 0.02) for v in c))


def blades(s, n, tall, greens, wide=0.006, heads=0, head=None):
    r = s.r
    for i in range(n):
        x = r.gauss(0, 0.13)
        x = max(-0.32, min(0.32, x))
        h = tall * r.uniform(0.45, 1)
        lean = max(-0.46, min(0.46, x + r.gauss(x * 0.7, 0.14))) - x
        z = r.uniform(-0.1, 0.1)
        c = tone(r, greens, 0.16)
        pts, cols = [], []
        for k in range(8):
            t = k / 7
            w = wide * (1 - t**2.2) * r.uniform(0.9, 1.1)
            p = Vector((x + lean * t * t, -0.5 + h * (t - 0.18 * abs(lean) * t * t), z + 0.05 * t))
            pts += [p + Vector((-w, 0, 0)), p + Vector((w, 0, 0.004))]
            cols += [tuple(v * (0.45 + 0.55 * t) for v in c)] * 2
        s.tri(pts, [(k * 2, k * 2 + 1, k * 2 + 3, k * 2 + 2) for k in range(7)], cols)
        if i < heads:
            tip = pts[-1]
            for q in range(46):
                p = tip + Vector((r.gauss(0, 0.012), -q / 46 * 0.17, r.gauss(0, 0.012)))
                hc = tone(r, head, 0.2)
                s.leaf(p, r.uniform(0, math.tau), r.uniform(-1, 1), r.uniform(-1, 1), 0.016, oval_shape(0.34), hc, hc)


def shade(normals):
    m = bpy.data.materials.new("m")
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    out, em = n.new("ShaderNodeOutputMaterial"), n.new("ShaderNodeEmission")
    l.new(em.outputs[0], out.inputs[0])
    if normals:
        g = n.new("ShaderNodeNewGeometry")
        a = n.new("ShaderNodeVectorMath")
        a.operation = "MULTIPLY_ADD"
        a.inputs[1].default_value = a.inputs[2].default_value = (0.5, 0.5, 0.5)
        l.new(g.outputs["Normal"], a.inputs[0])
        l.new(a.outputs[0], em.inputs[0])
    else:
        c, ao, mx = n.new("ShaderNodeAttribute"), n.new("ShaderNodeAmbientOcclusion"), n.new("ShaderNodeMix")
        c.attribute_name = "col"
        ao.inputs["Distance"].default_value = 0.12
        ao.samples = 16
        ramp = n.new("ShaderNodeMapRange")
        ramp.inputs["To Min"].default_value = 0.34
        l.new(ao.outputs["AO"], ramp.inputs["Value"])
        mul = n.new("ShaderNodeVectorMath")
        mul.operation = "SCALE"
        l.new(c.outputs["Color"], mul.inputs[0])
        l.new(ramp.outputs[0], mul.inputs["Scale"])
        l.new(mul.outputs[0], em.inputs[0])
        n.remove(mx)
    return m


PLANE = [0x5F7F35, 0x54742F, 0x6E8B3C, 0x4B6A2C, 0x7A9444]
LIME = [0x55752E, 0x48682A, 0x658437, 0x3F5C26, 0x71903E]
BOX = [0x3E5A28, 0x344E22, 0x4C6B2E, 0x5A7A35]
LAUREL = [0x35542A, 0x2C4824, 0x446634, 0x52763A]
STRAW = [0x7C8F45, 0x93A257, 0x68803A, 0xA9AF6A]

TILES = [
    lambda s: twig(s, plane_shape(), PLANE, 0.125, 74, 7),
    lambda s: twig(s, plane_shape(), PLANE, 0.115, 82, 8, 0.95, 0.56),
    lambda s: twig(s, oval_shape(0.38, 0.05, 0.12), LIME, 0.085, 150, 9),
    lambda s: twig(s, oval_shape(0.3, 0.05), LIME, 0.08, 165, 10, 0.75, 0.66),
    lambda s: hedge(s, oval_shape(0.32, 0.0), BOX, 0.045, 34, 38),
    lambda s: blades(s, 170, 0.92, STRAW, 0.0055, 26, [0xC9B98A, 0xB7A577, 0xD8CCA4]),
    lambda s: (hedge(s, oval_shape(0.12, 0.0), [0x6B8250, 0x5B7245], 0.085, 26, 16), blades(s, 46, 0.95, [0x6B8250], 0.003, 46, [0x6A4FA3, 0x7E62B8, 0x58418F, 0x9378C9])),
    lambda s: hedge(s, oval_shape(0.24, 0.0), LAUREL, 0.1, 22, 19),
]

for pas in ("color", "normal"):
    scene = reset(48 if pas == "color" else 24)
    scene.cycles.use_denoising = False
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "16"
    scene.view_settings.view_transform = "Standard" if pas == "color" else "Raw"
    m = shade(pas == "normal")
    for i, make in enumerate(TILES):
        s = Sheet(40 + i)
        make(s)
        o = s.build()
        o.data.materials.append(m)
        o.location = (i % 4 + 0.5, 1.5 - i // 4, 0)
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    cam.ortho_scale = 4
    c = bpy.data.objects.new("cam", cam)
    c.location = (2, 1, 5)
    bpy.context.collection.objects.link(c)
    scene.camera = c
    scene.render.resolution_x, scene.render.resolution_y = SIZE * 4, SIZE * 2
    scene.render.filepath = os.path.join(OUT, f"leaves_{pas}.png")
    bpy.ops.render.render(write_still=True)
    print("DONE", pas, flush=True)
