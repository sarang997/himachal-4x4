"""Builds the Switchback truck and writes it as glTF.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/truck/build.py [-- --draft] [--raw]

--draft bakes a coarse occlusion texture for quick iteration. --raw skips mesh compression.

Original design. No scanned, traced or third-party assets."""
import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import *  # noqa: E402,F403
import kit  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.join(HERE, '../../apps/client/public/models')

bpy.ops.wm.read_factory_settings(use_empty=True)

F = {}


def finish(name, *args, **kw):
    F[name] = Finish(name, *args, **kw)
    return F[name]


PAINT = finish('paint', 0x1F5A5C, 0.38, 0.35, kind='paint')
TRIM = finish('trim', 0x26282A, 0.78)
SATIN = finish('satin', 0x17191A, 0.42)
RUBBER = finish('rubber', 0x1B1B1A, 0.92)
TYRE = finish('tyre', 0x1E1E1D, 0.9)
STEEL = finish('steel', 0x2B2D2F, 0.5, 0.65)
BRONZE = finish('bronze', 0x8A6238, 0.36, 0.85)
GRILLE = finish('grille', 0x74583C, 0.42, 0.7)
METAL = finish('metal', 0x9EA2A5, 0.32, 0.9)
UNDER = finish('under', 0x141516, 0.85, 0.2)
SEAT = finish('seat', 0x2C2622, 0.8)
CABIN = finish('cabin', 0x1A1C1E, 0.85)
SOLAR = finish('solar', 0x10203C, 0.16, 0.3)
BAND = finish('band', 0x9A8A6C, 0.6)
LINE = finish('line', 0xA9B4BF, 0.35, 0.8)
HOOK = finish('hook', 0xA8371F, 0.5, 0.2)
CANVAS = finish('canvas', 0x5E5A43, 0.95)
ORANGE = finish('orange', 0xC8641E, 0.7)
FLAGS = [finish(f'flag{i}', c, 0.95) for i, c in enumerate((0x2F62A8, 0xE9E4D6, 0xB3322B, 0x3E7D47, 0xE0B238))]
GLASS = finish('glass', 0x0E1518, 0.05, 0.0, kind='glass')
# The metal channel of a light holds which circuit it belongs to.
HEAD = finish('head', 0xFFF6E6, 0.15, 0.0, kind='lights')
STOP = finish('stop', 0x9A1512, 0.25, 1.0, kind='lights')
REVERSE = finish('reverse', 0xE4E2DA, 0.25, 2.0, kind='lights')
AMBER = finish('amber', 0xE8871C, 0.25, 3.0, kind='lights')

AXLE, TRACK, R = 1.3, 0.81, 0.42
BELT, ROOF = 0.78, 1.385


def lerp(a, b, t):
    return a + (b - a) * t


def step(a, b, x):
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# --- Wheel arches ----------------------------------------------------------------------------
def arch(angle, rx, ry, power=2.7):
    c, s = math.cos(angle), math.sin(angle)
    k = (abs(c) ** power + abs(s) ** power) ** (-1 / power)
    return rx * c * k, ry * s * k


def well(z):
    pts = [arch(math.pi * i / 22, 0.515, 0.61) for i in range(23)]
    return [(z + a, b) for a, b in pts] + [(z - 0.515, -0.6), (z + 0.515, -0.6)]


def cut_wells(obj):
    for z in (AXLE, -AXLE):
        for lo, hi in ((0.47, 1.2), (-1.2, -0.47)):
            boolean(obj, extrude('well', well(z), 'x', lo, hi, UNDER))
    return obj


def flare(side, z):
    n = 26
    # The outer end meets the bumper, the inner end runs down to the sill.
    lo, hi = (math.radians(20), math.radians(172)) if z > 0 else (math.radians(8), math.radians(160))

    def section(_, t):
        a = lerp(lo, hi, t)
        taper = 1 - 0.25 * abs(2 * t - 1) ** 3
        out = []
        for grow, x in ((0.0, 0.735), (0.0, 0.895), (0.008, 0.918), (0.032, 0.928), (0.062, 0.912), (0.082, 0.862), (0.086, 0.735)):
            dz, dy = arch(a, 0.50 + grow, 0.595 + grow * 0.95)
            out.append((side * (0.735 + (x - 0.735) * taper), dy, z + dz))
        return out
    return add(bevel(sweep('flare', n, section, TRIM), 0.004, 1, 50))


# --- Greenhouse ------------------------------------------------------------------------------
def side_x(y):
    return lerp(0.735, 0.655, (y - BELT) / (ROOF - BELT))


def screen_z(y):
    return lerp(0.615, 0.285, (y - BELT) / (ROOF - BELT))


def rear_z(y):
    return lerp(-1.855, -1.785, (y - BELT) / (ROOF - BELT))


def hull(name, fin, inset, front=None, back=None, lift=0.0):
    """Cabin volume moved inward by `inset`, optionally clipped between two z planes."""
    verts = []
    for y in (BELT - 0.02 - (0.0 if inset else 0.0), ROOF - inset - lift):
        zf = (front if front is not None else screen_z(y) - inset)
        zb = (back if back is not None else rear_z(y) + inset)
        x = side_x(y) - inset
        verts += [(x, y, zf), (-x, y, zf), (-x, y, zb), (x, y, zb)]
    faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    return fix_normals(mesh_object(name, verts, faces, fin))


def shrink(poly, d):
    """Moves every edge of a convex polygon inward by d."""
    pts = [Vector(p) for p in poly]
    area = sum(pts[i - 1].x * pts[i].y - pts[i].x * pts[i - 1].y for i in range(len(pts)))
    sign = 1 if area > 0 else -1
    lines = []
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        e = (b - a).normalized()
        nrm = Vector((-e.y, e.x)) * sign
        lines.append((a + nrm * d, e))
    out = []
    for i in range(len(lines)):
        (p, d1), (q, d2) = lines[i - 1], lines[i]
        cross = d1.x * d2.y - d1.y * d2.x
        t = ((q - p).x * d2.y - (q - p).y * d2.x) / cross
        out.append(tuple(p + d1 * t))
    return out


WINDOWS = [
    # polygon, axis, extent, which shell it belongs to
    ([(-0.655, 0.835), (0.655, 0.835), (0.595, 1.322), (-0.595, 1.322)], 'z', (0.05, 1.0), 'front'),
    ([(0.475, 0.815), (-0.455, 0.815), (-0.455, 1.318), (0.215, 1.318)], 'x', (-1, 1), 'front'),
    ([(-0.71, 0.86), (-0.71, 1.298), (-1.64, 1.298), (-1.685, 0.86)], 'x', (-1, 1), 'rear'),
    ([(-0.52, 0.90), (0.52, 0.90), (0.47, 1.29), (-0.47, 1.29)], 'z', (-2.0, -1.4), 'rear'),
]


