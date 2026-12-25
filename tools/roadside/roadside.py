"""Builds the village and the furniture of the mountain road, and writes them as glTF.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/roadside/roadside.py [-- name ...]

Original designs, after the stone and timber houses, slate roofs and painted signs of Himachal. No third-party assets.
Every model faces +Z, the side toward the road, and stands on y = 0. Foundations reach below that for sloping ground.
Solid sizes must agree with MODELS in packages/world/src/roadside.ts."""
import math
import os
import random
import sys

import bpy
from mathutils import Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
bpy.ops.wm.read_factory_settings(use_empty=True)
from shapes import *  # noqa: E402,F403

ONLY = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
random.seed(9)

PAINT = finish('paint', 0xFFFFFF, 0.75, 0.0, kind='paint')
WHITE = finish('white', 0xFFFFFF, 0.7)
SHEET = finish('sheet', 0xFFFFFF, 0.55, 0.2)
STONE = finish('stone', 0xFFFFFF, 0.95)
SLATE = finish('slate', 0xF2F4F6, 0.82)
WOOD = finish('wood', 0xFFFFFF, 0.85)
DARKWOOD = finish('darkwood', 0x8C7466, 0.85)
BEAM = finish('beam', 0x4A2C1A, 0.85)
CONCRETE = finish('concrete', 0xFFFFFF, 0.95)
OLD = finish('old', 0xC9C6BE, 0.95)
TIN_GREEN = finish('tingreen', 0x5E9A78, 0.55, 0.35)
TIN_RED = finish('tinred', 0xB4574A, 0.55, 0.35)
TIN = finish('tin', 0xFFFFFF, 0.5, 0.5)
STEEL = finish('steel', 0x7F8488, 0.55, 0.7)
GALV = finish('galv', 0xA9AEB1, 0.5, 0.6)
BRIDGE = finish('bridge', 0x5F7D74, 0.6, 0.35)
BLACK = finish('black', 0x1A1A1B, 0.7)
VOID = finish('void', 0x010101, 1.0)
YELLOW = finish('yellow', 0xF2BC1B, 0.6)
RED = finish('red', 0xBE2A1E, 0.7)
GOLD = finish('gold', 0xE0A83A, 0.25, 0.9)
BRASS = finish('brass', 0xC2963F, 0.3, 0.85)
GLOW = finish('glow', 0xFFD9A0, 0.3, 0.0, kind='lights')
WINDOW = finish('window', 0x0E1316, 0.1, 0.0, kind='glass')
BLUEWOOD = finish('bluewood', 0x2C6F86, 0.7)
CLOTH = finish('cloth', 0xFFFFFF, 0.95, kind='cloth')
REDCLOTH = finish('redcloth', 0xC2271C, 0.95, kind='cloth')
SAFFRON = finish('saffron', 0xE88A1E, 0.95, kind='cloth')
STRAW = finish('straw', 0xC2A25C, 0.98)
BARK = finish('bark', 0x5A4030, 0.95)
CUT = finish('cut', 0xC79C68, 0.9)
COAT = finish('coat', 0xB98C5E, 0.8)
COATDARK = finish('coatdark', 0x4C382A, 0.8)
MUZZLE = finish('muzzle', 0x3A2C27, 0.6)
HORNC = finish('hornc', 0xCFC3A5, 0.5)
UDDER = finish('udder', 0xC79A86, 0.7)
SKIN = finish('skin', 0x8A5A3C, 0.65)
HAIR = finish('hair', 0x17110E, 0.7)
WOOL = finish('wool', 0x7A6A55, 0.95)
SHIRT = finish('shirt', 0xD9D4C6, 0.9)
PLUM = finish('plum', 0x6C2340, 0.9)
TEAL = finish('teal', 0x1F6D70, 0.9)
SHOE = finish('shoe', 0x2A1E18, 0.8)
PLASTIC = finish('plastic', 0x141516, 0.35)
CRATE = finish('crate', 0xC43A24, 0.55)
STEAM = finish('pot', 0xB9BDBF, 0.3, 0.8)


def slab(name, centre, size, fin, patch, metres, bev=0.02, rot=(0, 0, 0), turn=False):
    """Textured box. Its pattern is laid before it is turned, so that courses follow it."""
    o = box(name, (0, 0, 0), size, fin, bev, 1)
    tiled(o, patch, metres, turn=turn)
    m = Matrix.Translation(V(*centre)) @ (Matrix.Rotation(math.radians(rot[1]), 4, 'Z') @ Matrix.Rotation(math.radians(rot[0]), 4, 'X') @ Matrix.Rotation(math.radians(-rot[2]), 4, 'Y'))
    o.data.transform(m)
    return part(o)


def gable(ridge, eave, along, half, over, thick, fin, patch, metres, y_drop=0.0):
    """Pitched roof with its ridge along x. `half` is the distance from the ridge to the wall."""
    rise = ridge - eave
    run = half + over
    slope = math.atan2(rise, half)
    length = run / math.cos(slope)
    drop = over * math.tan(slope)
    for s in (1, -1):
        o = box('roof', (0, 0, 0), (along, thick, length), fin, 0.015, 1)
        tiled(o, patch, metres)
        # Rows of slates run down the slope: v grows toward the ridge.
        layer = uv_layer(o)
        mesh = o.data
        x, y, w, h = RECTS[patch]
        for poly in mesh.polygons:
            n = back(poly.normal)
            if abs(n[1]) < 0.7:
                continue
            c = back(poly.center)
            for li in poly.loop_indices:
                p = back(mesh.vertices[mesh.loops[li].vertex_index].co)
                fu, fv = p[0] / metres - math.floor(c[0] / metres), -s * p[2] / metres - math.floor(-s * c[2] / metres)
                layer.data[li].uv = ((x + PAD + fu * (w - 2 * PAD)) / SIZE, 1 - (y + PAD + (1 - fv) * (h - 2 * PAD)) / SIZE)
        middle = (0, (ridge + eave - drop) / 2 + thick * 0.5, s * run / 2)
        o.data.transform(Matrix.Translation(V(*middle)) @ Matrix.Rotation(s * slope, 4, 'X'))
        part(o)
    return slope


def gable_end(x, base, ridge, half, fin, patch, metres, thick=0.12):
    o = extrude('gableend', [(-half, base), (half, base), (0, ridge)], 'x', x - thick / 2, x + thick / 2, fin)
    part(tiled(o, patch, metres))


def leaf(centre, w, h, rect, facing):
    """A panel with only its front, because its thin edges would glint beside the frame."""
    o = board('leaf', centre, w, h, rect, facing, WHITE, 0.03)
    axis, sign = 'xyz'.index(facing[1]), 1 if facing[0] == '+' else -1
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if back(f.normal)[axis] * sign < 0.9], context='FACES')
    bm.to_mesh(o.data)
    bm.free()
    return part(o)


def opening(rect, x, y, z, w, h, frame=BEAM):
    """Door or window set in a frame, on a wall that faces +z."""
    part(box('frame', (x, y, z + 0.02), (w + 0.18, h + 0.18, 0.08), frame, 0.015, 1))
    leaf((x, y, z + 0.055), w, h, rect, '+z')


def side_opening(rect, s, x, y, z, w, h, frame=BEAM):
    part(box('frame', (x + s * 0.02, y, z), (0.08, h + 0.18, w + 0.18), frame, 0.015, 1))
    leaf((x + s * 0.055, y, z), w, h, rect, '+x' if s > 0 else '-x')


def pot(x, y, z, r, h, fin=STEAM):
    part(lathe('pot', [(0, 0), (r * 0.8, 0), (r, h * 0.2), (r, h * 0.85), (r * 1.08, h), (r * 0.9, h * 0.97), (0, h * 0.8)], (x, y, z), (0, 1, 0), fin, 16))


