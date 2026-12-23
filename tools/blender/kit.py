"""Small building kit for the pictures that Blender renders for the game."""
import math
import random

import bpy


def reset(samples=96):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("METAL", "OPTIX", "CUDA", "HIP"):
        try:
            prefs.compute_device_type = kind
            break
        except TypeError:
            continue
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type != "CPU"
    s.cycles.device = "GPU"
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    s.cycles.max_bounces = 8
    s.cycles.sample_clamp_indirect = 6
    s.view_settings.view_transform = "Standard"
    s.view_settings.look = "None"
    s.render.image_settings.file_format = "PNG"
    s.world = bpy.data.worlds.new("w")
    s.world.use_nodes = True
    s.world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)
    _mats.clear()
    return s


_mats = {}


def srgb(h):
    """Hex colour to linear light."""
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def mat(color, rough=0.55, metal=0.0, glow=0.0, look=None, second=None, scale=1.0, alpha=1.0):
    """Material by its numbers. `look` is wood, planks, tiles, bricks, marble or cloth."""
    if isinstance(color, int):
        color = srgb(color)
    if isinstance(second, int):
        second = srgb(second)
    key = (tuple(round(c, 3) for c in color), rough, metal, glow, look, second, scale, alpha)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(f"m{len(_mats)}")
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b = n["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Alpha"].default_value = alpha
    if glow:
        b.inputs["Emission Color"].default_value = (*color, 1)
        b.inputs["Emission Strength"].default_value = glow
    if look:
        dark = second or tuple(c * 0.55 for c in color)
        geo = n.new("ShaderNodeNewGeometry")
        mapping = n.new("ShaderNodeMapping")
        l.new(geo.outputs["Position"], mapping.inputs["Vector"])
        ramp = n.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = (*dark, 1)
        ramp.color_ramp.elements[1].color = (*color, 1)
        if look in ("wood", "cloth", "marble"):
            t = n.new("ShaderNodeTexNoise")
            t.inputs["Detail"].default_value = 6
            stretch = {"wood": (3, 3, 26), "cloth": (40, 40, 40), "marble": (1.2, 1.2, 1.2)}[look]
            mapping.inputs["Scale"].default_value = tuple(v * scale for v in stretch)
            t.inputs["Scale"].default_value = 1
            if look == "marble":
                t.inputs["Distortion"].default_value = 2.5
                ramp.color_ramp.elements[0].position = 0.38
                ramp.color_ramp.elements[1].position = 0.52
            else:
                ramp.color_ramp.elements[0].position = 0.3
                ramp.color_ramp.elements[1].position = 0.7
            l.new(mapping.outputs[0], t.inputs["Vector"])
            l.new(t.outputs[0], ramp.inputs[0])
            l.new(ramp.outputs[0], b.inputs["Base Color"])
        else:
            t = n.new("ShaderNodeTexBrick")
            w, h, gap = {"planks": (1.6, 0.14, 0.004), "tiles": (0.6, 0.6, 0.006), "bricks": (0.22, 0.075, 0.009)}[look]
            t.inputs["Brick Width"].default_value = w * scale
            t.inputs["Row Height"].default_value = h * scale
            t.inputs["Mortar Size"].default_value = gap
            t.inputs["Scale"].default_value = 1
            t.inputs["Color1"].default_value = (*color, 1)
            t.inputs["Color2"].default_value = (*dark, 1)
            t.inputs["Mortar"].default_value = tuple(c * (0.35 if look != "bricks" else 1.3) for c in color) + (1,)
            t.offset = 0.5 if look != "tiles" else 0.0
            if look == "bricks":  # upright walls: lay the courses along x + y and z
                sep = n.new("ShaderNodeSeparateXYZ")
                add = n.new("ShaderNodeMath")
                com = n.new("ShaderNodeCombineXYZ")
                l.new(geo.outputs["Position"], sep.inputs[0])
                l.new(sep.outputs[0], add.inputs[0])
                l.new(sep.outputs[1], add.inputs[1])
                l.new(add.outputs[0], com.inputs[0])
                l.new(sep.outputs[2], com.inputs[1])
                l.new(com.outputs[0], t.inputs["Vector"])
            else:
                l.new(geo.outputs["Position"], t.inputs["Vector"])
            l.new(t.outputs["Color"], b.inputs["Base Color"])
    _mats[key] = m
    return m