def greenhouse():
    for which, fin, front, back in (('front', PAINT, None, -0.545), ('rear', TRIM, -0.555, None)):
        shell = hull(which, fin, 0, front, back)
        bevel(shell, 0.028, 3, 40)
        inner = hull('inner', CABIN, 0.05, (0.0 if which == 'rear' else None), (-0.9 if which == 'front' else None))
        boolean(shell, inner)
        for poly, axis, (lo, hi), owner in WINDOWS:
            if owner == which:
                boolean(shell, extrude('opening', round_poly(poly, 0.05), axis, lo, hi, SATIN))
        add(bevel(shell, 0.005, 2, 40))
    for poly, axis, (lo, hi), _ in WINDOWS:
        # Rubber seal around the opening, then the pane just inside it.
        seal = boolean(hull('seal', RUBBER, 0.004), hull('x', RUBBER, 0.03))
        boolean(seal, extrude('ring', round_poly(shrink(poly, -0.006), 0.055), axis, lo, hi, RUBBER), 'INTERSECT')
        boolean(seal, extrude('ring', round_poly(shrink(poly, 0.02), 0.04), axis, lo, hi, RUBBER))
        add(seal)
        pane = boolean(hull('pane', GLASS, 0.013), hull('x', GLASS, 0.019))
        boolean(pane, extrude('cut', round_poly(shrink(poly, 0.012), 0.045), axis, lo, hi, GLASS), 'INTERSECT')
        add(pane)
    # Roof skin with shallow pressed ribs.
    roof = extrude('roof', round_poly([(-0.665, 0.30), (0.665, 0.30), (0.665, -1.80), (-0.665, -1.80)], 0.07), 'y', ROOF - 0.03, ROOF + 0.035, TRIM)
    add(bevel(roof, 0.022, 3))
    for x in (-0.42, -0.21, 0, 0.21, 0.42):
        add(box('rib', (x, ROOF + 0.036, -0.76), (0.05, 0.016, 1.78), TRIM, 0.007))
    # Drip rails, wipers and washer jets.
    for s in (1, -1):
        add(tube('drip', [(s * 0.70, ROOF - 0.045, 0.27), (s * 0.70, ROOF - 0.035, -0.7), (s * 0.70, ROOF - 0.045, -1.785)], 0.008, TRIM, 6))
    for x, a in ((0.36, 0.50), (-0.22, 0.52)):
        base, tip = (x, BELT + 0.045, 0.612), (x - a, BELT + 0.13, 0.585)
        add(tube('wiper', [base, (x - 0.06, BELT + 0.075, 0.612), tip], 0.007, SATIN, 6))
        add(tube('blade', [(x - a - 0.10, BELT + 0.165, 0.553), (x - a + 0.32, BELT + 0.075, 0.592)], 0.007, RUBBER, 6))
        add(cylinder('pivot', (x, BELT + 0.045, 0.612), (0, 0.6, 1), 0.017, 0.03, SATIN, 12))


# --- Lower body ------------------------------------------------------------------------------
def groove(obj, axis, centre, size):
    boolean(obj, box('groove', centre, size, SATIN, 0))


def tub():
    side = [(0.578, 0.12), (0.578, 0.765), (0.55, 0.785), (-1.83, 0.785), (-1.875, 0.74), (-1.875, 0.14), (-1.83, 0.10), (0.54, 0.10)]
    t = extrude('tub', side, 'x', -0.752, 0.752, PAINT)
    bevel(t, 0.03, 4, 25)
    cut_wells(t)
    # Interior space under the glass.
    boolean(t, box('cockpit', (0, 0.62, -0.62), (1.36, 0.62, 2.2), CABIN, 0.03))
    for s in (1, -1):
        for z in (0.44, -0.515):
            groove(t, 'x', (s * 0.76, 0.46, z), (0.045, 0.68, 0.009))
        groove(t, 'x', (s * 0.76, 0.155, -0.04), (0.045, 0.009, 0.96))
        # A pressed swage line gives the flank a highlight.
        boolean(t, box('swage', (s * 0.773, 0.655, -0.64), (0.05, 0.02, 3.1), PAINT, 0.009, 2))
    # Tailgate outline.
    for x in (-0.60, 0.60):
        groove(t, 'z', (x, 0.50, -1.88), (0.009, 0.66, 0.045))
    groove(t, 'z', (0, 0.19, -1.88), (1.2, 0.009, 0.045))
    add(bevel(t, 0.004, 2, 45))

    for s in (1, -1):
        # Pull handle in a recess, exposed hinges, fuel flap and door trim.
        add(box('cup', (s * 0.748, 0.645, -0.40), (0.012, 0.055, 0.15), SATIN, 0.005))
        add(tube('handle', [(s * 0.75, 0.65, -0.335), (s * 0.785, 0.65, -0.35), (s * 0.785, 0.65, -0.45), (s * 0.75, 0.65, -0.465)], 0.0105, SATIN, 8))
        for y in (0.30, 0.60):
            add(box('hinge', (s * 0.763, y, 0.44), (0.022, 0.055, 0.10), PAINT, 0.007))
            add(cylinder('pin', (s * 0.777, y, 0.445), (0, 1, 0), 0.012, 0.062, SATIN, 12))
        add(box('sill', (s * 0.752, 0.135, -0.04), (0.02, 0.055, 1.14), TRIM, 0.006))
    # Wheel tubs, so the cabin is closed off above the rear tyres.
    for s in (1, -1):
        lo, hi = sorted((s * 0.455, s * 0.742))
        curve = [(a, b) for a, b in well(-AXLE) if b > 0.05]
        grown = [(-AXLE + (a + AXLE) * 1.03, b * 1.025) for a, b in curve] + [(-AXLE - 0.53, 0.04), (-AXLE + 0.53, 0.04)]
        shell = extrude('wheeltub', grown, 'x', lo, hi, UNDER)
        lo, hi = sorted((s * 0.468, s * 1.2))
        boolean(shell, extrude('well', well(-AXLE), 'x', lo, hi, UNDER))
        add(shell)
        # Woven-pattern trim along the door: a row of peaks between two pinstripes.
        for y in (0.215, 0.305):
            add(box('stripe', (s * 0.7525, y, -0.038), (0.003, 0.006, 0.90), BAND, 0))
        for i in range(12):
            z = 0.375 - i * 0.0752
            lo, hi = sorted((s * 0.750, s * 0.754))
            add(extrude('peak', [(z + 0.030, 0.228), (z - 0.030, 0.228), (z, 0.274)], 'x', lo, hi, BAND))
            add(extrude('peak', [(z - 0.0376 + 0.013, 0.292), (z - 0.0376 - 0.013, 0.292), (z - 0.0376, 0.271)], 'x', lo, hi, GRILLE))
    add(cylinder('fuel', (0.752, 0.70, -1.70), (1, 0, 0), 0.05, 0.018, TRIM, 24))
    add(cylinder('fuelcap', (0.764, 0.70, -1.70), (1, 0, 0), 0.024, 0.016, SATIN, 14))