# --- Buildings ----------------------------------------------------------------------------------
def house_a():
    """Stone below, cedar above, with a carved gallery under a heavy slate roof. 7.2 by 5.6 m."""
    model('house_a')
    slab('base', (0, -1.0, 0), (7.4, 2.4, 5.8), STONE, 'stone', 2.2)
    slab('ground', (0, 1.4, 0), (7.0, 2.5, 5.4), STONE, 'stone', 2.2)
    # Timber laid between the courses at the corners, which lets the walls ride out earthquakes.
    for y in (0.5, 1.15, 1.8, 2.45):
        for s in (1, -1):
            part(box('lace', (0, y, s * 2.71), (7.1, 0.11, 0.08), BEAM, 0.01, 1))
            part(box('lace', (s * 3.51, y, 0), (0.08, 0.11, 5.4), BEAM, 0.01, 1))
    slab('upper', (0, 3.95, -0.1), (6.9, 2.4, 5.2), WOOD, 'timber', 1.7)
    slab('floor', (0, 2.72, 0.1), (8.6, 0.16, 7.2), DARKWOOD, 'timber', 1.7)
    for k in range(9):
        part(box('joist', (-4.0 + k, 2.56, 0.1), (0.13, 0.18, 7.1), BEAM, 0.01, 1), True)
    # Gallery: posts, arches and carved panels.
    for s in (1, -1):
        slab('sidepanel', (s * 4.2, 3.22, 0.1), (0.07, 0.86, 7.0), WHITE, 'carved', 0.86, 0)
        part(box('siderail', (s * 4.2, 3.68, 0.1), (0.13, 0.08, 7.1), BEAM, 0.012, 1))
    slab('frontpanel', (0, 3.22, 3.6), (8.4, 0.86, 0.07), WHITE, 'carved', 0.86, 0)
    part(box('frontrail', (0, 3.68, 3.6), (8.5, 0.08, 0.13), BEAM, 0.012, 1))
    for k in range(7):
        x = -4.2 + 1.4 * k
        part(box('post', (x, 4.0, 3.6), (0.14, 2.5, 0.14), BEAM, 0.02, 1))
        if k < 6:
            pts = [(x + 0.07 + 1.26 * t, 4.62 + 0.42 * math.sin(math.pi * t) ** 0.6, 3.6) for t in [i / 8 for i in range(9)]]
            part(tube('arch', pts, 0.045, BEAM, 5, False, 0), True)
    for s in (1, -1):
        for z in (-3.3, -1.0, 1.3):
            part(box('post', (s * 4.2, 4.0, z), (0.13, 2.5, 0.13), BEAM, 0.02, 1))
    part(box('plate', (0, 5.2, 3.6), (8.6, 0.16, 0.18), BEAM, 0.02, 1))
    opening('door', 0.0, 1.25, 2.70, 1.15, 1.95)
    opening('window', -2.2, 1.45, 2.70, 0.95, 1.05)
    opening('window', 2.2, 1.45, 2.70, 0.95, 1.05)
    for x in (-2.2, 0.0, 2.2):
        opening('window' if x else 'door', x, 3.95 if x else 3.75, 2.50, 0.95, 1.15 if x else 1.85)
    for s in (1, -1):
        side_opening('window', s, s * 3.5, 1.5, 0.4, 0.85, 0.95)
        gable_end(s * 3.38, 5.1, 7.35, 3.1, WOOD, 'timber', 1.5)
    gable(7.55, 5.35, 9.6, 3.1, 1.25, 0.10, SLATE, 'slate', 2.4)
    part(box('ridge', (0, 7.70, 0), (9.7, 0.12, 0.42), DARKWOOD, 0.03, 1))
    for s in (1, -1):
        part(tube('finial', [(s * 4.8, 7.6, 0), (s * 5.05, 7.95, 0)], 0.05, BEAM, 6, False, 0))
        for e in (1, -1):
            part(box('barge', (s * 4.82, 6.05, e * 2.17), (0.06, 0.22, 5.3), BEAM, 0.01, 1, rot=(e * 35.4, 0, 0)))
    # Maize drying under the eaves, firewood below the gallery, and a shawl over the rail.
    for k in range(11):
        part(ball('maize', (-3.6 + 0.24 * k, 4.75 - 0.03 * (k % 3), 3.52), (0.05, 0.17, 0.05), YELLOW, 6, 5), k % 2 == 0)
    part(board('shawl', (2.6, 3.36, 3.70), 1.3, 0.66, 'rug', '+z', CLOTH, 0.03))
    logs(-2.6, 3.0, 1.9, 5, 0.09)
    slab('steps', (0, 0.05, 3.15), (1.7, 0.36, 0.9), STONE, 'stone', 1.4)


def logs(x0, z, width, rows, r):
    n = int(width / (r * 2))
    for i in range(rows):
        for k in range(n - i % 2):
            x = x0 - width / 2 + r + (k + 0.5 * (i % 2)) * 2 * r
            part(cylinder('log', (x, 0.1 + r + i * r * 1.74, z), (0, 0, 1), r * random.uniform(0.82, 1), 0.62, BARK, 7, 0), (i + k) % 3 == 0)
            part(cylinder('cut', (x, 0.1 + r + i * r * 1.74, z + 0.312), (0, 0, 1), r * 0.8, 0.01, CUT, 7, 0), True)


def house_b():
    """Painted cottage with a tin roof and a veranda. 6.4 by 5 m."""
    model('house_b')
    slab('base', (0, -1.05, 0.3), (6.8, 2.3, 6.0), STONE, 'stone', 2.2)
    slab('walls', (0, 1.45, -0.2), (6.2, 2.75, 4.4), PAINT, 'plaster', 2.4)
    part(box('dado', (0, 0.42, -0.2), (6.24, 0.62, 4.44), TEAL, 0.01, 1))
    for x in (-2.95, -1.0, 1.0, 2.95):
        part(box('post', (x, 1.35, 2.95), (0.12, 2.5, 0.12), BLUEWOOD, 0.015, 1))
    part(box('beam', (0, 2.58, 2.95), (6.3, 0.14, 0.14), BLUEWOOD, 0.015, 1))
    for x in (-2.0, 2.0):
        part(box('rail', (x, 0.85, 2.95), (1.85, 0.06, 0.06), BLUEWOOD, 0.01, 1))
        for k in range(8):
            part(box('baluster', (x - 0.84 + 0.24 * k, 0.48, 2.95), (0.04, 0.72, 0.04), BLUEWOOD, 0), True)
    opening('door', 0, 1.15, 2.0, 1.0, 1.95, BLUEWOOD)
    opening('window', -2.0, 1.5, 2.0, 1.0, 1.1, BLUEWOOD)
    opening('window', 2.0, 1.5, 2.0, 1.0, 1.1, BLUEWOOD)
    for s in (1, -1):
        side_opening('window', s, s * 3.1, 1.55, -0.3, 1.0, 1.05, BLUEWOOD)
        gable_end(s * 3.02, 2.8, 4.15, 2.4, PAINT, 'plaster', 2.4)
    gable(4.35, 2.85, 7.5, 2.75, 0.75, 0.05, TIN_GREEN, 'tin', 1.6)
    part(cylinder('ridge', (0, 4.42, 0), (1, 0, 0), 0.10, 7.5, TIN_GREEN, 8, 0))
    # Marigolds in old tins along the step.
    for k in range(6):
        x = -2.7 + 0.32 * k
        part(cylinder('can', (x, 0.22, 3.15), (0, 1, 0), 0.10, 0.22, (RED, GALV, TEAL)[k % 3], 9, 0.01))
        part(ball('bush', (x, 0.42, 3.15), (0.14, 0.13, 0.14), finish_green(), 7, 5))
        for a in range(4):
            part(ball('bloom', (x + 0.09 * math.cos(a * 1.7 + k), 0.52, 3.15 + 0.09 * math.sin(a * 1.7 + k)), (0.045, 0.035, 0.045), YELLOW if (a + k) % 2 else SAFFRON2(), 6, 4), True)
    dish(-2.6, 3.62, 1.6)


