"""Shapes shared by the vehicles and the roadside, on top of the truck's modelling kit.

Coordinates are x to the left, y up and z forward, in metres, with the ground at y = 0."""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '../truck'))
import kit  # noqa: E402
from kit import *  # noqa: E402,F403

ATLAS = json.load(open(os.path.join(HERE, 'atlas.json')))
SIZE, PAD, RECTS = ATLAS['size'], ATLAS['pad'], ATLAS['rects']
F = {}
MODELS = {}
KINDS = {'parts': 0.0, 'paint': 1.0, 'lights': 2.0, 'glass': 3.0, 'cloth': 4.0}


def finish(name, *args, **kw):
    F[name] = kit.Finish(name, *args, **kw)
    return F[name]


def model(name):
    """Starts a new model. Everything registered with `part` belongs to it until the next call."""
    MODELS[name] = []
    model.current = MODELS[name]


def part(obj, fine=False, joint=None, gait=None):
    """Registers a finished part. Fine parts are left out of the low-detail copy.

    Parts of creatures that move bring the numbers their movement is worked out from: `joint` is the height and place of the
    joint they turn about, the height of the knee or the length of the neck, and where in the step they are, in radians.
    `gait` is how far a leg swings and its knee bends, and how much of the head or the tail a part belongs to."""
    obj['fine'] = int(fine)
    if joint:
        obj['joint'], obj['gait'] = list(joint), list(gait)
    model.current.append(obj)
    # Every modifier re-evaluates the whole scene, so finished parts wait outside it.
    bpy.context.scene.collection.objects.unlink(obj)
    return obj


# --- Pictures ----------------------------------------------------------------------------------
def uv_of(rect, u, v, inset=2):
    """Atlas coordinates of (u, v) inside a rectangle, with v upward, as Blender counts them."""
    x, y, w, h = RECTS[rect]
    return ((x + inset + u * (w - 2 * inset)) / SIZE, 1 - (y + inset + (1 - v) * (h - 2 * inset)) / SIZE)


def uv_layer(obj):
    mesh = obj.data
    if not mesh.uv_layers:
        layer = mesh.uv_layers.new(name='UVMap')
        plain = uv_of('white', 0.5, 0.5)
        for loop in layer.data:
            loop.uv = plain
    return mesh.uv_layers[0]


def back(co):
    """Blender coordinates to model coordinates."""
    return (co.x, co.z, -co.y)


def picture(obj, rect, u, v, where=None):
    """Projects a picture onto an object. `u` and `v` are (axis, from, to). `where(centre, normal)` picks the faces."""
    layer = uv_layer(obj)
    mesh = obj.data
    for poly in mesh.polygons:
        if where and not where(back(poly.center), back(poly.normal)):
            continue
        for li in poly.loop_indices:
            p = back(mesh.vertices[mesh.loops[li].vertex_index].co)
            at = [min(1, max(0, (p[a] - lo) / (hi - lo))) for a, lo, hi in (u, v)]
            layer.data[li].uv = uv_of(rect, *at)
    return obj