def fenders():
    for s in (1, -1):
        profile = [(0.588, 0.12), (0.588, 0.728), (1.68, 0.69), (1.83, 0.64), (1.872, 0.53), (1.872, 0.28), (1.84, 0.18)]
        lo, hi = sorted((s * 0.455, s * 0.752))
        f = extrude('fender', round_poly(profile, [0.004, 0.02, 0.08, 0.06, 0.06, 0.04, 0.02]), 'x', lo, hi, PAINT)
        bevel(f, 0.034, 4, 40)
        lo, hi = sorted((s * 0.47, s * 1.2))
        boolean(f, extrude('well', well(AXLE), 'x', lo, hi, UNDER))
        # Room for the headlamp, which overlaps the inner edge of the fender.
        boolean(f, cylinder('hole', (s * 0.452, 0.49, 1.82), (0, 0, 1), 0.137, 0.3, SATIN, 40, 0))
        boolean(f, box('lampcut', (s * 0.678, 0.505, 1.872), (0.125, 0.085, 0.07), SATIN, 0.012))
        boolean(f, box('ventcut', (s * 0.76, 0.52, 0.70), (0.05, 0.13, 0.15), SATIN, 0.01))
        add(bevel(f, 0.004, 2, 45))
        for i in range(4):
            add(box('louvre', (s * 0.746, 0.475 + i * 0.03, 0.70), (0.02, 0.012, 0.14), SATIN, 0.004, 2, (0, 0, s * 28)))
        # Corner lamp: white running light above an amber indicator.
        add(box('drl', (s * 0.678, 0.523, 1.856), (0.108, 0.026, 0.02), HEAD, 0.006))
        add(box('turn', (s * 0.678, 0.489, 1.856), (0.108, 0.022, 0.02), AMBER, 0.006))
        for z in (AXLE, -AXLE):
            flare(s, z)
        add(box('marker', (s * 0.912, 0.648, AXLE + 0.05), (0.026, 0.022, 0.075), AMBER, 0.007, 2, (0, 0, s * -38)))
        for z in (AXLE, -AXLE):
            for k in range(7):
                a = math.radians((34 if z > 0 else 26) + k * 20)
                dz, dy = arch(a, 0.538, 0.631)
                lo, hi = (20, 172) if z > 0 else (8, 160)
                x = 0.735 + 0.191 * (1 - 0.25 * abs(2 * (math.degrees(a) - lo) / (hi - lo) - 1) ** 3)
                h = s * 0.005
                add(lathe('bolt', [(0, h), (0.007, h), (0.0095, 0)], (s * x, dy, z + dz), (1, 0, 0), STEEL, 6))
    # Engine bay and inner structure, so nothing is see-through.
    add(box('bay', (0, 0.37, 1.20), (0.915, 0.58, 1.23), UNDER, 0.02))


def bonnet():
    back, front = 0.592, 1.858

    def half_width(z):
        return lerp(0.665, 0.605, step(0.6, 1.84, z))

    def top(z):
        t = (z - back) / (front - back)
        nose = min(1.0, max(0.0, (z - 1.725) / (front - 1.725)))
        return lerp(0.79, 0.742, t) - 0.055 * (1 - math.sqrt(1 - nose * nose))

    def point(u, z):
        w = half_width(z)
        a, s = abs(u), (1 if u >= 0 else -1)
        y = top(z)
        if z == front:
            # The lip turns under behind the grille.
            return (s * w * min(a, 1), 0.66 - max(0, a - 1) * 0.05, z - 0.012)
        if a <= 1:
            crown = 0.022 * (1 - a * a)
            bulge = 0.028 * (1 - step(0.42, 0.56, a)) * step(0.60, 0.74, z) * (1 - 0.6 * step(1.35, 1.8, z))
            edge = max(0.0, (a - 0.93) / 0.07)
            return (s * w * a, y + crown + bulge - 0.028 * (1 - math.sqrt(max(0.0, 1 - edge * edge))), z)
        return (s * w, y - 0.028 - (a - 1) * 0.10, z)

    half = [0.14, 0.28, 0.40, 0.43, 0.46, 0.49, 0.52, 0.55, 0.58, 0.68, 0.80, 0.90, 0.93, 0.955, 0.975, 0.99, 1.0, 1.45, 2.0]
    us = [-u for u in reversed(half)] + [0.0] + half
    vs = [back, 0.62, 0.65, 0.68, 0.71, 0.74, 0.85, 1.0, 1.15, 1.3, 1.45, 1.58, 1.68, 1.725, 1.75, 1.775, 1.80, 1.82, 1.836, 1.848, 1.856, front]
    skin = grid('bonnet', us, vs, point, PAINT)
    add(fix_up(skin))
    # Slam panel that closes the nose behind the grille.
    nose = box('nose', (0, 0.475, 1.822), (1.20, 0.42, 0.05), PAINT, 0.01)
    for s in (1, -1):
        boolean(nose, cylinder('hole', (s * 0.452, 0.49, 1.82), (0, 0, 1), 0.136, 0.3, SATIN, 40, 0))
    add(nose)
    for s in (1, -1):
        for i in range(4):
            z = 1.02 - i * 0.045
            y = point(0.70 * s, z)[1]
            add(box('gill', (s * 0.455, y + 0.004, z), (0.15, 0.010, 0.024), SATIN, 0.004, 1, (14, 0, s * -3)))
        y = point(s, 1.52)[1]
        add(box('catch', (s * (half_width(1.52) + 0.008), y - 0.02, 1.52), (0.026, 0.085, 0.036), RUBBER, 0.009))
        add(box('catchfoot', (s * (half_width(1.52) + 0.02), 0.70, 1.52), (0.05, 0.02, 0.05), SATIN, 0.006))
        add(box('bonnethinge', (s * 0.50, 0.812, 0.64), (0.05, 0.016, 0.10), SATIN, 0.005))