def finish_green():
    return F.get('leaf') or finish('leaf', 0x3E5F2C, 0.9)


def SAFFRON2():
    return F.get('bloom') or finish('bloom', 0xE07A18, 0.8)


def dish(x, y, z):
    part(tube('dishpost', [(x, y - 0.5, z), (x, y + 0.2, z)], 0.025, GALV, 6, False, 0))
    prof = [(0, 0), (0.18, 0.025), (0.33, 0.085), (0.35, 0.095), (0.33, 0.075), (0.18, 0.012), (0, -0.012)]
    part(lathe('dish', prof, (x, y + 0.24, z + 0.05), (0.2, 0.62, 0.75), GALV, 18))
    part(tube('arm', [(x, y + 0.02, z + 0.14), (x + 0.10, y + 0.42, z + 0.52)], 0.012, GALV, 5, False, 0), True)


def house_c():
    """Two-storey concrete house, painted, with its iron left up for the next floor. 6.6 by 5.6 m."""
    model('house_c')
    slab('base', (0, -1.05, 0), (7.0, 2.3, 6.4), OLD, 'concrete', 3)
    slab('ground', (0, 1.5, -0.2), (6.4, 2.8, 5.2), PAINT, 'plaster', 2.4)
    slab('floor', (0, 2.98, 0.25), (7.2, 0.18, 6.6), CONCRETE, 'concrete', 3)
    slab('upper', (0, 4.45, -0.2), (6.4, 2.8, 5.2), PAINT, 'plaster', 2.4)
    slab('roof', (0, 5.95, 0.2), (7.3, 0.2, 6.6), CONCRETE, 'concrete', 3)
    for s in (1, -1):
        slab('parapet', (s * 3.55, 6.28, 0.2), (0.12, 0.5, 6.4), PAINT, 'plaster', 2.4)
        slab('parapet', (0, 6.28, 0.2 + s * 3.2), (7.2, 0.5, 0.12), PAINT, 'plaster', 2.4)
        side_opening('window', s, s * 3.2, 4.6, 0.2, 1.1, 1.1, BLUEWOOD)
        for z in (-2.7, 3.1):
            part(box('column', (s * 3.3, 6.75, z), (0.26, 0.6, 0.26), CONCRETE, 0.01, 1))
            for a in (-0.08, 0.08):
                for b in (-0.08, 0.08):
                    part(tube('iron', [(s * 3.3 + a, 7.0, z + b), (s * 3.3 + a * 1.4, 7.75, z + b * 1.4)], 0.009, BARK, 4, False, 0), True)
    for x in (-3.3, 0, 3.3):
        part(box('column', (x, 1.5, 3.3), (0.24, 2.9, 0.24), PAINT, 0.015, 1))
        part(box('column', (x, 4.45, 3.3), (0.2, 2.8, 0.2), PAINT, 0.015, 1))
    # Balcony railing in the sunrise pattern.
    part(box('handrail', (0, 4.02, 3.4), (6.9, 0.06, 0.06), RED, 0.01, 1))
    part(box('footrail', (0, 3.18, 3.4), (6.9, 0.04, 0.04), RED, 0))
    for k in range(29):
        part(box('bar', (-3.42 + 0.244 * k, 3.6, 3.4), (0.022, 0.82, 0.022), WHITE if k % 4 else RED, 0), k % 2 == 1)
    part(board('shutter', (-1.65, 1.30, 2.42), 2.5, 2.3, 'shutter', '+z', WHITE, 0.05))
    part(board('poster', (1.0, 1.9, 2.42), 0.8, 0.8, 'poster', '+z', WHITE, 0.02))
    opening('door', 2.35, 1.15, 2.38, 1.0, 2.0)
    opening('window', -1.7, 4.55, 2.38, 1.3, 1.2, BLUEWOOD)
    opening('door', 0.2, 4.15, 2.38, 0.95, 2.0, BLUEWOOD)
    opening('window', 2.1, 4.55, 2.38, 1.3, 1.2, BLUEWOOD)
    tank(2.0, 6.05, -1.7)
    dish(-2.4, 6.6, 2.2)
    # Washing on the roof.
    part(tube('line', [(-3.0, 7.35, -1.0), (0, 7.22, -1.0), (3.0, 7.35, -1.0)], 0.008, WHITE, 4), True)
    for k, f in enumerate((CLOTH, REDCLOTH, SAFFRON, CLOTH)):
        part(box('wash', (-2.1 + 0.95 * k, 6.95, -1.0), (0.7, 0.62, 0.015), f, 0))


def tank(x, y, z):
    part(box('stand', (x, y + 0.12, z), (1.3, 0.24, 1.3), CONCRETE, 0.01, 1))
    part(lathe('tank', [(0, 0), (0.58, 0), (0.60, 0.05), (0.60, 0.25), (0.57, 0.28), (0.60, 0.31), (0.60, 0.52), (0.57, 0.55), (0.60, 0.58), (0.60, 0.80), (0.55, 0.90), (0.30, 1.02), (0.28, 1.10), (0, 1.12)], (x, y + 0.24, z), (0, 1, 0), PLASTIC, 20))


