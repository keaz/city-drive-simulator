# Reads the people of Microsoft's Rocketbox library (MIT licence) in Blender and writes what `people.mjs` needs:
# their shapes with the bones that move each corner, and one walking step as bone matrices.
#
#   blender -b --python-exit-code 1 -P tools/people.py -- <folder with the people> <folder to write to>
import json
import sys

import bpy
import numpy as np

SOURCE, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
PEOPLE = ['Female_Adult_01', 'Male_Adult_01', 'Business_Female_01', 'Business_Male_02', 'Female_Adult_05', 'Male_Adult_05', 'Female_Child_01', 'Male_Child_01']
WALKS = {'Female': 'f_walk_neutral.max', 'Male': 'm_walk_neutral.max'}
BONES = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'] + [f'{s} {b}' for s in 'LR' for b in ('Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Thigh', 'Calf', 'Foot', 'Toe0')]
PARENT = {'Spine': 'Pelvis', 'Spine1': 'Spine', 'Spine2': 'Spine1', 'Neck': 'Spine2', 'Head': 'Neck'}
for s in 'LR':
    PARENT |= {f'{s} Clavicle': 'Neck', f'{s} UpperArm': f'{s} Clavicle', f'{s} Forearm': f'{s} UpperArm', f'{s} Hand': f'{s} Forearm', f'{s} Thigh': 'Pelvis', f'{s} Calf': f'{s} Thigh', f'{s} Foot': f'{s} Calf', f'{s} Toe0': f'{s} Foot'}
LEGS = ('Thigh', 'Calf', 'Foot', 'Toe0')
FRAMES = 32
# Blender: z up, people look along -y. The game: y up, they look along +z.
TO_GAME = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]], float)


def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    return next(o for o in new if o.type == 'ARMATURE'), next((o for o in new if o.type == 'MESH'), None)


def short(name):
    return name.split(' ', 1)[1] if ' ' in name else name


def pure(m):
    """The turn in a matrix, without its scale."""
    u, _, v = np.linalg.svd(m[:3, :3])
    return u @ v


def turn(r):
    out = np.eye(4)
    out[:3, :3] = r
    return out


bpy.ops.wm.read_factory_settings(use_empty=True)
walks = {}
for who, file in WALKS.items():
    arm, _ = load(f'{SOURCE}/walk/{file}.fbx')
    action = arm.animation_data.action
    first, last = action.frame_range
    bones = {short(b.name): b for b in arm.pose.bones}
    steps = []
    for i in range(FRAMES + 1):
        f = first + (last - first) * i / FRAMES
        bpy.context.scene.frame_set(int(f), subframe=f - int(f))
        world = np.array(arm.matrix_world)
        steps.append({b: world @ np.array(bones[b].matrix) for b in BONES})
    walks[who] = steps
    print(who, first, last, 'step', steps[-1]['Pelvis'][:3, 3] - steps[0]['Pelvis'][:3, 3], 'parents', {b: short(bones[b].parent.name) for b in BONES if bones[b].parent})