def outward(obj):
    """Points the faces of an open block away from the wheel axis or the tyre centre."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    centre = sum((v.co for v in bm.verts), Vector()) / len(bm.verts)
    inside = Vector((centre.x * 0.55, centre.y * 0.86, centre.z * 0.86))
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - inside) < 0:
            f.normal_flip()
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def fix_up(obj):
    """Points an open upper surface skyward."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    if sum(f.normal.z * f.calc_area() for f in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def face():
    outline = round_poly([(-0.605, 0.27), (0.605, 0.27), (0.612, 0.56), (0.545, 0.70), (-0.545, 0.70), (-0.612, 0.56)], [0.07, 0.07, 0.10, 0.09, 0.09, 0.10], 6)
    plate = extrude('grille', outline, 'z', 1.815, 1.877, GRILLE)
    bevel(plate, 0.018, 3, 40)
    for i in range(6):
        x = (i - 2.5) * 0.098
        slot = [(x - 0.030, 0.335), (x + 0.030, 0.335), (x + 0.030, 0.635), (x - 0.030, 0.635)]
        boolean(plate, extrude('slot', round_poly(slot, 0.026), 'z', 1.70, 2.0, SATIN))
    for s in (1, -1):
        boolean(plate, cylinder('hole', (s * 0.452, 0.49, 1.855), (0, 0, 1), 0.132, 0.3, SATIN, 48, 0))
    add(bevel(plate, 0.006, 2, 40))
    add(box('core', (0, 0.48, 1.849), (0.66, 0.36, 0.006), SATIN, 0))
    for i in range(12):
        add(box('mesh', (0, 0.345 + i * 0.0255, 1.856), (0.62, 0.006, 0.010), STEEL, 0.002, 1))
    for s in (1, -1):
        c = (s * 0.452, 0.49)
        add(lathe('bucket', [(0, -0.05), (0.09, -0.045), (0.125, 0.0), (0.131, 0.05)], (*c, 1.815), (0, 0, 1), METAL, 40))
        add(lathe('bezel', [(0.112, 0.055), (0.118, 0.074), (0.134, 0.074), (0.140, 0.060), (0.138, 0.045), (0.115, 0.045)], (*c, 1.815), (0, 0, 1), SATIN, 48, True))
        add(lathe('halo', [(0.094, 0.046), (0.097, 0.054), (0.108, 0.054), (0.111, 0.046)], (*c, 1.815), (0, 0, 1), HEAD, 48, True))
        for dy in (0.036, -0.036):
            add(lathe('projector', [(0, 0.044), (0.018, 0.041), (0.030, 0.028), (0.034, 0.0)], (c[0], c[1] + dy, 1.815), (0, 0, 1), HEAD, 24))
            add(lathe('shroud', [(0.034, 0.0), (0.040, 0.032), (0.046, 0.030), (0.048, 0.0)], (c[0], c[1] + dy, 1.815), (0, 0, 1), SATIN, 24))
        add(box('divider', (c[0], c[1], 1.830), (0.17, 0.012, 0.03), SATIN, 0.003))
        add(lathe('lens', [(0, 0.082), (0.05, 0.079), (0.09, 0.070), (0.114, 0.058)], (*c, 1.815), (0, 0, 1), GLASS, 40))
    # Dark valance between grille and bumper.
    add(box('valance', (0, 0.225, 1.83), (1.16, 0.15, 0.07), UNDER, 0.01))


def front_bumper():
    plan = [(0.90, 1.825), (0.905, 1.94), (0.60, 2.115), (-0.60, 2.115), (-0.905, 1.94), (-0.90, 1.825)]
    b = extrude('bumper', plan, 'y', -0.035, 0.185, STEEL)
    bevel(b, 0.022, 3, 20)
    boolean(b, box('winchbay', (0, 0.082, 2.100), (0.50, 0.125, 0.22), UNDER, 0.015))
    angle = math.degrees(math.atan2(2.115 - 1.94, 0.905 - 0.60))
    for s in (1, -1):
        boolean(b, box('fogcut', (s * 0.7525, 0.078, 2.045), (0.235, 0.088, 0.09), UNDER, 0.012, 2, (0, s * angle, 0)))
    add(bevel(b, 0.006, 2, 40))
    for s in (1, -1):
        n = Vector((math.sin(math.radians(angle)) * s, 0, math.cos(math.radians(angle))))
        c = Vector((s * 0.7525, 0.078, 2.0275))
        for dy in (0.019, -0.019):
            p = c + n * -0.016
            add(box('fog', (p.x, p.y + dy, p.z), (0.20, 0.024, 0.02), AMBER, 0.006, 2, (0, s * angle, 0)))
        # Bow shackles.
        add(box('tab', (s * 0.405, 0.055, 2.125), (0.028, 0.10, 0.06), STEEL, 0.01))
        add(tube('shackle', [(s * 0.373, 0.05, 2.140), (s * 0.373, 0.01, 2.155), (s * 0.377, -0.045, 2.168), (s * 0.405, -0.062, 2.172),
                             (s * 0.433, -0.045, 2.168), (s * 0.437, 0.01, 2.155), (s * 0.437, 0.05, 2.140)], 0.0115, BRONZE, 10))
        add(cylinder('shacklepin', (s * 0.405, 0.05, 2.140), (1, 0, 0), 0.0125, 0.10, BRONZE, 12))
    # Winch: drum, rope, fairlead and hook.
    add(cylinder('drum', (0, 0.085, 2.040), (1, 0, 0), 0.040, 0.36, STEEL, 24))
    for i in range(15):
        add(lathe('rope', [(0.040, -0.0105), (0.050, 0), (0.040, 0.0105)], ((i - 7) * 0.021, 0.085, 2.040), (1, 0, 0), CANVAS, 12))
    fair = extrude('fairlead', round_poly([(-0.145, 0.035), (0.145, 0.035), (0.145, 0.13), (-0.145, 0.13)], 0.02), 'z', 2.110, 2.132, SATIN)
    boolean(fair, extrude('mouth', round_poly([(-0.09, 0.065), (0.09, 0.065), (0.09, 0.10), (-0.09, 0.10)], 0.017), 'z', 2.0, 2.2, SATIN))
    add(bevel(fair, 0.005, 2, 40))
    add(tube('hook', [(0.02, 0.082, 2.130), (0.02, 0.082, 2.170), (-0.03, 0.075, 2.195), (-0.085, 0.07, 2.170), (-0.07, 0.07, 2.145)], 0.012, HOOK, 10))
    # Hoop over the winch.
    add(tube('hoop', [(0.47, 0.17, 2.070), (0.42, 0.315, 2.095), (-0.42, 0.315, 2.095), (-0.47, 0.17, 2.070)], 0.021, STEEL, 14))
    # Skid plate.
    add(box('skid', (0, -0.115, 1.910), (0.86, 0.016, 0.44), METAL, 0.006, 2, (-27, 0, 0)))
    for x in (-0.28, -0.14, 0, 0.14, 0.28):
        add(box('skidrib', (x, -0.106, 1.910), (0.022, 0.012, 0.38), METAL, 0.004, 2, (-27, 0, 0)))


def prayer_flags():
    n = 9
    for i in range(n):
        t0, t1 = (i + 0.06) / n, (i + 0.94) / n

        def at(t):
            x = lerp(0.41, -0.41, t)
            return x, 0.318 - 0.052 * math.sin(math.pi * t) * 1.0, 2.119

        def point(u, v, t0=t0, t1=t1, i=i):
            x, y, z = at(lerp(t0, t1, u))
            drop = v * 0.088
            wave = 0.010 * math.sin(u * 5 + i * 1.7) * v
            return (x, y - drop, z + 0.006 + wave + 0.012 * v)
        cloth = grid('flag', [k / 5 for k in range(6)], [k / 4 for k in range(5)], point, FLAGS[i % 5])
        m = cloth.modifiers.new('thick', 'SOLIDIFY')
        m.thickness = 0.0022
        add(apply_modifiers(cloth))
    add(tube('cord', [(lerp(0.41, -0.41, k / 12), 0.318 - 0.052 * math.sin(math.pi * k / 12), 2.122) for k in range(13)], 0.003, CANVAS, 5, False, 1))