def dhaba():
    """Open-fronted roadside kitchen. 9 by 6 m."""
    model('dhaba')
    slab('base', (0, -1.05, 0.2), (9.4, 2.3, 7.2), STONE, 'stone', 2.2)
    slab('backwall', (0, 1.55, -2.9), (9.0, 2.9, 0.22), PAINT, 'plaster', 2.4)
    for s in (1, -1):
        slab('sidewall', (s * 4.4, 1.55, -1.4), (0.2, 2.9, 3.0), PAINT, 'plaster', 2.4)
    slab('kitchen', (-2.6, 1.55, -1.6), (0.16, 2.9, 2.6), PAINT, 'plaster', 2.4)
    for x in (-4.3, -1.45, 1.45, 4.3):
        part(cylinder('post', (x, 1.45, 3.2), (0, 1, 0), 0.075, 2.8, BEAM, 10, 0))
    part(box('beam', (0, 2.86, 3.2), (9.0, 0.16, 0.14), BEAM, 0.015, 1))
    o = box('roof', (0, 0, 0), (9.9, 0.05, 7.4), TIN, 0)
    tiled(o, 'tin', 1.6)
    o.data.transform(Matrix.Translation(V(0, 3.22, 0.2)) @ Matrix.Rotation(math.radians(4), 4, 'X'))
    part(o)
    for x, z in ((-3, 1.2), (1.4, -1.2), (3.6, 2.1), (-1.0, 2.6)):
        part(ball('roofstone', (x, 3.32 - z * 0.07, z), (0.2, 0.12, 0.17), OLD, 7, 5))
    part(board('sign', (0, 3.62, 4.02), 7.2, 1.55, 'dhaba', '+z', WHITE, 0.07))
    for x in (-3.0, 3.0):
        part(tube('signpost', [(x, 2.86, 3.25), (x, 2.96, 3.94), (x, 4.3, 3.94)], 0.03, STEEL, 6, False, 0))
    # Clay oven, stove, pots and shelves.
    slab('counter', (-3.55, 0.55, 1.6), (1.6, 0.95, 0.75), PAINT, 'plaster', 2.4)
    part(box('countertop', (-3.55, 1.05, 1.6), (1.75, 0.06, 0.9), DARKWOOD, 0.01, 1))
    pot(-3.95, 1.08, 1.6, 0.21, 0.30)
    pot(-3.45, 1.08, 1.55, 0.17, 0.24, BRASS)
    pot(-3.0, 1.08, 1.65, 0.13, 0.19)
    part(lathe('oven', [(0, 0), (0.48, 0), (0.55, 0.35), (0.46, 0.75), (0.28, 0.88), (0.22, 0.84), (0.22, 0.5), (0, 0.5)], (-1.75, 0.1, 1.5), (0, 1, 0), finish('clay', 0xA46A45, 0.95), 18))
    part(cylinder('embers', (-1.75, 0.68, 1.5), (0, 1, 0), 0.20, 0.04, finish('ember', 0xFF6A1E, 0.8, 0.0, kind='lights'), 12, 0))
    for y in (1.5, 1.95, 2.4):
        part(box('shelf', (0.9, y, -2.62), (6.0, 0.04, 0.32), DARKWOOD, 0))
        for k in range(17):
            if random.random() < 0.85:
                f = random.choice((RED, YELLOW, TEAL, WHITE, GALV, PLUM))
                tall = random.uniform(0.16, 0.30)
                part(box('packet', (-1.9 + 0.34 * k, y + 0.02 + tall / 2, -2.62), (random.uniform(0.14, 0.26), tall, 0.12), f, 0.01, 1), k % 2 == 1)
    part(board('menu', (3.2, 1.9, -2.76), 1.0, 1.0, 'poster', '+z', WHITE, 0.02))
    part(board('clothback', (-3.5, 2.0, -2.76), 1.4, 1.0, 'rug', '+z', WHITE, 0.02))
    # Tables, benches and red crates.
    for x in (0.6, 3.1):
        part(box('table', (x, 0.82, 1.1), (1.6, 0.05, 0.75), BLUEWOOD, 0.01, 1))
        for s in (1, -1):
            part(box('trestle', (x + s * 0.65, 0.46, 1.1), (0.06, 0.70, 0.62), BEAM, 0.01, 1))
            part(box('bench', (x, 0.50, 1.1 + s * 0.68), (1.6, 0.05, 0.28), DARKWOOD, 0.01, 1))
            for e in (1, -1):
                part(box('benchleg', (x + e * 0.65, 0.29, 1.1 + s * 0.68), (0.06, 0.38, 0.24), BEAM, 0), True)
        for k in range(3):
            part(cylinder('glass', (x - 0.4 + 0.36 * k, 0.89, 1.05 + 0.1 * (k % 2)), (0, 1, 0), 0.032, 0.09, BRASS, 8, 0), True)
    for k in range(3):
        for h in range(3 - k):
            part(box('crate', (4.0, 0.24 + 0.27 * h, -0.4 - 0.42 * k), (0.5, 0.25, 0.38), CRATE, 0.02, 1))
    part(cylinder('drum', (-4.55, 0.53, 3.35), (0, 1, 0), 0.29, 0.88, TEAL, 18, 0.015))
    # Bulbs along the front.
    pts = [(-4.3 + 8.6 * t, 2.72 - 0.16 * math.sin(math.pi * ((t * 3) % 1)), 3.30) for t in [i / 24 for i in range(25)]]
    part(tube('cable', pts, 0.008, BLACK, 4, False, 0), True)
    for i, p in enumerate(pts):
        if i % 2 == 0:
            part(ball('bulb', (p[0], p[1] - 0.05, p[2]), (0.035, 0.045, 0.035), GLOW, 7, 5))


def tea():
    """Tea stall on stilts. 3 by 2.2 m."""
    model('tea')
    slab('base', (0, -0.95, 0), (3.2, 2.1, 2.4), STONE, 'stone', 2.2)
    slab('back', (0, 1.25, -1.0), (3.0, 2.3, 0.08), WOOD, 'timber', 1.4)
    for s in (1, -1):
        slab('side', (s * 1.47, 1.25, -0.2), (0.08, 2.3, 1.6), WOOD, 'timber', 1.4)
        part(box('post', (s * 1.45, 1.25, 1.05), (0.09, 2.4, 0.09), BEAM, 0.01, 1))
    slab('counter', (0, 0.6, 0.85), (2.9, 1.0, 0.1), WHITE, 'carved', 0.9)
    part(box('top', (0, 1.12, 0.75), (3.0, 0.05, 0.5), DARKWOOD, 0.01, 1))
    o = box('roof', (0, 0, 0), (3.7, 0.04, 3.3), TIN_RED, 0)
    tiled(o, 'tin', 1.6)
    o.data.transform(Matrix.Translation(V(0, 2.52, 0.2)) @ Matrix.Rotation(math.radians(6), 4, 'X'))
    part(o)
    part(board('sign', (0, 2.74, 1.92), 2.6, 0.81, 'tea', '+z', WHITE, 0.05))
    pot(-0.8, 1.15, 0.72, 0.17, 0.26)
    pot(-0.25, 1.15, 0.70, 0.12, 0.2, BRASS)
    for k in range(6):
        part(cylinder('cup', (0.25 + 0.13 * k, 1.19, 0.72 + 0.06 * (k % 2)), (0, 1, 0), 0.035, 0.08, BRASS, 8, 0), k % 2 == 1)
    for k in range(7):
        part(box('jar', (-1.1 + 0.36 * k, 1.72, -0.88), (0.2, 0.28, 0.16), (YELLOW, RED, TEAL, WHITE)[k % 4], 0.03, 1))
    part(box('shelf', (0, 1.56, -0.88), (2.8, 0.04, 0.22), DARKWOOD, 0))
    part(ball('bulb', (0.2, 2.28, 0.9), (0.045, 0.055, 0.045), GLOW, 8, 6))
    part(box('bench', (-0.2, 0.47, 1.95), (2.0, 0.06, 0.32), BLUEWOOD, 0.01, 1))
    for s in (1, -1):
        part(box('benchleg', (-0.2 + s * 0.8, 0.2, 1.95), (0.07, 0.5, 0.28), BEAM, 0.01, 1))