table = []
clips = []
for name in PEOPLE:
    arm, mesh = load(f'{SOURCE}/{name}/{name}.fbx')
    world = np.array(arm.matrix_world)
    bones = {short(b.name): b for b in arm.data.bones}
    rest = {b: world @ np.array(bones[b].matrix_local) for b in BONES}

    # --- Shape. Fingers move with the hand, the face with the head.
    data = mesh.data
    data.calc_loop_triangles()
    place = np.array(mesh.matrix_world)
    spots = np.array([v.co for v in data.vertices])
    spots = (place @ np.c_[spots, np.ones(len(spots))].T).T[:, :3]
    owner = {}
    for g in mesh.vertex_groups:
        b = bones.get(short(g.name))
        while b and short(b.name) not in BONES:
            b = b.parent
        owner[g.index] = BONES.index(short(b.name)) if b else BONES.index('Head')
    held = np.zeros((len(spots), len(BONES)))
    for v in data.vertices:
        for g in v.groups:
            held[v.index, owner[g.group]] += g.weight
    joints = np.argsort(-held, axis=1)[:, :4]
    weights = np.take_along_axis(held, joints, axis=1)
    weights /= weights.sum(axis=1, keepdims=True)
    loops = np.array([t.loops for t in data.loop_triangles]).reshape(-1)
    corner = np.array([l.vertex_index for l in data.loops])[loops]
    normals = np.array([n.vector for n in data.corner_normals])[loops]
    normals = normals @ np.linalg.inv(place[:3, :3])
    size = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = np.where(size > 1e-6, normals / np.maximum(size, 1e-6), [0, 0, 1])
    uv = np.array([u.uv for u in data.uv_layers[0].data])[loops]
    sheet = np.repeat([t.material_index for t in data.loop_triangles], 3)

    # --- The step: turns of the walk, lengths of this person.
    steps = walks[name.split('_')[0] if name.split('_')[0] in WALKS else name.split('_')[1]]
    size = rest['Pelvis'][2, 3] / np.mean([s['Pelvis'][2, 3] for s in steps])
    local = [{b: pure(np.linalg.inv(turn(pure(s[PARENT[b]]))) @ turn(pure(s[b]))) if b in PARENT else pure(s[b]) for b in BONES} for s in steps]

    def pose(turns, hip):
        at = {}
        for b in BONES:
            if b in PARENT:
                p = PARENT[b]
                offset = pure(rest[p]).T @ (rest[b][:3, 3] - rest[p][:3, 3])
                m = turn(at[p][:3, :3] @ turns[b])
                m[:3, 3] = at[p][:3, 3] + at[p][:3, :3] @ offset
            else:
                m = turn(turns[b])
                m[:3, 3] = hip
            at[b] = m
        out = []
        for b in BONES:
            still = turn(pure(rest[b]))
            still[:3, 3] = rest[b][:3, 3]
            out.append(at[b] @ np.linalg.inv(still))
        return np.array(out)

    way = (steps[-1]['Pelvis'][:3, 3] - steps[0]['Pelvis'][:3, 3]) * size
    poses = []
    for i in range(FRAMES):
        hip = steps[i]['Pelvis'][:3, 3] * size - way * i / FRAMES
        hip[1] -= steps[0]['Pelvis'][1, 3] * size
        poses.append(pose(local[i], hip))
    # Standing: the middle of all arm and back positions, on straight legs.
    mean = {b: pure(np.mean([l[b] for l in local[:FRAMES]], axis=0)) for b in BONES}
    for b in BONES:
        if b.split(' ')[-1] in LEGS:
            mean[b] = pure(rest[PARENT[b]]).T @ pure(rest[b])
    poses.append(pose(mean, np.array([0, 0, rest['Pelvis'][2, 3]])))
    poses = np.array(poses)

    def lowest(m):
        p = np.einsum('vj,vjab,vb->va', weights, m[joints], np.c_[spots, np.ones(len(spots))])
        return p[:, 2].min()

    floor = min(lowest(m) for m in poses[:FRAMES:2])
    poses[:FRAMES, :, 2, 3] -= floor
    poses[FRAMES, :, 2, 3] -= lowest(poses[FRAMES])
    clips.append((TO_GAME @ poses @ TO_GAME.T)[:, :, :3, :].astype('<f4'))

    spots = spots @ TO_GAME[:3, :3].T
    normals = normals @ TO_GAME[:3, :3].T
    parts = np.c_[spots[corner], normals, uv[:, 0], 1 - uv[:, 1], sheet, joints[corner], weights[corner]].astype('<f4')
    parts.tofile(f'{OUT}/{name}.bin')
    for i, m in enumerate(data.materials):
        picture = bpy.data.images.load(f'{SOURCE}/{name}/{m.name}_color.tga')
        picture.scale(1024, 1024)
        picture.file_format = 'PNG'
        picture.save(filepath=f'{OUT}/{name}-{i}.png')
    table.append({'name': name, 'corners': len(parts), 'sheets': [m.name for m in data.materials], 'height': float(spots[:, 1].max()), 'step': float(np.linalg.norm(way))})
    print(table[-1], 'uv', uv.min(0), uv.max(0), 'floor', round(floor, 3), 'size', round(size, 3), 'lost', round(float((held.sum(1) - np.take_along_axis(held, joints, axis=1).sum(1)).max()), 3))
np.concatenate(clips).tofile(f'{OUT}/steps.bin')
json.dump({'people': table, 'bones': len(BONES), 'rows': FRAMES + 1}, open(f'{OUT}/people.json', 'w'))