def tiled(obj, patch, metres, where=None, turn=False):
    """Covers an object with a repeating patch, cutting its faces where the patch repeats."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for axis in range(3):
        values = [v.co[axis] for v in bm.verts]
        k = math.floor(min(values) / metres) + 1
        while k * metres < max(values) - 1e-4:
            normal = [0, 0, 0]
            normal[axis] = 1
            at = [0, 0, 0]
            at[axis] = k * metres
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=at, plane_no=normal, dist=1e-5)
            k += 1
    bm.to_mesh(obj.data)
    bm.free()
    layer = uv_layer(obj)
    mesh = obj.data
    x, y, w, h = RECTS[patch]
    for poly in mesh.polygons:
        n = back(poly.normal)
        if where and not where(back(poly.center), n):
            continue
        big = max(range(3), key=lambda a: abs(n[a]))
        ua, va = {0: (2, 1), 1: (0, 2), 2: (0, 1)}[big]
        if turn:
            ua, va = va, ua
        c = back(poly.center)
        for li in poly.loop_indices:
            p = back(mesh.vertices[mesh.loops[li].vertex_index].co)
            fu, fv = (p[a] / metres - math.floor(c[a] / metres) for a in (ua, va))
            layer.data[li].uv = ((x + PAD + min(1, max(0, fu)) * (w - 2 * PAD)) / SIZE, 1 - (y + PAD + (1 - min(1, max(0, fv))) * (h - 2 * PAD)) / SIZE)
    return obj


def board(name, centre, width, height, rect, facing, fin, thick=0.02, tilt=0.0):
    """Flat panel with a picture on its front. `facing` is '+z', '-z', '+x' or '-x'."""
    axis, sign = facing[1], 1 if facing[0] == '+' else -1
    size = (width, height, thick) if axis == 'z' else (thick, height, width)
    obj = box(name, centre, size, fin, 0)
    ua = 0 if axis == 'z' else 2
    # The reader's right is +x when looking at a face that points along +z.
    right = {'+z': 1, '-z': -1, '+x': -1, '-x': 1}[facing]
    lo, hi = centre[ua] - right * width / 2, centre[ua] + right * width / 2
    a = 2 if axis == 'z' else 0
    return picture(obj, rect, (ua, lo, hi), (1, centre[1] - height / 2, centre[1] + height / 2), lambda c, n: n[a] * sign > 0.9)


# --- Bodies ------------------------------------------------------------------------------------
def pchip(xs, ys):
    """Monotone curve through points, so that a smooth body never bulges past its measurements."""
    n = len(xs)
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [d[0]] + [0.0 if d[i - 1] * d[i] <= 0 else 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]) for i in range(1, n - 1)] + [d[-1]]

    def at(x):
        i = max(0, min(n - 2, next((k for k in range(n - 1) if x <= xs[k + 1]), n - 2)))
        h = xs[i + 1] - xs[i]
        t = min(1, max(0, (x - xs[i]) / h))
        return ys[i] * (1 + 2 * t) * (1 - t) ** 2 + m[i] * h * t * (1 - t) ** 2 + ys[i + 1] * t * t * (3 - 2 * t) + m[i + 1] * h * t * t * (t - 1)
    return at


def loft(name, stations, paint, steps=30, edge=0.07, crown=0.02, belly=0.0):
    """Body along z from (z, half width, bottom, top) stations. `paint(x, y, z, normal)` picks the finish of each face."""
    stations = sorted(stations)
    zs = [s[0] for s in stations]
    width, low, high = (pchip(zs, [s[k] for s in stations]) for k in (1, 2, 3))
    line = sorted(set([zs[0] + (zs[-1] - zs[0]) * (0.5 - 0.5 * math.cos(math.pi * i / steps)) for i in range(steps + 1)] + zs))
    line = [z for i, z in enumerate(line) if i == 0 or z - line[i - 1] > 0.012]
    verts, faces = [], []

    def half(z):
        w, a, b = width(z), low(z), high(z)
        h = b - a
        e = min(edge, h * 0.3)
        return [(0, a), (w * 0.8, a), (w - 0.03, a + 0.015), (w - 0.006, a + 0.07), (w + belly * 0.6, a + h * 0.3), (w + belly, a + h * 0.52), (w + belly * 0.4, a + h * 0.74),
                (w - e * 0.18, b - e * 0.8), (w - e * 0.6, b - e * 0.24), (w - e * 1.5, b), (w * 0.55, b + crown * 0.75), (0, b + crown)]
    n = 0
    for z in line:
        pts = half(z)
        ring = [(x, y, z) for x, y in pts] + [(-x, y, z) for x, y in reversed(pts[1:-1])]
        n = len(ring)
        verts += ring
    for i in range(len(line) - 1):
        faces += [(i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k) for k in range(n)]
    faces += [tuple(range(n)), tuple(range((len(line) - 1) * n, len(line) * n))]
    return repaint(fix_normals(mesh_object(name, verts, faces, paint(0, 0, 0, (0, 1, 0)))), paint)


def repaint(obj, paint):
    mesh = obj.data
    slots = {}
    for i, m in enumerate(mesh.materials):
        slots[m.name] = i
    for poly in mesh.polygons:
        f = paint(*back(poly.center), back(poly.normal))
        if f.material.name not in slots:
            slots[f.material.name] = len(mesh.materials)
            mesh.materials.append(f.material)
        poly.material_index = slots[f.material.name]
    return obj


def arches(obj, places, radius, half, liner, width=0.45):
    """Cuts wheel arches and lines them."""
    for z, y in places:
        for s in (1, -1):
            cut = cylinder('arch', (s * (half - width / 2 + 0.05), y, z), (1, 0, 0), radius, width, liner, 28, 0)
            boolean(obj, cut)
    return obj


def ring_points(front, rear, half, radius, sides, ends, corner=5):
    """Rounded rectangle seen from above. Straight runs are split at the given fractions, counted from the front or from the left."""
    r = radius
    span, run = 2 * half - 2 * r, front - rear - 2 * r

    def arc(cx, cz, start):
        return [(cx + r * math.cos(start + math.pi / 2 * k / corner), cz + r * math.sin(start + math.pi / 2 * k / corner)) for k in range(corner + 1)]
    pts = arc(half - r, front - r, 0)
    pts += [(half - r - span * t, front) for t in ends]
    pts += arc(-half + r, front - r, math.pi / 2)
    pts += [(-half, front - r - run * t) for t in sides]
    pts += arc(-half + r, rear + r, math.pi)
    pts += [(-half + r + span * t, rear) for t in ends]
    pts += arc(half - r, rear + r, math.pi * 1.5)
    pts += [(half, front - r - run * t) for t in reversed(sides)]
    return pts


def cabin(name, levels, sides, ends, paint, dome=0.05, dome_steps=3, corner=5):
    """Upper body from rings at rising heights: levels are (y, front, rear, half width, corner radius)."""
    rings = []
    for y, front, rear, half, radius in levels:
        rings.append([(x, y, z) for x, z in ring_points(front, rear, half, radius, sides, ends, corner)])
    top = levels[-1]
    cx, cz = 0, (top[1] + top[2]) / 2
    for k in range(1, dome_steps):
        t = 1 - k / dome_steps
        rings.append([(cx + (x - cx) * t, top[0] + dome * (1 - t * t), cz + (z - cz) * t) for x, _, z in rings[len(levels) - 1]])
    n = len(rings[0])
    verts = [p for ring in rings for p in ring] + [(cx, top[0] + dome, cz)]
    faces = [(i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k) for i in range(len(rings) - 1) for k in range(n)]
    last = (len(rings) - 1) * n
    faces += [(last + k, last + (k + 1) % n, len(verts) - 1) for k in range(n)]
    faces.append(tuple(range(n)))
    return repaint(fix_normals(mesh_object(name, verts, faces, paint(0, 0, 0, (0, 1, 0)))), paint)


def sink(obj, glass, rim, width=0.022, depth=0.016):
    """Sets every window into its frame with a rubber seal around it."""
    mesh = obj.data
    names = [m.name for m in mesh.materials]
    if glass.material.name not in names:
        return obj
    if rim.material.name not in names:
        mesh.materials.append(rim.material)
        names.append(rim.material.name)
    g, r = names.index(glass.material.name), names.index(rim.material.name)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    done = bmesh.ops.inset_region(bm, faces=[f for f in bm.faces if f.material_index == g], thickness=width, depth=-depth, use_even_offset=True, use_boundary=True)
    for f in done['faces']:
        f.material_index = r
    bm.to_mesh(mesh)
    bm.free()
    return obj


def limb(name, points, fin, segments=8):
    """Tapered limb through (x, y, z, radius) points, rounded at both ends."""
    pts = [Vector(p[:3]) for p in points]
    radii = [p[3] for p in points]
    rings = []
    first, last = (pts[1] - pts[0]).normalized(), (pts[-1] - pts[-2]).normalized()
    path = [(pts[0] - first * radii[0] * 0.9, radii[0] * 0.35), (pts[0] - first * radii[0] * 0.5, radii[0] * 0.82)]
    path += list(zip(pts, radii))
    path += [(pts[-1] + last * radii[-1] * 0.5, radii[-1] * 0.82), (pts[-1] + last * radii[-1] * 0.9, radii[-1] * 0.35)]
    ref = None
    for i, (p, r) in enumerate(path):
        d = (path[min(i + 1, len(path) - 1)][0] - path[max(i - 1, 0)][0]).normalized()
        if ref is None:
            ref = kit.frame_for(d)[0]
        ref = (ref - d * ref.dot(d)).normalized()
        w = d.cross(ref)
        rings.append([tuple(p + (ref * math.cos(2 * math.pi * k / segments) + w * math.sin(2 * math.pi * k / segments)) * r) for k in range(segments)])
    n = segments
    verts = [p for ring in rings for p in ring]
    faces = [(i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k) for i in range(len(rings) - 1) for k in range(n)]
    faces += [tuple(range(n)), tuple(range((len(rings) - 1) * n, len(rings) * n))]
    return fix_normals(mesh_object(name, verts, faces, fin))


def ball(name, centre, radii, fin, segments=12, rings=8, rot=0.0):
    """Ellipsoid, tilted about x by `rot` degrees."""
    verts, faces = [], []
    c, s = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    for i in range(rings + 1):
        a = math.pi * i / rings
        for k in range(segments):
            b = 2 * math.pi * k / segments
            x, y, z = radii[0] * math.sin(a) * math.cos(b), radii[1] * math.cos(a), radii[2] * math.sin(a) * math.sin(b)
            verts.append((centre[0] + x, centre[1] + y * c - z * s, centre[2] + y * s + z * c))
    for i in range(rings):
        faces += [(i * segments + k, i * segments + (k + 1) % segments, (i + 1) * segments + (k + 1) % segments, (i + 1) * segments + k) for k in range(segments)]
    obj = mesh_object(name, verts, faces, fin)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj['angle'] = 80
    return obj


# --- Export ------------------------------------------------------------------------------------
def write_attributes(obj, shade, moving=False):
    """Per vertex: linear colour with baked shade, and (roughness, metalness or light circuit, kind)."""
    mesh = obj.data
    by_name = {f.material.name: f for f in F.values()}
    slots = [by_name[m.name] for m in mesh.materials]
    colour = mesh.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
    surface = mesh.attributes.new('_SURFACE', 'FLOAT_VECTOR', 'CORNER')
    fine = mesh.attributes.new('fine', 'INT', 'FACE')
    if moving:
        for name in ('joint', 'gait'):
            layer = mesh.attributes.new('_' + name.upper(), 'FLOAT_COLOR', 'CORNER')
            value = tuple(obj.get(name, (0, 0, 0, 0)))
            for d in layer.data:
                d.color = value
    for poly in mesh.polygons:
        f = slots[min(poly.material_index, len(slots) - 1)]
        fine.data[poly.index].value = obj['fine']
        for li in poly.loop_indices:
            k = shade[mesh.loops[li].vertex_index]
            colour.data[li].color = (f.colour[0] * k, f.colour[1] * k, f.colour[2] * k, 1)
            surface.data[li].vector = (f.roughness, f.metal, KINDS[f.kind])


def join(name, objs):
    for o in objs:
        bpy.context.scene.collection.objects.link(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = obj.data.name = name
    obj.data.materials.clear()
    obj.data.materials.append(bpy.data.materials.new(name))
    obj.data.polygons.foreach_set('material_index', [0] * len(obj.data.polygons))
    obj.data.validate()
    return obj


def simplified(obj, ratio):
    low = obj.copy()
    low.data = obj.data.copy()
    low.name = low.data.name = obj.name + '_low'
    bpy.context.scene.collection.objects.link(low)
    bm = bmesh.new()
    bm.from_mesh(low.data)
    layer = bm.faces.layers.int['fine']
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[layer]], context='FACES')
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.to_mesh(low.data)
    bm.free()
    m = low.modifiers.new('fewer', 'DECIMATE')
    m.ratio = ratio
    apply_modifiers(low)
    # Merging can leave faces that share all their corners.
    low.data.validate()
    low.data.set_sharp_from_angle(angle=math.radians(40))
    return low


def export(path, low, reach=0.6, only=None, moving=False):
    """Bakes shade, joins each model, adds low-detail copies and writes one file. `low` gives the share of triangles kept."""
    result = []
    for name, objs in MODELS.items():
        if only and name not in only:
            continue
        for obj in objs:
            uv_layer(obj)
            bpy.context.scene.collection.objects.link(obj)
            smooth(obj, obj.get('angle', 35))
            bpy.context.scene.collection.objects.unlink(obj)
        shade = kit.occlusion(objs, objs, 28, reach)
        for obj in objs:
            write_attributes(obj, [0.32 + 0.68 * k for k in shade[obj.name]], moving)
        done = join(name, objs)
        result.append(done)
        if low.get(name):
            result.append(simplified(done, low[name]))
    bpy.ops.object.select_all(action='DESELECT')
    for obj in result:
        obj.select_set(True)
        obj.data.attributes.remove(obj.data.attributes['fine'])
        print(f'[models] {obj.name}: {sum(len(p.vertices) - 2 for p in obj.data.polygons)} triangles')
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_normals=True, export_texcoords=True,
        export_materials='PLACEHOLDER', export_attributes=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False,
        export_animations=False, export_skins=False, export_morph=False, export_meshopt_compression_enable=True,
    )
    print(f'[models] {os.path.basename(path)}: {os.path.getsize(path) / 1e6:.2f} MB')