def temple():
    """Small wooden hill temple with two slate roofs, one above the other. 4.6 m square."""
    model('temple')
    slab('plinth', (0, -0.7, 0), (6.4, 2.6, 6.4), STONE, 'stone', 2.2)
    slab('plinth2', (0, 0.75, 0), (5.2, 0.4, 5.2), STONE, 'stone', 2.2)
    for k in range(4):
        slab('step', (0, 0.52 - 0.28 * k, 2.85 + 0.30 * k), (1.9, 0.30, 0.42), STONE, 'stone', 1.4)
    slab('shrine', (0, 2.05, -0.1), (3.0, 2.3, 3.0), WHITE, 'carved', 1.0)
    for x in (-2.2, 2.2):
        for z in (-2.2, 0.0, 2.2):
            part(cylinder('post', (x, 2.05, z), (0, 1, 0), 0.10, 2.3, BEAM, 10, 0))
    for z in (-2.2, 2.2):
        part(cylinder('post', (0.95, 2.05, z), (0, 1, 0), 0.09, 2.3, BEAM, 10, 0))
        part(cylinder('post', (-0.95, 2.05, z), (0, 1, 0), 0.09, 2.3, BEAM, 10, 0))
        slab('frieze', (0, 3.18, z), (4.7, 0.34, 0.12), WHITE, 'carved', 0.68, 0)
    for x in (-2.2, 2.2):
        slab('frieze', (x, 3.18, 0), (0.12, 0.34, 4.7), WHITE, 'carved', 0.68, 0)
    opening('door', 0, 1.9, 1.42, 0.95, 1.8)

    def pyramid(base, top, half, inner):
        """Four slopes of slate around a square."""
        verts = [(s * half, base, t * half) for s, t in ((1, 1), (-1, 1), (-1, -1), (1, -1))] + [(s * inner, top, t * inner) for s, t in ((1, 1), (-1, 1), (-1, -1), (1, -1))]
        verts += [(v[0], v[1] - 0.12, v[2]) for v in verts[:4]] + [(v[0], v[1] - 0.12, v[2]) for v in verts[4:8]]
        x0, y0, w, h = RECTS['slate']
        for i in range(4):
            j = (i + 1) % 4
            cols, rows = max(2, round(half * 2 / 2.4 * 2)), 2
            grid_v, grid_f, uvs = [], [], []
            for r in range(rows):
                for c in range(cols):
                    quad = []
                    for u, v in ((c, r), (c + 1, r), (c + 1, r + 1), (c, r + 1)):
                        a, b = u / cols, v / rows
                        low = [verts[i][k] * (1 - a) + verts[j][k] * a for k in range(3)]
                        up = [verts[4 + i][k] * (1 - a) + verts[4 + j][k] * a for k in range(3)]
                        quad.append(len(grid_v))
                        grid_v.append(tuple(low[k] * (1 - b) + up[k] * b for k in range(3)))
                        uvs.append((u - c, v - r))
                    grid_f.append(tuple(quad))
            o = mesh_object('slates', grid_v, grid_f, SLATE)
            layer = uv_layer(o)
            for li, loop in enumerate(o.data.loops):
                fu, fv = uvs[loop.vertex_index]
                layer.data[li].uv = ((x0 + PAD + fu * (w - 2 * PAD) * 0.5) / SIZE, 1 - (y0 + PAD + (1 - fv) * (h - 2 * PAD) * 0.5) / SIZE)
            m = o.modifiers.new('thick', 'SOLIDIFY')
            m.thickness, m.offset = 0.09, -1
            part(fix_normals(apply_modifiers(o)))
            # Hip timbers.
            part(tube('hip', [tuple(verts[i]), tuple(verts[4 + i])], 0.07, BEAM, 6, False, 0))
        part(box('soffit', (0, base - 0.06, 0), (half * 1.9, 0.05, half * 1.9), BEAM, 0))
    pyramid(3.35, 4.75, 3.6, 1.45)
    slab('drum', (0, 5.05, 0), (2.5, 0.75, 2.5), WHITE, 'carved', 0.75)
    pyramid(5.35, 7.25, 2.25, 0.16)
    # A wooden fringe that rattles in the wind, seen as short pegs.
    for k in range(17):
        t = -3.4 + 6.8 * k / 16
        for s in (1, -1):
            part(cylinder('peg', (t, 3.12, s * 3.52), (0, 1, 0), 0.025, 0.24, BEAM, 5, 0), True)
            part(cylinder('peg', (s * 3.52, 3.12, t), (0, 1, 0), 0.025, 0.24, BEAM, 5, 0), True)
    part(lathe('kalash', [(0, -0.05), (0.18, -0.02), (0.10, 0.08), (0.22, 0.24), (0.24, 0.36), (0.12, 0.50), (0.07, 0.56), (0.11, 0.66), (0.05, 0.78), (0.015, 1.05), (0, 1.07)], (0, 7.25, 0), (0, 1, 0), GOLD, 18))
    # Bell in the porch, and red and saffron pennants.
    part(tube('bellrope', [(0, 3.05, 2.05), (0, 2.75, 2.05)], 0.012, BRASS, 5, False, 0), True)
    part(lathe('bell', [(0, 0.24), (0.05, 0.23), (0.09, 0.15), (0.11, 0.04), (0.15, 0), (0.12, 0.01), (0, 0.12)], (0, 2.50, 2.05), (0, 1, 0), BRASS, 14))
    for s in (1, -1):
        part(tube('flagpole', [(s * 2.9, 0.5, 2.9), (s * 2.9, 6.6, 2.9)], 0.045, BEAM, 7, False, 0))
        verts = [(s * 2.9 + dx, 6.5 - 1.5 * v / 4 - abs(dx) * 0.35 * (1 - v / 4) + 0.0, 2.9 + 0.05 * math.sin(dx * 5)) for v in range(5) for dx in [0.05 + k * 0.24 * (1 - v * 0.12) for k in range(5)]]
        faces = [(v * 5 + k, v * 5 + k + 1, v * 5 + k + 6, v * 5 + k + 5) for v in range(4) for k in range(4)]
        o = mesh_object('pennant', verts, faces, REDCLOTH if s > 0 else SAFFRON)
        m = o.modifiers.new('thick', 'SOLIDIFY')
        m.thickness = 0.01
        part(apply_modifiers(o))


def shelter():
    """Rain shelter where the bus stops. 4 by 2.2 m."""
    model('shelter')
    slab('base', (0, -0.75, 0), (4.4, 1.7, 2.6), OLD, 'concrete', 3)
    slab('back', (0, 1.3, -1.0), (4.0, 2.5, 0.18), PAINT, 'plaster', 2.4)
    for s in (1, -1):
        slab('side', (s * 1.92, 1.3, -0.35), (0.16, 2.5, 1.4), PAINT, 'plaster', 2.4)
        part(box('post', (s * 1.9, 1.3, 0.95), (0.16, 2.5, 0.16), CONCRETE, 0.01, 1))
    slab('roof', (0, 2.62, 0.05), (4.6, 0.16, 3.0), CONCRETE, 'concrete', 3)
    slab('bench', (0, 0.42, -0.65), (3.6, 0.10, 0.5), CONCRETE, 'concrete', 3)
    for x in (-1.5, 0, 1.5):
        part(box('leg', (x, 0.24, -0.65), (0.14, 0.32, 0.42), CONCRETE, 0))
    part(board('poster', (-1.1, 1.55, -0.90), 0.8, 0.8, 'poster', '+z', WHITE, 0.015))
    part(board('notice', (0.9, 1.6, -0.90), 1.3, 0.83, 'slogan0', '+z', WHITE, 0.015))


# --- Road furniture -----------------------------------------------------------------------------
def post(x, top, z=0.0, r=0.035):
    part(tube('signpost', [(x, -0.6, z), (x, top, z)], r, GALV, 7, False, 0))


def warning(name):
    model(f'sign_{name}')
    post(0, 2.55, -0.03)
    k = 0.95 / 224
    tri = [((x - 112) * k, 2.72 - y * k) for x, y in ((112, 6), (217, 201), (7, 201))]
    o = extrude('plate', round_poly(tri, 0.06, 3), 'z', 0.0, 0.02, GALV)
    part(picture(o, name, (0, -112 * k, 112 * k), (1, 2.72 - 224 * k, 2.72), lambda c, n: n[2] > 0.9))


def panel(name, rect, w, h, low, posts, flip=False):
    model(name)
    for x in posts:
        post(x, low + h - 0.05, -0.05, 0.045)
    face = board('board', (0, low + h / 2, 0), w, h, rect, '+z', GALV, 0.03)
    if flip:
        picture(face, rect, (0, w / 2, -w / 2), (1, low, low + h), lambda c, n: n[2] > 0.9)
    part(face)
    for y in (low + h * 0.25, low + h * 0.75):
        part(box('brace', (0, y, -0.03), (w * 0.9, 0.05, 0.03), GALV, 0), True)