def rear():
    plan = [(0.90, -1.86), (0.90, -1.955), (0.78, -2.055), (-0.78, -2.055), (-0.90, -1.955), (-0.90, -1.86)]
    b = extrude('rearbumper', plan, 'y', -0.02, 0.165, STEEL)
    bevel(b, 0.02, 3, 20)
    for s in (1, -1):
        boolean(b, box('cut', (s * 0.62, 0.075, -2.060), (0.17, 0.075, 0.06), UNDER, 0.01))
    add(bevel(b, 0.005, 2, 40))
    for s in (1, -1):
        add(box('fog', (s * 0.62, 0.075, -2.038), (0.15, 0.055, 0.02), REVERSE, 0.008))
        add(tube('towring', [(s * 0.40, 0.06, -2.040), (s * 0.40, 0.045, -2.120), (s * 0.36, 0.045, -2.140), (s * 0.32, 0.045, -2.120), (s * 0.32, 0.06, -2.040)], 0.013, HOOK, 10))
        # Tail lamp: smoked housing, a square light guide and its insert.
        x = s * 0.682
        add(box('tail', (x, 0.545, -1.885), (0.125, 0.235, 0.045), SATIN, 0.018, 3))
        ring = extrude('guide', round_poly([(x - 0.047, 0.505), (x + 0.047, 0.505), (x + 0.047, 0.645), (x - 0.047, 0.645)], 0.018), 'z', -1.918, -1.890, STOP)
        boolean(ring, extrude('in', round_poly([(x - 0.030, 0.522), (x + 0.030, 0.522), (x + 0.030, 0.628), (x - 0.030, 0.628)], 0.012), 'z', -2.0, -1.8, STOP))
        add(ring)
        add(box('core', (x, 0.575, -1.912), (0.04, 0.085, 0.012), REVERSE, 0.006))
        add(box('indicator', (x, 0.462, -1.912), (0.094, 0.03, 0.014), AMBER, 0.006))
    add(box('highstop', (0, ROOF - 0.045, -1.825), (0.36, 0.022, 0.03), STOP, 0.006))
    # Spare-wheel carrier.
    add(cylinder('carrier', (0, 0.60, -1.94), (0, 0, 1), 0.095, 0.17, STEEL, 24))
    for y in (0.33, 0.70):
        add(box('gatehinge', (-0.62, y, -1.890), (0.10, 0.06, 0.035), PAINT, 0.01))
    add(box('gatehandle', (0.50, 0.60, -1.890), (0.12, 0.035, 0.03), SATIN, 0.01))
    # Exhaust.
    add(tube('exhaust', [(-0.42, -0.02, 0.4), (-0.42, -0.03, -1.0), (-0.55, 0.0, -1.55), (-0.58, -0.05, -2.07)], 0.028, METAL, 14))


def sides():
    for s in (1, -1):
        step_plate = extrude('step', round_poly([(s * 0.76, 0.60), (s * 0.905, 0.56), (s * 0.905, -0.62), (s * 0.76, -0.66)], 0.03), 'y', -0.045, -0.005, SATIN)
        add(bevel(step_plate, 0.012, 3, 40))
        for i in range(17):
            add(box('tread', (s * 0.845, -0.002, 0.47 - i * 0.062), (0.075, 0.008, 0.024), RUBBER, 0.003, 1))
        for z in (0.42, -0.03, -0.48):
            add(box('bracket', (s * 0.62, 0.01, z), (0.34, 0.035, 0.05), UNDER, 0.008, 2, (0, 0, s * -10)))
        # Mirror: folded arm, painted-metal housing, glass.
        add(tube('mirrorarm', [(s * 0.735, 0.80, 0.455), (s * 0.80, 0.825, 0.46), (s * 0.865, 0.85, 0.455)], 0.016, SATIN, 10))
        shape = round_poly([(s * 0.800, 0.795), (s * 0.965, 0.800), (s * 0.960, 1.015), (s * 0.812, 1.005)], 0.035)
        shell = extrude('mirror', shape, 'z', 0.42, 0.51, SATIN)
        add(bevel(shell, 0.024, 4, 40))
        add(box('mirrorcap', (s * 0.882, 0.905, 0.505), (0.12, 0.13, 0.018), GRILLE, 0.016, 3))
        add(box('mirrorglass', (s * 0.883, 0.905, 0.418), (0.125, 0.165, 0.006), METAL, 0.003))
    # Intake snorkel up the right-hand pillar.
    add(tube('snorkel', [(-0.735, 0.60, 0.74), (-0.79, 0.66, 0.70), (-0.775, 0.84, 0.575), (-0.715, 1.36, 0.292), (-0.715, 1.47, 0.262)], 0.030, TRIM, 14))
    add(box('snorkelhead', (-0.715, 1.525, 0.275), (0.085, 0.115, 0.12), TRIM, 0.022, 3))
    for i in range(4):
        add(box('snorkelslat', (-0.715, 1.49 + i * 0.022, 0.337), (0.066, 0.008, 0.012), SATIN, 0.002, 1))


def rack():
    y = ROOF + 0.125
    lo, hi = -1.77, 0.30
    for s in (1, -1):
        rail = extrude('rail', round_poly([(hi, y - 0.024), (hi + 0.03, y + 0.004), (hi, y + 0.026), (lo, y + 0.026), (lo, y - 0.024)], 0.008), 'x', s * 0.675 - 0.016, s * 0.675 + 0.016, SATIN)
        add(bevel(rail, 0.005, 2, 40))
        for z in (0.12, -0.55, -1.22, -1.68):
            add(box('foot', (s * 0.675, ROOF + 0.06, z), (0.03, 0.115, 0.075), SATIN, 0.008, 2, (0, 0, s * 8)))
    for i in range(11):
        add(box('slat', (0, y + 0.004, 0.27 - i * 0.202), (1.33, 0.018, 0.055), SATIN, 0.005))
    # Solar panel with cell grid.
    add(box('panelframe', (0.0, y + 0.036, -0.30), (1.02, 0.026, 0.92), METAL, 0.006))
    add(box('panel', (0.0, y + 0.0485, -0.30), (0.98, 0.004, 0.88), SOLAR, 0.001, 1))
    for i in range(1, 6):
        add(box('busx', (-0.49 + i * 0.98 / 6, y + 0.0512, -0.30), (0.004, 0.001, 0.87), LINE, 0))
    for i in range(1, 6):
        add(box('busz', (0, y + 0.0512, -0.74 + i * 0.88 / 6), (0.97, 0.001, 0.004), LINE, 0))
    # Recovery boards and a strapped canvas roll behind it.
    for k in range(2):
        board = extrude('board', round_poly([(-0.60, -0.90), (-0.27, -0.90), (-0.27, -1.62), (-0.60, -1.62)], 0.05), 'y', y + 0.018 + k * 0.034, y + 0.044 + k * 0.034, ORANGE)
        add(bevel(board, 0.007, 2, 40))
    for i in range(9):
        for x in (-0.53, -0.435, -0.34):
            add(box('stud', (x, y + 0.086, -0.97 - i * 0.073), (0.035, 0.020, 0.030), ORANGE, 0.006, 1))
    add(cylinder('roll', (0.23, y + 0.108, -1.25), (1, 0, 0), 0.090, 0.74, CANVAS, 28, 0.03))
    for x in (0.0, 0.46):
        add(lathe('strap', [(0.0905, -0.018), (0.0945, -0.016), (0.0945, 0.016), (0.0905, 0.018)], (x, y + 0.108, -1.25), (1, 0, 0), SATIN, 28))
        add(box('buckle', (x, y + 0.199, -1.25), (0.045, 0.014, 0.04), METAL, 0.004))
    # Curved light bar.
    def bar_z(x):
        return 0.385 - 0.05 * (x / 0.6) ** 2
    def section(_, t):
        x = lerp(0.60, -0.60, t)
        z = bar_z(x)
        return [(x, y - 0.052, z - 0.045), (x, y - 0.058, z), (x, y - 0.052, z + 0.022), (x, y + 0.008, z + 0.022), (x, y + 0.014, z), (x, y + 0.008, z - 0.045)]
    add(bevel(sweep('lightbar', 25, section, SATIN), 0.004, 2, 50))
    for i in range(24):
        x = lerp(0.55, -0.55, i / 23)
        add(box('led', (x, y - 0.022, bar_z(x) + 0.022), (0.036, 0.040, 0.008), HEAD, 0.004, 1, (0, math.degrees(math.atan(0.1 * x / 0.36)), 0)))
    for s in (1, -1):
        add(box('barmount', (s * 0.61, y - 0.022, 0.315), (0.022, 0.07, 0.09), SATIN, 0.006))