class Kit:
    """Collects simple shapes, one mesh per material."""

    def __init__(self, seed=1):
        self.parts = {}
        self.rng = random.Random(seed)

    def _add(self, m, verts, faces, smooth):
        v, f, s = self.parts.setdefault(m, ([], [], []))
        base = len(v)
        v.extend(verts)
        f.extend(tuple(base + i for i in q) for q in faces)
        s.extend([smooth] * len(faces))

    def box(self, x, y, z, w, d, h, m, turn=0.0, tilt=0.0):
        """Box standing on height z, middle at x, y."""
        c, s = math.cos(turn), math.sin(turn)
        ct, st = math.cos(tilt), math.sin(tilt)
        out = []
        for k in (0, 1):
            for px, py in ((-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)):
                a, b, e = px * w, py * d, k * h
                b, e = b * ct - e * st, b * st + e * ct
                out.append((x + a * c - b * s, y + a * s + b * c, z + e))
        self._add(m, out, [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], False)

    def loft(self, rings, m, sides=20, turn=0.0, at=(0, 0, 0)):
        """Rounded body through ellipses (z, middle x, middle y, half width, half depth)."""
        c, s = math.cos(turn), math.sin(turn)
        v, f = [], []
        for z, cx, cy, rx, ry in rings:
            for i in range(sides):
                a = i / sides * math.tau
                px, py = cx + math.cos(a) * rx, cy + math.sin(a) * ry
                v.append((at[0] + px * c - py * s, at[1] + px * s + py * c, at[2] + z))
        for k in range(len(rings) - 1):
            for i in range(sides):
                j = (i + 1) % sides
                f.append((k * sides + i, k * sides + j, (k + 1) * sides + j, (k + 1) * sides + i))
        f.append(tuple(reversed(range(sides))))
        f.append(tuple((len(rings) - 1) * sides + i for i in range(sides)))
        self._add(m, v, f, True)

    def tube(self, x, y, z, r, h, m, r2=None, sides=20):
        r2 = r if r2 is None else r2
        self.loft([(0, 0, 0, r, r), (h, 0, 0, r2, r2)], m, sides, 0, (x, y, z))

    def ball(self, x, y, z, r, m, squash=1.0, sides=14):
        rings = []
        for i in range(1, 10):
            a = i / 10 * math.pi
            rings.append((-math.cos(a) * r * squash, 0, 0, math.sin(a) * r, math.sin(a) * r))
        self.loft(rings, m, sides, 0, (x, y, z))

    def rod(self, a, b, r, m, sides=8):
        ax, ay, az = a
        d = [b[i] - a[i] for i in range(3)]
        n = math.sqrt(sum(q * q for q in d)) or 1
        d = [q / n for q in d]
        up = (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)
        u = (d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0])
        k = math.sqrt(sum(q * q for q in u))
        u = [q / k for q in u]
        w = (d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0])
        v = []
        for p in (a, b):
            for i in range(sides):
                t = i / sides * math.tau
                v.append(tuple(p[j] + (u[j] * math.cos(t) + w[j] * math.sin(t)) * r for j in range(3)))
        self._add(m, v, [(i, (i + 1) % sides, sides + (i + 1) % sides, sides + i) for i in range(sides)], True)

    def build(self):
        for i, (m, (v, f, s)) in enumerate(self.parts.items()):
            me = bpy.data.meshes.new(f"part{i}")
            me.from_pydata(v, [], f)
            me.materials.append(m)
            me.polygons.foreach_set("use_smooth", s)
            me.update()
            o = bpy.data.objects.new(me.name, me)
            bpy.context.collection.objects.link(o)
            if any(s):
                e = o.modifiers.new("edges", "EDGE_SPLIT")
                e.split_angle = math.radians(50)


def area_light(at, size, power, color=(1, 1, 1), aim=(0, 0, -1)):
    from mathutils import Vector

    d = bpy.data.lights.new("area", "AREA")
    d.shape = "RECTANGLE"
    d.size, d.size_y = size
    d.energy = power
    d.color = color
    o = bpy.data.objects.new("area", d)
    o.location = at
    o.rotation_euler = Vector(aim).to_track_quat("-Z", "Y").to_euler()
    o.visible_camera = False
    bpy.context.collection.objects.link(o)
    return o