def furniture():
    for n in ('hairpinLeft', 'hairpinRight', 'steep', 'rocks', 'cattle'):
        warning(n)
    panel('sign_horn', 'hornSign', 0.85, 0.85, 1.75, (0,))
    panel('sign_chevronRight', 'chevron', 0.75, 0.75, 0.9, (0,))
    panel('sign_chevronLeft', 'chevron', 0.75, 0.75, 0.9, (0,), flip=True)
    for i in range(4):
        panel(f'slogan{i}', f'slogan{i}', 2.2, 1.4, 1.2, (-0.8, 0.8))
    panel('sign_village', 'village', 2.7, 1.18, 1.5, (-1.0, 1.0))
    panel('sign_bridge', 'bridge', 2.0, 0.25, 1.9, (-0.7, 0.7))
    for i in range(3):
        model(f'mile{i}')
        part(box('foot', (0, -0.13, 0), (0.42, 0.54, 0.18), OLD, 0.012, 1))
        shape = [(-0.21, 0.14), (0.21, 0.14), (0.21, 0.52)] + [(0.21 * math.cos(math.pi * k / 10), 0.52 + 0.21 * math.sin(math.pi * k / 10)) for k in range(1, 10)] + [(-0.21, 0.52)]
        o = extrude('stone', shape, 'z', -0.09, 0.09, OLD)
        part(picture(bevel(o, 0.012, 1), f'mile{i}', (0, -0.21, 0.21), (1, 0.14, 0.73), lambda c, n: n[2] > 0.9))
    model('parapet')
    o = box('block', (0, 0.22, 0), (1.30, 1.16, 0.36), WHITE, 0.035, 2)
    part(repaint(tiled(o, 'plaster', 1.5), lambda x, y, z, n: WHITE))
    for s in (1, -1):
        part(box('band', (s * 0.40, 0.43, 0), (0.24, 0.76, 0.372), BLACK, 0.03, 2))
    model('rail')
    beam = [(0.0, 0.42), (0.045, 0.45), (0.045, 0.52), (0.0, 0.565), (0.0, 0.605), (0.045, 0.65), (0.045, 0.72), (0.0, 0.75)]
    verts = [(x, y, z) for x in (-2, 2) for z, y in beam]
    n = len(beam)
    o = mesh_object('beam', verts, [(k, k + 1, n + k + 1, n + k) for k in range(n - 1)], GALV)
    m = o.modifiers.new('thick', 'SOLIDIFY')
    m.thickness = 0.012
    part(apply_modifiers(o))
    for x in (-1.0, 1.0):
        part(box('post', (x, 0.05, -0.07), (0.12, 1.36, 0.10), GALV, 0.01, 1))
        part(box('reflector', (x, 0.585, 0.02), (0.08, 0.05, 0.01), YELLOW, 0), True)
    model('pole')
    part(limb('mast', [(0, -1.0, 0, 0.13), (0, 3.5, 0, 0.115), (0, 7.4, 0, 0.09)], BARK, 9))
    part(box('arm', (0, 6.9, 0), (1.9, 0.10, 0.10), BEAM, 0.01, 1))
    part(box('arm', (0, 6.3, 0), (1.1, 0.09, 0.09), BEAM, 0.01, 1))
    for x, y in ((-0.85, 6.95), (0.85, 6.95), (0, 7.42), (-0.45, 6.35)):
        part(lathe('insulator', [(0, 0), (0.045, 0.01), (0.06, 0.05), (0.03, 0.07), (0.055, 0.10), (0.03, 0.13), (0, 0.15)], (x, y, 0), (0, 1, 0), WHITE, 9), True)
    part(box('box', (0.13, 2.2, 0.10), (0.3, 0.42, 0.16), GALV, 0.02, 1))


def bridge():
    """One 3.5 m bay of the steel bridge, along z. The deck is drawn by the road."""
    model('bridge_bay')
    L = 3.5
    for s in (1, -1):
        x = s * 4.08
        for y in (0.06, 1.44):
            part(box('chord', (x, y, 0), (0.12, 0.11, L), BRIDGE, 0.01, 1))
        for k in range(3):
            part(box('vertical', (x, 0.75, -L / 2 + L * (k + 0.5) / 3), (0.08, 1.30, 0.07), BRIDGE, 0))
        for k in range(3):
            z0, z1 = -L / 2 + L * k / 3, -L / 2 + L * (k + 1) / 3
            zm = (z0 + z1) / 2
            for a, b in (((z0, 0.75), (zm, 1.40)), ((zm, 1.40), (z1, 0.75)), ((z1, 0.75), (zm, 0.10)), ((zm, 0.10), (z0, 0.75))):
                part(tube('diagonal', [(x, a[1], a[0]), (x, b[1], b[0])], 0.032, BRIDGE, 4, False, 0))
        part(box('raker', (s * 4.42, 0.55, 0), (0.07, 1.35, 0.07), BRIDGE, 0, rot=(0, 0, s * 24)))
        part(box('plate', (x + s * 0.07, 0.75, L / 2), (0.03, 0.9, 0.26), BRIDGE, 0))
        for y in (0.45, 1.05):
            for z in (-0.07, 0.07):
                part(cylinder('bolt', (x + s * 0.09, y, L / 2 + z), (1, 0, 0), 0.025, 0.03, STEEL, 6, 0), True)
    part(box('transom', (0, -0.82, 0), (9.6, 0.42, 0.20), BRIDGE, 0.01, 1))
    for x in (-3.0, -1.5, 0, 1.5, 3.0):
        part(box('stringer', (x, -0.62, 0), (0.12, 0.24, L), BRIDGE, 0))
    slab('deck', (0, -0.31, 0), (7.9, 0.58, L), OLD, 'concrete', 3.5, 0)
    slab('kerb', (3.86, 0.07, 0), (0.18, 0.18, L), WHITE, 'plaster', 1.5, 0)
    slab('kerb', (-3.86, 0.07, 0), (0.18, 0.18, L), WHITE, 'plaster', 1.5, 0)
    model('abutment')
    slab('wall', (0, -3.6, -1.2), (10.4, 6.0, 3.4), STONE, 'stone', 2.4)
    slab('cap', (0, -0.42, 0.2), (10.6, 0.36, 0.8), CONCRETE, 'concrete', 3)
    for s in (1, -1):
        slab('wing', (s * 5.0, -2.2, -3.4), (0.5, 5.2, 7.0), STONE, 'stone', 2.4)
        slab('pillar', (s * 4.5, 0.4, -0.4), (0.7, 2.6, 0.7), WHITE, 'plaster', 1.5)
        part(box('band', (s * 4.5, 1.1, -0.4), (0.72, 0.3, 0.72), RED, 0.01, 1))
        part(box('cap', (s * 4.5, 1.76, -0.4), (0.86, 0.12, 0.86), CONCRETE, 0.02, 1))