def interior():
    add(box('floor', (0, 0.27, -0.55), (1.30, 0.05, 2.0), CABIN, 0.01))
    dash = extrude('dash', round_poly([(0.56, 0.45), (0.34, 0.45), (0.27, 0.60), (0.27, 0.74), (0.36, 0.815), (0.56, 0.80)], 0.035), 'x', -0.655, 0.655, CABIN)
    add(bevel(dash, 0.01, 2, 40))
    # Right-hand drive.
    add(box('cluster', (-0.34, 0.80, 0.33), (0.30, 0.08, 0.10), SATIN, 0.025, 3))
    add(box('screen', (0.02, 0.775, 0.275), (0.24, 0.13, 0.016), SATIN, 0.008, 2, (-12, 0, 0)))
    for x in (-0.55, -0.12, 0.16, 0.55):
        add(cylinder('vent', (x, 0.70, 0.268), (0, 0, 1), 0.042, 0.02, GRILLE, 20))
    wheel_c, tilt = Vector((-0.34, 0.735, 0.13)), Vector((0, 0.42, -1)).normalized()
    u, w = frame_for(tilt)
    add(tube('steering', [tuple(wheel_c + (u * math.cos(a) + w * math.sin(a)) * 0.178) for a in [2 * math.pi * k / 24 for k in range(24)]], 0.0145, SATIN, 7, True, 0))
    add(cylinder('boss', tuple(wheel_c), tuple(tilt), 0.055, 0.05, SATIN, 20, 0.012))
    for a in (0.0, math.pi, math.pi * 1.5):
        d = Vector((math.cos(a), math.sin(a) * 0.92, math.sin(a) * 0.38))
        add(tube('spoke', [tuple(wheel_c), tuple(wheel_c + d.normalized() * 0.17)], 0.013, SATIN, 8))
    add(tube('column', [tuple(wheel_c), tuple(wheel_c - tilt * 0.22)], 0.028, CABIN, 10))
    for x in (-0.34, 0.34):
        add(box('cushion', (x, 0.43, -0.20), (0.48, 0.17, 0.50), SEAT, 0.05, 4, (-6, 0, 0)))
        add(box('back', (x, 0.79, -0.49), (0.47, 0.64, 0.15), SEAT, 0.055, 4, (-13, 0, 0)))
        for s in (1, -1):
            add(box('bolster', (x + s * 0.205, 0.77, -0.44), (0.075, 0.50, 0.13), SEAT, 0.03, 3, (-13, 0, 0)))
        add(box('headrest', (x, 1.17, -0.585), (0.25, 0.17, 0.10), SEAT, 0.035, 4, (-10, 0, 0)))
        for d in (0.055, -0.055):
            add(cylinder('post', (x + d, 1.09, -0.565), (0, 1, 0), 0.007, 0.10, METAL, 8))
        add(box('rearcushion', (x * 0.63, 0.44, -1.12), (0.41, 0.15, 0.42), SEAT, 0.045, 3))
        add(box('rearback', (x * 0.63, 0.75, -1.38), (0.41, 0.52, 0.13), SEAT, 0.045, 3, (-9, 0, 0)))
        add(box('rearrest', (x * 0.63, 1.06, -1.43), (0.22, 0.12, 0.08), SEAT, 0.03, 3))
    add(box('console', (0, 0.42, -0.10), (0.18, 0.22, 0.78), CABIN, 0.03, 3))
    for z, h in ((0.10, 0.17), (0.0, 0.12)):
        add(tube('lever', [(0.0, 0.50, z), (0.0, 0.50 + h, z - 0.03)], 0.009, METAL, 8))
        add(cylinder('knob', (0.0, 0.52 + h, z - 0.034), (0, 1, 0), 0.024, 0.045, SATIN, 14, 0.012))
    # Roll cage and mirror.
    for s in (1, -1):
        add(tube('cage', [(s * 0.625, 0.45, -0.66), (s * 0.625, 1.10, -0.66), (s * 0.585, 1.31, -0.66), (s * 0.56, 1.30, -1.60), (s * 0.62, 0.55, -1.66)], 0.022, SATIN, 10))
    add(tube('cagebar', [(0.60, 1.305, -0.66), (-0.60, 1.305, -0.66)], 0.022, SATIN, 10))
    add(box('rearview', (0, 1.245, 0.24), (0.21, 0.058, 0.03), SATIN, 0.012, 3))


def underbody():
    for s in (1, -1):
        add(box('rail', (s * 0.37, 0.05, 0.02), (0.075, 0.12, 3.62), UNDER, 0.01))
        for z in (AXLE, -AXLE):
            add(box('tower', (s * 0.50, 0.33, z), (0.13, 0.12, 0.17), UNDER, 0.02))
            inward = 0.62 if z > 0 else -0.62
            add(tube('arm', [(s * 0.40, 0.02, z - inward), (s * 0.55, -0.07, z)], 0.028, UNDER, 10))
    for z in (1.62, 0.55, -0.25, -1.0, -1.70):
        add(box('cross', (0, 0.05, z), (0.70, 0.09, 0.075), UNDER, 0.01))
    add(box('gearbox', (0, 0.06, 0.30), (0.30, 0.26, 0.80), STEEL, 0.05, 3))
    add(box('transfer', (-0.10, 0.03, -0.25), (0.34, 0.20, 0.26), STEEL, 0.04, 3))
    add(box('tank', (0.10, 0.10, -0.85), (0.52, 0.22, 0.55), UNDER, 0.04, 3))
    add(box('transferguard', (0, -0.085, -0.05), (0.62, 0.012, 0.80), METAL, 0.004))