def gallery():
    """Concrete tunnel mouth. It opens at z = 0 and runs back 22 m into the dark."""
    model('gallery')
    half, h, deep, wall = 4.6, 5.6, 22.0, 0.4
    for s in (1, -1):
        slab('side', (s * (half + wall / 2), h / 2 - 0.8, -deep / 2 - 0.6), (wall, h + 1.6, deep + 1.2), CONCRETE, 'concrete', 3)
        part(box('stripe', (s * (half - 0.005), 1.05, -deep / 2), (0.02, 0.32, deep - 0.4), YELLOW, 0))
        # Corbels turn the square section into an arch.
        for k, (dx, dy) in enumerate(((0.55, 0.35), (1.2, 0.18))):
            part(box('haunch', (s * (half - dx / 2), h - dy / 2, -deep / 2 - 0.05), (dx, dy + 0.02, deep), OLD, 0))
        slab('wing', (s * (half + 3.4), 1.6, 0.25), (6.0, 9.6, 0.7), STONE, 'stone', 2.4)
        slab('wingcap', (s * (half + 3.4), 6.5, 0.25), (6.2, 0.28, 0.95), CONCRETE, 'concrete', 3)
        for k in range(5):
            part(box('lamp', (s * 3.1, h - 0.30, -2.6 - 4.4 * k), (0.34, 0.10, 0.9), GLOW, 0.02, 1))
        slab('jamb', (s * (half + 0.35), h / 2 - 0.4, 0.4), (0.8, h + 1.8, 1.2), CONCRETE, 'concrete', 3)
        for k in range(6):
            part(box('hazard', (s * (half + 0.35), 0.35 + 0.42 * k, 1.012), (0.8, 0.21, 0.02), YELLOW if k % 2 else BLACK, 0))
    slab('roof', (0, h + 0.35, -deep / 2 - 0.4), (half * 2 + wall * 2, 0.7, deep + 0.8), CONCRETE, 'concrete', 3)
    slab('lintel', (0, h + 0.85, 0.45), (half * 2 + 1.5, 1.7, 1.3), CONCRETE, 'concrete', 3)
    slab('cornice', (0, h + 1.80, 0.5), (half * 2 + 2.0, 0.24, 1.6), CONCRETE, 'concrete', 3)
    part(board('name', (0, h + 0.85, 1.13), 6.6, 1.32, 'tunnel', '+z', WHITE, 0.05))
    end = box('dark', (0, h / 2, -deep - 0.7), (half * 2 + 0.6, h + 1.0, 0.1), VOID, 0)
    part(end)
    for s in (1, -1):
        pts = [(s * (half + 0.02), 3.9, -0.8), (s * (half + 0.02), 3.9, -deep)]
        part(tube('conduit', pts, 0.05, STEEL, 6, False, 0), True)


def flags():
    """6 m of prayer flags along x, sagging in the middle. The cord starts and ends at y = 0."""
    model('flags')
    n = 15

    def cord(x):
        return -0.55 * (1 - (x / 3) ** 2)
    part(tube('cord', [(-3 + 6 * k / 14, cord(-3 + 6 * k / 14), 0) for k in range(15)], 0.008, WHITE, 4, False, 0))
    x0, y0, w, h = RECTS['flags']
    for k in range(n):
        a, b = -2.94 + 0.392 * k, -2.94 + 0.392 * k + 0.33
        verts = [(a + (b - a) * u / 2, cord(a + (b - a) * u / 2) - 0.40 * v / 2, 0) for v in range(3) for u in range(3)]
        faces = [(v * 3 + u, v * 3 + u + 1, v * 3 + u + 4, v * 3 + u + 3) for v in range(2) for u in range(2)]
        # Both sides are drawn.
        o = mesh_object('flag', verts + verts, faces + [tuple(9 + i for i in reversed(f)) for f in faces], CLOTH)
        layer = uv_layer(o)
        for li, loop in enumerate(o.data.loops):
            i = loop.vertex_index % 9
            u, v = (i % 3) / 2, (i // 3) / 2
            layer.data[li].uv = ((x0 + 4 + (k % 5 + 0.02 + 0.96 * u) * (w - 8) / 5) / SIZE, 1 - (y0 + 4 + v * (h - 8)) / SIZE)
        part(o)


# --- Animals and people -------------------------------------------------------------------------
def cow(name, lying):
    model(name)
    d = -0.52 if lying else 0
    part(ball('barrel', (0, 0.98 + d, -0.02), (0.30, 0.335, 0.62), COAT, 16, 10, 3))
    part(ball('chest', (0, 0.96 + d, 0.42), (0.25, 0.32, 0.30), COAT, 14, 9))
    part(ball('rump', (0, 1.03 + d, -0.50), (0.275, 0.30, 0.30), COAT, 14, 9))
    part(ball('hump', (0, 1.27 + d, 0.42), (0.13, 0.11, 0.24), COAT, 12, 8))
    part(limb('neck', [(0, 1.08 + d, 0.56, 0.235), (0, 1.21 + d, 0.79, 0.17), (0, 1.33 + d, 0.95, 0.125)], COAT, 12))
    part(ball('dewlap', (0, 0.94 + d, 0.74), (0.045, 0.20, 0.17), COAT, 10, 7, -20))
    part(limb('head', [(0, 1.38 + d, 0.99, 0.125), (0, 1.30 + d, 1.15, 0.10), (0, 1.20 + d, 1.30, 0.075)], COAT, 12))
    part(ball('muzzle', (0, 1.17 + d, 1.355), (0.078, 0.07, 0.075), MUZZLE, 12, 8))
    part(ball('udder', (0, 0.70 + d, -0.36), (0.13, 0.10, 0.15), UDDER, 10, 6), lying)
    for s in (1, -1):
        part(ball('eye', (s * 0.098, 1.37 + d, 1.10), (0.02, 0.024, 0.026), HAIR, 7, 5), True)
        part(limb('horn', [(s * 0.075, 1.48 + d, 0.97, 0.024), (s * 0.13, 1.58 + d, 0.96, 0.018), (s * 0.12, 1.69 + d, 0.99, 0.008)], HORNC, 7))
        ear = ball('ear', (0, 0, 0), (0.12, 0.022, 0.055), COATDARK, 9, 6)
        ear.data.transform(Matrix.Translation(V(s * 0.21, 1.39 + d, 0.95)) @ Matrix.Rotation(math.radians(s * 22), 4, 'Y'))
        part(ear)
        if lying:
            part(limb('foreleg', [(s * 0.16, 0.36, 0.42, 0.10), (s * 0.22, 0.14, 0.66, 0.065), (s * 0.20, 0.07, 0.40, 0.045), (s * 0.19, 0.05, 0.30, 0.05)], COAT, 9))
            part(limb('hindleg', [(s * 0.20, 0.42, -0.46, 0.17), (s * 0.30, 0.16, -0.24, 0.09), (s * 0.31, 0.07, -0.02, 0.05), (s * 0.31, 0.05, 0.10, 0.05)], COAT, 9))
        else:
            step = 0.09 * s
            part(limb('foreleg', [(s * 0.15, 0.86, 0.42, 0.115), (s * 0.15, 0.52, 0.44 + step, 0.062), (s * 0.15, 0.30, 0.43 + step, 0.048), (s * 0.15, 0.10, 0.45 + step, 0.045)], COAT, 9))
            part(limb('hindleg', [(s * 0.16, 0.92, -0.50, 0.17), (s * 0.16, 0.58, -0.44 - step, 0.085), (s * 0.16, 0.36, -0.60 - step, 0.05), (s * 0.16, 0.10, -0.56 - step, 0.046)], COAT, 9))
            for z in (0.46 + step, -0.55 - step):
                part(cylinder('hoof', (s * 0.15, 0.045, z), (0, 1, 0), 0.058, 0.09, MUZZLE, 9, 0.01))
    part(limb('tail', [(0, 1.18 + d, -0.78, 0.028), (0.02, 0.95 + d, -0.86, 0.02), (0.05, max(0.12, 0.62 + d), -0.86, 0.018)], COAT, 7))
    part(ball('tuft', (0.05, max(0.08, 0.52 + d), -0.86), (0.035, 0.10, 0.035), HAIR, 7, 5))
    # A bell on a red cord.
    part(lathe('collar', [(0.165, -0.015), (0.18, 0), (0.165, 0.015)], (0, 1.20 + d, 0.77), (0, 0.55, 0.83), RED, 14, True), True)
    part(ball('bell', (0, 1.0 + d, 0.90), (0.04, 0.05, 0.04), BRASS, 8, 6), True)


def cap(x, y, z):
    """Himachali cap: grey wool with a bright woven band across the front."""
    part(lathe('cap', [(0.102, -0.03), (0.108, 0.0), (0.106, 0.075), (0.09, 0.09), (0, 0.095)], (x, y, z), (0, 1, 0), WOOL, 16))
    band = lathe('band', [(0.111, 0.0), (0.113, 0.01), (0.112, 0.06), (0.109, 0.07)], (x, y, z), (0, 1, 0), RED, 16)
    part(picture(band, 'rug', (0, x - 0.11, x + 0.11), (1, y, y + 0.07)))


def head(x, y, z, scarf=None):
    part(ball('head', (x, y, z), (0.088, 0.115, 0.10), SKIN, 14, 10))
    part(ball('nose', (x, y - 0.01, z + 0.098), (0.016, 0.024, 0.02), SKIN, 6, 5), True)
    part(limb('neck', [(x, y - 0.17, z - 0.02, 0.05), (x, y - 0.09, z - 0.01, 0.05)], SKIN, 8))
    if scarf:
        part(ball('scarf', (x, y + 0.03, z - 0.025), (0.102, 0.112, 0.105), scarf, 14, 9))
        part(ball('knot', (x, y - 0.06, z - 0.12), (0.05, 0.07, 0.03), scarf, 8, 6))
    else:
        part(ball('hair', (x, y + 0.02, z - 0.02), (0.094, 0.11, 0.10), HAIR, 12, 8))
        part(ball('moustache', (x, y - 0.045, z + 0.09), (0.04, 0.012, 0.016), HAIR, 7, 4), True)


def standing(name, robe, scarf, shawl):
    model(name)
    if scarf:
        part(lathe('skirt', [(0, 0.10), (0.21, 0.10), (0.225, 0.13), (0.19, 0.5), (0.155, 0.85), (0.15, 1.0), (0, 1.02)], (0, 0, 0), (0, 1, 0), robe, 16))
    else:
        for s in (1, -1):
            part(limb('leg', [(s * 0.085, 0.90, 0, 0.085), (s * 0.09, 0.5, 0.015, 0.068), (s * 0.095, 0.13, 0, 0.052)], robe, 10))
    part(limb('torso', [(0, 0.92, 0, 0.145), (0, 1.12, 0, 0.14), (0, 1.31, 0, 0.155), (0, 1.38, 0, 0.11)], SHIRT if not scarf else robe, 13))
    part(ball('shoulders', (0, 1.35, 0), (0.205, 0.075, 0.10), WOOL if not scarf else robe, 12, 7))
    for s in (1, -1):
        part(limb('shoe', [(s * 0.095, 0.05, -0.02, 0.045), (s * 0.10, 0.045, 0.13, 0.04)], SHOE, 8))
        part(limb('arm', [(s * 0.19, 1.33, 0, 0.055), (s * 0.235, 1.10, 0.02, 0.045), (s * 0.17, 0.95, 0.16, 0.036)], WOOL if not scarf else robe, 9))
        part(ball('hand', (s * 0.13, 0.94, 0.20), (0.035, 0.03, 0.045), SKIN, 8, 6))
    if shawl:
        o = lathe('shawl', [(0.10, 1.44), (0.20, 1.38), (0.245, 1.28), (0.25, 1.10), (0.235, 0.86), (0.225, 0.86), (0.24, 1.10), (0.235, 1.27), (0.19, 1.36), (0.09, 1.42)], (0, 0, -0.01), (0, 1, 0), WHITE, 18)
        part(picture(o, 'rug', (0, -0.25, 0.25), (1, 0.86, 1.44)))
    else:
        part(limb('vest', [(0, 0.94, 0, 0.158), (0, 1.12, 0, 0.155), (0, 1.30, 0, 0.165)], WOOL, 13))
    head(0, 1.57, 0.02, scarf)
    if not scarf:
        cap(0, 1.625, 0.0)


def sitting():
    model('person_sit')
    y = 0.50
    part(limb('torso', [(0, y + 0.08, 0, 0.15), (0, y + 0.28, 0.0, 0.145), (0, y + 0.48, 0.03, 0.155), (0, y + 0.55, 0.03, 0.10)], WOOL, 13))
    part(ball('shoulders', (0, y + 0.52, 0.03), (0.205, 0.07, 0.10), WOOL, 12, 7))
    for s in (1, -1):
        part(limb('thigh', [(s * 0.09, y + 0.07, 0.02, 0.085), (s * 0.12, y + 0.07, 0.40, 0.065), (s * 0.12, y - 0.10, 0.44, 0.058), (s * 0.12, 0.12, 0.42, 0.05)], SHIRT, 10))
        part(limb('shoe', [(s * 0.12, 0.05, 0.40, 0.045), (s * 0.13, 0.045, 0.55, 0.04)], SHOE, 8))
        part(limb('arm', [(s * 0.19, y + 0.50, 0.03, 0.055), (s * 0.235, y + 0.28, 0.12, 0.045), (s * 0.08, y + 0.30, 0.30, 0.036)], WOOL, 9))
        part(ball('hand', (s * 0.05, y + 0.31, 0.33), (0.034, 0.034, 0.04), SKIN, 8, 6))
    part(cylinder('chai', (0, y + 0.35, 0.35), (0, 1, 0), 0.032, 0.09, BRASS, 9, 0))
    head(0, y + 0.74, 0.06)
    cap(0, y + 0.795, 0.04)


def yard():
    model('hay')
    part(ball('stack', (0, 0.9, 0), (1.1, 1.25, 1.1), STRAW, 14, 9))
    part(limb('centrepole', [(0, 0, 0, 0.05), (0, 2.6, 0, 0.035)], BARK, 6))
    for k in range(40):
        a, t = random.uniform(0, 6.28), random.uniform(0.2, 1.4)
        r = 1.1 * math.sqrt(max(0.05, 1 - ((t - 0.9) / 1.25) ** 2))
        x, z = r * math.cos(a), r * math.sin(a)
        part(tube('wisp', [(x, t, z), (x * 1.13, t - 0.16, z * 1.13)], 0.012, STRAW, 3, False, 0), True)
    model('wood')
    logs(0, 0, 2.4, 7, 0.095)
    for s in (1, -1):
        part(box('stake', (s * 1.28, 0.6, 0), (0.08, 1.4, 0.08), BEAM, 0.01, 1))
    model('drywall')
    slab('wall', (0, 0.1, 0), (3.2, 1.5, 0.5), STONE, 'stone', 1.8, 0.05)
    for k in range(5):
        part(ball('cope', (-1.28 + 0.64 * k, 0.88, random.uniform(-0.04, 0.04)), (0.34, 0.10, 0.26), OLD, 8, 5))


for build in (house_a, house_b, house_c, dhaba, tea, temple, shelter, furniture, bridge, gallery, flags, lambda: cow('cow', False), lambda: cow('cow_lying', True),
              lambda: standing('person_a', PLUM, RED, True), lambda: standing('person_b', TEAL, None, False), sitting, yard):
    build()
for name in list(MODELS):
    if ONLY and name not in ONLY:
        for o in MODELS.pop(name):
            kit.discard(o)
LOW = {'house_a': 0.3, 'house_b': 0.3, 'house_c': 0.35, 'dhaba': 0.35, 'tea': 0.4, 'temple': 0.35, 'shelter': 0.6, 'gallery': 0.8, 'bridge_bay': 0.6, 'abutment': 0.9, 'cow': 0.3, 'cow_lying': 0.3,
       'person_a': 0.3, 'person_b': 0.3, 'person_sit': 0.3, 'parapet': 0.35, 'rail': 0.8, 'pole': 0.5, 'hay': 0.6, 'wood': 0.35, 'drywall': 0.6, 'flags': 0.7}
for name in MODELS:
    LOW.setdefault(name, 0.6)
export(os.path.join(HERE, '../../apps/client/public/models', 'roadside.glb' if not ONLY else 'roadside-draft.glb'), LOW, 1.1)