# --- Moving parts ----------------------------------------------------------------------------
def wheel():
    w = 0.142
    side = [(0.222, -0.112), (0.236, -0.122), (0.262, -0.134), (0.300, -w), (0.340, -w - 0.001), (0.372, -w + 0.006), (0.392, -w + 0.022), (0.4005, -0.095), (0.4035, 0)]
    profile = side + [(r, -a) for r, a in reversed(side[:-1])]
    add(lathe('carcass', profile, (0, 0, 0), (1, 0, 0), TYRE, 54), 'wheel')
    for s in (1, -1):
        for r0, a in ((0.264, 0.1345), (0.318, 0.1428)):
            add(lathe('ring', [(r0 - 0.003, s * a), (r0, s * (a + 0.004)), (r0 + 0.003, s * a)], (0, 0, 0), (1, 0, 0), TYRE, 54), 'wheel')

    def at(x, r, angle):
        return (x, r * math.cos(angle), r * math.sin(angle))

    def block(points, angle):
        """Centre tread block: polygon in (across, around) metres."""
        n = len(points)
        cx, ca = (sum(p[k] for p in points) / n for k in (0, 1))
        verts = [at(x, 0.399, angle + a / R) for x, a in points]
        verts += [at(cx + (x - cx) * 0.85, 0.4205, angle + (ca + (a - ca) * 0.85) / R) for x, a in points]
        faces = [tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
        add(outward(mesh_object('lug', verts, faces, TYRE)), 'wheel')

    def shoulder(s, angle, wide):
        """Shoulder block that wraps from the tread onto the sidewall."""
        end = 0.346 if wide else 0.364
        top = [(0.074, 0.4190), (0.114, 0.4175), (0.140, 0.405), (0.1500, 0.382), (0.1490, end)]
        root = [(0.072, 0.398), (0.106, 0.394), (0.126, 0.383), (0.137, 0.362), (0.1395, end - 0.004)]
        half = 0.0215 if wide else 0.0185
        verts = []
        for rail, k in ((root, 1.0), (top, 0.84)):
            for d in (-1, 1):
                for i, (x, r) in enumerate(rail):
                    verts.append(at(s * x, r, angle + (d * half * k * (1 - 0.05 * i) - 0.004 * i) / R))
        faces = []
        for i in range(4):
            faces += [(10 + i, 11 + i, 16 + i, 15 + i), (i, i + 1, 11 + i, 10 + i), (5 + i, 6 + i, 16 + i, 15 + i)]
        faces += [(0, 10, 15, 5), (4, 14, 19, 9)]
        add(outward(mesh_object('shoulder', verts, faces, TYRE)), 'wheel')

    pitches = 27
    half = math.pi / pitches
    for i in range(pitches):
        for s in (1, -1):
            a = 2 * half * i + (0 if s > 0 else half)
            block([(s * 0.006, -0.012), (s * 0.052, -0.034), (s * 0.066, -0.004), (s * 0.060, 0.024), (s * 0.014, 0.036)], a)
            shoulder(s, a + half * 0.9, i % 2 == 0)

    # Barrel, beadlock ring, bolts and split spokes. The outer face is +x.
    add(lathe('barrel', [(0.226, -0.125), (0.236, -0.118), (0.222, -0.105), (0.205, -0.08), (0.198, 0.02), (0.206, 0.085), (0.226, 0.108)], (0, 0, 0), (1, 0, 0), BRONZE, 48), 'wheel')
    add(lathe('beadlock', [(0.198, 0.092), (0.200, 0.122), (0.206, 0.131), (0.242, 0.131), (0.250, 0.122), (0.248, 0.104)], (0, 0, 0), (1, 0, 0), BRONZE, 54), 'wheel')
    for i in range(24):
        a = 2 * math.pi * i / 24
        add(lathe('bead', [(0, 0.006), (0.0055, 0.006), (0.007, 0.004), (0.007, 0)], (0.131, 0.226 * math.cos(a), 0.226 * math.sin(a)), (1, 0, 0), METAL, 6), 'wheel')
    for i in range(6):
        for d in (-0.155, 0.155):
            a = 2 * math.pi * i / 6 + d
            b = 2 * math.pi * i / 6 + d * 0.62
            ring = []
            for k in range(7):
                t = k / 6
                r = lerp(0.050, 0.207, t)
                th = lerp(b, a, t)
                x = 0.062 + 0.052 * t ** 1.8
                hw = lerp(0.021, 0.0135, t)
                tangent = (-math.sin(th), math.cos(th))
                centre = (r * math.cos(th), r * math.sin(th))
                section = []
                for u, dx in ((-1, -0.034), (-0.9, -0.004), (-0.55, 0.004), (0.55, 0.004), (0.9, -0.004), (1, -0.034)):
                    section.append((x + dx, centre[0] + tangent[0] * hw * u, centre[1] + tangent[1] * hw * u))
                ring.append(section)
            add(sweep('spoke', 7, lambda j, _, ring=ring: ring[j], BRONZE), 'wheel')
    add(lathe('hubface', [(0, 0.048), (0.030, 0.048), (0.066, 0.058), (0.078, 0.050), (0.082, 0.0)], (0, 0, 0), (1, 0, 0), BRONZE, 40), 'wheel')
    add(lathe('cap', [(0, 0.092), (0.018, 0.091), (0.028, 0.084), (0.031, 0.050)], (0, 0, 0), (1, 0, 0), SATIN, 28), 'wheel')
    for i in range(6):
        a = 2 * math.pi * (i + 0.5) / 6
        add(cylinder('nut', (0.062, 0.052 * math.cos(a), 0.052 * math.sin(a)), (1, 0, 0), 0.0085, 0.02, METAL, 6, 0.002), 'wheel')
    add(cylinder('valve', (0.118, 0.186, 0.02), (1, 0.4, 0), 0.0035, 0.03, SATIN, 8), 'wheel')


def running_gear():
    # Caliper and upright, which steer but do not spin. The outer face is +x.
    add(box('caliper', (-0.022, 0.05, -0.135), (0.075, 0.17, 0.062), HOOK, 0.016, 3, (-20, 0, 0)), 'hub')
    # The disc is round, so it can sit with the parts that do not spin.
    add(lathe('disc', [(0.05, 0.030), (0.078, 0.030), (0.082, 0.011), (0.158, 0.011), (0.158, -0.011), (0.08, -0.011)], (-0.022, 0, 0), (1, 0, 0), METAL, 40), 'hub')
    add(cylinder('upright', (-0.085, 0, 0), (1, 0, 0), 0.062, 0.10, UNDER, 20), 'hub')
    # Axle: tubes, offset differential and brackets. One unit is one half track.
    add(cylinder('tubeL', (0.38, 0, 0), (1, 0, 0), 0.040, 0.72, UNDER, 18), 'axle')
    add(cylinder('tubeR', (-0.38, 0, 0), (1, 0, 0), 0.040, 0.72, UNDER, 18), 'axle')
    add(lathe('diff', [(0, -0.12), (0.06, -0.115), (0.105, -0.07), (0.122, 0), (0.105, 0.07), (0.06, 0.115), (0, 0.12)], (0.12, 0, 0), (0, 0, 1), STEEL, 28), 'axle')
    for i in range(10):
        a = 2 * math.pi * i / 10
        add(cylinder('diffbolt', (0.12 + 0.098 * math.cos(a), 0.098 * math.sin(a), 0.078), (0, 0, 1), 0.008, 0.02, METAL, 6, 0.002), 'axle')
    # Coil and damper of unit height, stretched between axle and tower at runtime.
    turns, sides = 5, 10
    pts = [(0.056 * math.cos(2 * math.pi * k / sides), k / (sides * turns), 0.056 * math.sin(2 * math.pi * k / sides)) for k in range(sides * turns + 1)]
    add(tube('coil', pts, 0.0095, HOOK, 6, False, 0), 'spring')
    add(cylinder('damper', (0, 0.3, 0), (0, 1, 0), 0.026, 0.6, SATIN, 16), 'spring')
    add(cylinder('rod', (0, 0.75, 0), (0, 1, 0), 0.011, 0.5, METAL, 12), 'spring')


for build in (tub, fenders, bonnet, greenhouse, face, front_bumper, prayer_flags, rear, sides, rack, interior, underbody, wheel, running_gear):
    build()


# --- Bake and export -------------------------------------------------------------------------
KINDS = {'parts': 0.0, 'paint': 1.0, 'lights': 2.0, 'glass': 3.0}
# Parts too small or too hidden to matter beyond a few truck lengths.
FINE = ('bolt', 'tread', 'stud', 'rope', 'strap', 'buckle', 'louvre', 'gill', 'wiper', 'blade', 'pivot', 'pin', 'peak', 'stripe', 'bus', 'mesh', 'vent',
        'lever', 'knob', 'spoke', 'column', 'boss', 'steering', 'cluster', 'screen', 'console', 'post', 'cage', 'rearview', 'cord', 'hook', 'towring',
        'shackle', 'tab', 'skidrib', 'snorkelslat', 'fuel', 'handle', 'cup', 'catch', 'bonnethinge', 'divider', 'shroud', 'projector', 'bucket', 'bolster',
        'drip', 'rib', 'arm', 'diffbolt', 'bead', 'nut', 'valve', 'ring', 'core', 'lug', 'shoulder', 'cap', 'barmount', 'mirrorarm', 'drum', 'hinge')


def write_attributes(obj, shade=None):
    """Per vertex: linear colour, and (roughness, metalness or light circuit, kind)."""
    mesh = obj.data
    by_name = {f.material.name: f for f in F.values()}
    slot = [by_name[m.name] for m in mesh.materials]
    colour = mesh.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
    surface = mesh.attributes.new('_SURFACE', 'FLOAT_VECTOR', 'CORNER')
    fine = mesh.attributes.new('fine', 'INT', 'FACE')
    name = obj.name.split('.')[0]
    is_fine = int(name in FINE or name.startswith('bus'))
    for poly in mesh.polygons:
        f = slot[min(poly.material_index, len(slot) - 1)]
        fine.data[poly.index].value = is_fine
        for li in poly.loop_indices:
            k = shade[mesh.loops[li].vertex_index] if shade else 1.0
            colour.data[li].color = (f.colour[0] * k, f.colour[1] * k, f.colour[2] * k, 1)
            surface.data[li].vector = (f.roughness, f.metal, KINDS[f.kind])


def join(name, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = obj.data.name = name
    obj.data.materials.clear()
    obj.data.materials.append(bpy.data.materials.new(name))
    obj.data.polygons.foreach_set('material_index', [0] * len(obj.data.polygons))
    obj.data.validate()
    return obj


def duplicate(obj, name, matrix=None):
    copy = obj.copy()
    copy.data = obj.data.copy()
    copy.name = copy.data.name = name
    if matrix:
        copy.data.transform(matrix)
    bpy.context.scene.collection.objects.link(copy)
    return copy


def simplified(obj, ratio):
    """Low-detail copy for distant trucks and for casting shadows."""
    import bmesh
    low = duplicate(obj, obj.name + '_low')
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
    low.data.set_sharp_from_angle(angle=math.radians(40))
    return low


def bake_occlusion(obj, size=2048, samples=96):
    """Ray-traced ambient occlusion in the body's own texture layout."""
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0012, area_weight=0.0)
    bpy.ops.object.mode_set(mode='OBJECT')
    image = bpy.data.images.new('occlusion', size, size, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    material = obj.data.materials[0]
    material.use_nodes = True
    node = material.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = image
    material.node_tree.nodes.active = node
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        scene.cycles.device = 'GPU'
    except TypeError:
        scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.world = bpy.data.worlds.new('world')
    scene.world.light_settings.distance = 0.6
    bpy.ops.object.bake(type='AO', margin=6)
    image.filepath_raw = os.path.join(OUT, 'truck-ao.webp')
    image.file_format = 'WEBP'
    image.save(quality=86)
    material.node_tree.nodes.remove(node)


def main():
    from mathutils import Matrix
    os.makedirs(OUT, exist_ok=True)
    groups = {}
    for obj in kit.PARTS:
        smooth(obj)
        key = 'glass' if F[obj['finish']].kind == 'glass' else obj['group']
        groups.setdefault(key, []).append(obj)
    for key, objs in groups.items():
        shade = {} if key in ('body', 'glass') else kit.occlusion(objs, objs, 24, 0.12)
        for obj in objs:
            write_attributes(obj, shade.get(obj.name))
    done = {key: join(key, objs) for key, objs in groups.items()}
    # Only the body and its spare wheel shade each other. Road wheels move.
    spare = duplicate(done['wheel'], 'spare', Matrix.Translation(V(0, 0.60, -2.055)) @ Matrix.Rotation(math.radians(90), 4, 'Z'))
    for key, obj in done.items():
        obj.hide_render = key != 'body'
    if '--draft' in ARGS:
        bake_occlusion(done['body'], 1024, 12)
    else:
        bake_occlusion(done['body'])
    discard(spare)
    result = list(done.values()) + [simplified(done['body'], 0.45), simplified(done['wheel'], 0.42)]
    bpy.ops.object.select_all(action='DESELECT')
    for obj in result:
        obj.hide_render = False
        obj.select_set(True)
        obj.data.attributes.remove(obj.data.attributes['fine'])
        print(f'[truck] {obj.name}: {sum(len(p.vertices) - 2 for p in obj.data.polygons)} triangles')
    path = os.path.join(OUT, 'truck.glb')
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_normals=True, export_texcoords=True,
        export_materials='PLACEHOLDER', export_attributes=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False,
        export_animations=False, export_skins=False, export_morph=False, export_meshopt_compression_enable='--raw' not in ARGS,
    )
    for name in ('truck.glb', 'truck-ao.webp'):
        print(f'[truck] {name}: {os.path.getsize(os.path.join(OUT, name)) / 1e6:.2f} MB')


main()
