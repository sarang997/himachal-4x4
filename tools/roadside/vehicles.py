"""Builds the traffic of the mountain road and writes it as glTF.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/roadside/vehicles.py [-- name ...]

Original designs with invented names. No scanned, traced or third-party assets.
Sizes follow VEHICLES in packages/sim/src/traffic.ts, and wheels sit where WHEELS in apps/client/src/render/traffic.ts expects them."""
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
import shapes  # noqa: E402

ONLY = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []

PAINT = finish('paint', 0xFFFFFF, 0.32, 0.1, kind='paint')
WHITE = finish('white', 0xFFFFFF, 0.5)
CREAM = finish('cream', 0xEFE8D4, 0.42)
BLACK = finish('black', 0x17181A, 0.7)
RUBBER = finish('rubber', 0x121213, 0.85)
TYRE = finish('tyre', 0x1D1D1C, 0.92)
UNDER = finish('under', 0x101112, 0.95)
STEEL = finish('steel', 0x6D7074, 0.45, 0.7)
CHROME = finish('chrome', 0xC9CCCF, 0.18, 0.95)
RIM = finish('rim', 0xB9BCBE, 0.42, 0.6)
RUST = finish('rust', 0x5B3A28, 0.85, 0.2)
GLASS = finish('glass', 0x0B1013, 0.06, 0.0, kind='glass')
HEAD = finish('head', 0xFFF6E6, 0.12, 0.0, kind='lights')
STOP = finish('stop', 0xA01612, 0.25, 1.0, kind='lights')
AMBER = finish('amber', 0xE8871C, 0.25, 3.0, kind='lights')
WOOD = finish('wood', 0xE8D6BC, 0.85)
YELLOW = finish('yellow', 0xF2BC1B, 0.5)
RED = finish('red', 0xC2281B, 0.5)
BLUE = finish('blue', 0x1B4A9E, 0.5)
GREEN = finish('green', 0x1D6B41, 0.45)
ORANGE = finish('orange', 0xE0681C, 0.45)
TARP = finish('tarp', 0x6C7A54, 0.9)
TARP_BLUE = finish('tarpblue', 0x2A62A8, 0.75)
APPLE = finish('apple', 0xB01E1A, 0.35)
APPLE2 = finish('apple2', 0xC9502A, 0.35)
LEATHER = finish('leather', 0x2A1A12, 0.6)
DENIM = finish('denim', 0x27364D, 0.9)
JACKET = finish('jacket', 0x3A2F22, 0.7)
SKIN = finish('skin', 0x8A5A3C, 0.6)
SACK = finish('sack', 0xA98F62, 0.95)
CASE = finish('case', 0x7E2B2B, 0.6)
random.seed(4)


def lamp(centre, radius, facing, fin=HEAD, bezel=CHROME):
    d = 1 if facing == 'z' else -1
    x, y, z = centre
    part(cylinder('bezel', (x, y, z), (0, 0, 1), radius * 1.22, 0.05, bezel, 20, 0.012))
    part(ball('lens', (x, y, z + d * 0.02), (radius, radius, 0.035), fin, 16, 8))


def mirror(x, y, z, reach=0.16, tall=0.2, wide=0.14):
    s = 1 if x > 0 else -1
    part(tube('stalk', [(x - s * 0.02, y - tall * 0.3, z), (x + s * reach * 0.6, y - tall * 0.2, z + 0.03), (x + s * reach, y, z + 0.02)], 0.011, BLACK, 6), True)
    part(box('mirror', (x + s * reach, y, z), (wide, tall, 0.06), BLACK, 0.02))
    part(box('mirrorglass', (x + s * reach, y, z - 0.031), (wide - 0.03, tall - 0.03, 0.004), GLASS, 0), True)


def plate(i, y, z, facing, wide=0.44, x=0.0):
    part(board('plate', (x, y, z), wide, wide / 4, f'plate{i}', facing, WHITE, 0.012), True)


def seams(places, x_at, thick=0.006):
    """Dark door lines standing a hair off the side. `x_at(y, z)` gives the side."""
    for (y0, z0), (y1, z1) in places:
        for s in (1, -1):
            a, b = x_at(y0, z0) + 0.001, x_at(y1, z1) + 0.001
            part(tube('seam', [(s * a, y0, z0), (s * b, y1, z1)], thick, BLACK, 4, False, 0), True)


def surface_x(obj):
    """Finds the outside of a body at a height and place along it."""
    tree = kit.BVHTree.FromPolygons([v.co.copy() for v in obj.data.vertices], [tuple(p.vertices) for p in obj.data.polygons])

    def at(y, z):
        hit = tree.ray_cast(V(3, y, z), V(-1, 0, 0))
        return hit[0].x if hit[0] else 0.0
    return at


def handle(x, y, z):
    for s in (1, -1):
        part(box('handle', (s * (x + 0.012), y, z), (0.022, 0.022, 0.13), BLACK, 0.008), True)


# --- Hatchback ----------------------------------------------------------------------------------
def car():
    model('car')

    def paint(x, y, z, n):
        return BLACK if y < 0.27 else PAINT
    body = loft('body', [
        (-1.80, 0.62, 0.34, 0.80), (-1.76, 0.70, 0.27, 0.88), (-1.60, 0.765, 0.21, 0.93), (-1.1, 0.79, 0.18, 0.945), (-0.4, 0.795, 0.17, 0.93), (0.4, 0.795, 0.17, 0.91),
        (0.86, 0.79, 0.17, 0.895), (1.2, 0.775, 0.18, 0.85), (1.5, 0.745, 0.20, 0.775), (1.70, 0.68, 0.22, 0.66), (1.79, 0.58, 0.27, 0.52)], paint, 36, 0.09, 0.03, 0.012)
    arches(body, [(1.2, 0.29), (-1.2, 0.29)], 0.335, 0.795, UNDER)
    side = surface_x(body)
    part(body)

    def upper(x, y, z, n):
        if n[1] > 0.92 or y > 1.42:
            return PAINT
        if y < 0.955 or y > 1.385:
            return PAINT
        if abs(n[2]) > 0.45 and abs(x) < 0.60:
            return GLASS
        if abs(n[0]) > 0.5:
            t = (0.62 - z) / 1.75
            return PAINT if any(abs(t - p) < 0.035 for p in (0.42, 0.83)) else GLASS
        return PAINT
    top = cabin('cabin', [(0.86, 0.92, -1.66, 0.755, 0.12), (0.96, 0.80, -1.63, 0.735, 0.12), (1.38, 0.24, -1.44, 0.615, 0.13), (1.45, 0.08, -1.36, 0.585, 0.14)],
                [0.02, 0.39, 0.45, 0.80, 0.86], [0.03, 0.5, 0.97], upper, 0.045)
    part(sink(top, GLASS, RUBBER, 0.02, 0.012))
    # Face: a slim grille over a wide lower opening, with swept lamps.
    part(box('grille', (0, 0.60, 1.725), (0.72, 0.07, 0.08), BLACK, 0.02, rot=(-18, 0, 0)))
    part(box('mouth', (0, 0.36, 1.765), (0.86, 0.13, 0.07), BLACK, 0.03))
    for i in range(3):
        part(box('slat', (0, 0.325 + 0.035 * i, 1.795), (0.8, 0.009, 0.012), STEEL, 0.002), True)
    for s in (1, -1):
        part(ball('lamp', (s * 0.52, 0.645, 1.655), (0.175, 0.085, 0.12), HEAD, 18, 10, 24))
        part(ball('fog', (s * 0.50, 0.37, 1.745), (0.05, 0.05, 0.03), HEAD, 12, 8))
        part(ball('turn', (s * 0.685, 0.64, 1.56), (0.04, 0.05, 0.075), AMBER, 10, 8))
        part(box('taillamp', (s * 0.665, 0.80, -1.70), (0.10, 0.23, 0.13), STOP, 0.035))
        part(box('reverse', (s * 0.665, 0.655, -1.735), (0.09, 0.05, 0.06), AMBER, 0.015), True)
        mirror(s * 0.74, 0.99, 0.62, 0.1, 0.11, 0.17)
    part(box('badge', (0, 0.60, 1.768), (0.09, 0.05, 0.012), CHROME, 0.006), True)
    part(box('bumperstrip', (0, 0.44, -1.80), (1.1, 0.10, 0.05), BLACK, 0.02))
    plate(1, 0.465, 1.80, '+z')
    plate(1, 0.63, -1.806, '-z')
    part(box('dooredge', (0, 0.93, -1.735), (0.62, 0.012, 0.02), CHROME, 0.004), True)
    seams([((0.24, 0.66), (0.92, 0.72)), ((0.24, -0.28), (0.95, -0.24)), ((0.52, -0.95), (0.95, -1.06)), ((0.22, 0.6), (0.22, -0.6))], side)
    handle(side(0.8, 0.0), 0.80, -0.10)
    handle(side(0.8, -0.9), 0.80, -0.86)
    part(tube('aerial', [(0.2, 1.48, 0.02), (0.2, 1.80, -0.16)], 0.004, BLACK, 5, False, 0), True)
    for s in (1, -1):
        part(tube('wiper', [(s * 0.1 + 0.16, 0.965, 0.80), (s * 0.12 + 0.28, 1.12, 0.605)], 0.006, BLACK, 5, False, 0), True)
    part(tube('exhaust', [(-0.45, 0.22, -1.55), (-0.45, 0.22, -1.84)], 0.022, STEEL, 8, False, 0), True)
    part(box('floor', (0, 0.24, 0), (1.1, 0.14, 3.0), UNDER, 0.02))


# --- Hill taxi ----------------------------------------------------------------------------------
def jeep():
    model('jeep')

    def paint(x, y, z, n):
        return BLACK if y < 0.50 else (YELLOW if 0.74 < y < 0.86 and abs(n[0]) > 0.6 else PAINT)
    body = loft('body', [
        (-2.02, 0.80, 0.42, 1.06), (-1.96, 0.845, 0.38, 1.10), (-1.2, 0.865, 0.36, 1.11), (0.0, 0.865, 0.36, 1.10), (0.62, 0.86, 0.36, 1.10), (0.95, 0.83, 0.38, 1.09),
        (1.6, 0.80, 0.42, 1.05), (1.94, 0.77, 0.44, 1.00), (2.0, 0.73, 0.48, 0.95)], paint, 32, 0.05, 0.012, 0.0)
    arches(body, [(1.325, 0.37), (-1.325, 0.37)], 0.43, 0.865, UNDER)
    side = surface_x(body)
    part(body)

    def upper(x, y, z, n):
        if n[1] > 0.75 or y < 1.17 or y > 1.70:
            return PAINT
        if abs(n[2]) > 0.55:
            return GLASS if abs(x) < 0.70 else PAINT
        if abs(n[0]) > 0.5:
            t = (0.70 - z) / 2.55
            return PAINT if any(abs(t - p) < 0.03 for p in (0.33, 0.66)) else GLASS
        return PAINT
    top = cabin('cabin', [(1.08, 0.80, -1.95, 0.835, 0.07), (1.18, 0.755, -1.945, 0.825, 0.07), (1.69, 0.47, -1.90, 0.775, 0.08), (1.80, 0.38, -1.86, 0.745, 0.09)],
                [0.02, 0.30, 0.36, 0.63, 0.69, 0.98], [0.04, 0.5, 0.96], upper, 0.03)
    part(sink(top, GLASS, RUBBER, 0.024, 0.016))
    # Upright face with seven bars.
    part(box('panel', (0, 0.80, 2.005), (1.30, 0.34, 0.06), BLACK, 0.03))
    for i in range(7):
        part(box('bar', (-0.36 + 0.12 * i, 0.80, 2.04), (0.045, 0.27, 0.03), CHROME, 0.01), True)
    for s in (1, -1):
        lamp((s * 0.545, 0.815, 2.03), 0.105, 'z')
        part(box('turn', (s * 0.735, 0.80, 1.985), (0.06, 0.16, 0.07), AMBER, 0.015))
        part(box('tail', (s * 0.79, 0.93, -2.015), (0.11, 0.26, 0.05), STOP, 0.015))
        part(box('tailturn', (s * 0.79, 0.755, -2.015), (0.11, 0.07, 0.05), AMBER, 0.012))
        part(box('step', (s * 0.90, 0.37, -0.02), (0.18, 0.045, 1.55), BLACK, 0.015))
        mirror(s * 0.82, 1.22, 0.60, 0.15, 0.17, 0.15)
        for z in (1.325, -1.325):
            pts = [(s * 0.885, 0.37 + 0.47 * math.sin(a), z + 0.47 * math.cos(a)) for a in [math.radians(12 + 156 * k / 10) for k in range(11)]]
            part(tube('flare', pts, 0.035, BLACK, 6, False, 0))
    part(box('bumper', (0, 0.54, 2.09), (1.62, 0.16, 0.13), BLACK, 0.035))
    part(box('rearbumper', (0, 0.52, -2.09), (1.66, 0.14, 0.12), BLACK, 0.03))
    plate(0, 0.545, 2.162, '+z')
    plate(0, 0.70, -2.032, '-z', x=-0.52, wide=0.34)
    # Roof carrier under a tarpaulin, and the taxi board.
    for z in (0.15, -0.5, -1.15, -1.75):
        part(tube('rail', [(0.70, 1.80, z), (0.70, 1.90, z), (-0.70, 1.90, z), (-0.70, 1.80, z)], 0.012, BLACK, 6), True)
    part(tube('rim', [(0.72, 1.97, 0.22), (0.72, 1.97, -1.8), (-0.72, 1.97, -1.8), (-0.72, 1.97, 0.22)], 0.015, BLACK, 6, True))
    for x, z in [(0.72, 0.22), (0.72, -0.8), (0.72, -1.8), (-0.72, 0.22), (-0.72, -0.8), (-0.72, -1.8)]:
        part(tube('post', [(x, 1.88, z), (x, 1.97, z)], 0.011, BLACK, 5, False, 0), True)
    part(tiled(ball('load', (0.02, 1.96, -0.85), (0.60, 0.21, 0.80), TARP_BLUE, 16, 8), 'canvas', 0.9))
    for z in (-0.45, -0.95, -1.3):
        part(tube('cord', [(0.68, 1.95, z), (0.42, 2.12, z), (0, 2.18, z), (-0.42, 2.12, z), (-0.68, 1.95, z)], 0.008, SACK, 5), True)
    part(board('taxi', (0, 1.96, 0.32), 0.62, 0.155, 'taxi', '+z', WHITE, 0.05))
    # Spare on the back door.
    spare = wheel_shape('spare', 0.35, 0.21, True)
    for o in spare:
        o.data.transform(Matrix.Translation(V(0.08, 0.98, -2.10)) @ Matrix.Rotation(math.radians(-90), 4, 'Z'))
        part(o)
    seams([((0.54, 0.62), (1.10, 0.66)), ((0.54, -0.27), (1.12, -0.24)), ((0.80, -1.02), (1.12, -1.05)), ((0.52, 0.6), (0.52, -0.8))], side)
    handle(side(0.98, -0.1), 0.98, -0.12)
    handle(side(0.98, -0.95), 0.98, -0.93)
    part(tube('snorkel', [(-0.80, 0.95, 0.95), (-0.88, 1.04, 0.88), (-0.88, 1.12, 0.74), (-0.84, 1.74, 0.42), (-0.84, 1.80, 0.50)], 0.03, BLACK, 8), True)
    part(box('floor', (0, 0.42, 0), (1.2, 0.16, 3.7), UNDER, 0.02))


# --- Apple pickup -------------------------------------------------------------------------------
def pickup():
    model('pickup')

    def paint(x, y, z, n):
        return BLACK if y < 0.44 else PAINT
    body = loft('body', [
        (-0.30, 0.83, 0.38, 1.12), (0.3, 0.835, 0.38, 1.12), (0.95, 0.83, 0.38, 1.11), (1.30, 0.81, 0.40, 1.08), (1.9, 0.79, 0.42, 1.01), (2.2, 0.75, 0.44, 0.93), (2.29, 0.69, 0.48, 0.84)],
        paint, 26, 0.07, 0.025, 0.008)
    arches(body, [(1.475, 0.36)], 0.42, 0.835, UNDER)
    side = surface_x(body)
    part(body)

    def upper(x, y, z, n):
        if n[1] > 0.75 or y < 1.19 or y > 1.70:
            return PAINT
        if abs(n[2]) > 0.5:
            return GLASS if abs(x) < 0.66 else PAINT
        return GLASS if abs(n[0]) > 0.5 and -0.12 < z < 0.95 else PAINT
    top = cabin('cabin', [(1.08, 1.15, -0.27, 0.80, 0.08), (1.20, 1.06, -0.27, 0.785, 0.08), (1.69, 0.66, -0.24, 0.69, 0.09), (1.78, 0.54, -0.22, 0.655, 0.1)],
                [0.03, 0.30, 0.34, 0.86], [0.04, 0.5, 0.96], upper, 0.04)
    part(sink(top, GLASS, RUBBER, 0.022, 0.014))
    part(box('grille', (0, 0.73, 2.27), (0.86, 0.17, 0.07), BLACK, 0.03, rot=(-8, 0, 0)))
    for i in range(3):
        part(box('slat', (0, 0.675 + 0.055 * i, 2.305 - 0.008 * i), (0.82, 0.014, 0.02), CHROME, 0.004), True)
    for s in (1, -1):
        part(box('lamp', (s * 0.575, 0.75, 2.215), (0.27, 0.18, 0.20), HEAD, 0.04, 3, rot=(-8, s * 14, 0)))
        part(box('turn', (s * 0.735, 0.74, 2.13), (0.06, 0.13, 0.12), AMBER, 0.015))
        mirror(s * 0.78, 1.25, 0.88, 0.17, 0.19, 0.14)
        # Bed.
        part(box('bedside', (s * 0.835, 0.96, -1.36), (0.05, 0.42, 1.98), PAINT, 0.012))
        for k in range(5):
            part(box('rib', (s * 0.868, 0.94, -0.52 - 0.42 * k), (0.03, 0.36, 0.05), PAINT, 0.008), True)
        part(box('guard', (s * 0.76, 0.72, -1.475), (0.24, 0.04, 0.96), BLACK, 0.015))
        part(box('taillamp', (s * 0.76, 0.66, -2.35), (0.17, 0.10, 0.05), STOP, 0.012))
        part(box('tailturn', (s * 0.60, 0.66, -2.35), (0.10, 0.10, 0.05), AMBER, 0.012))
        part(box('mudflap', (s * 0.76, 0.40, -1.95), (0.26, 0.30, 0.012), RUBBER, 0), True)
    part(box('bedfloor', (0, 0.76, -1.36), (1.66, 0.06, 1.98), STEEL, 0.01))
    part(box('headboard', (0, 1.14, -0.36), (1.66, 0.78, 0.05), PAINT, 0.012))
    part(tube('rack', [(0.80, 1.14, -0.38), (0.80, 1.86, -0.38), (-0.80, 1.86, -0.38), (-0.80, 1.14, -0.38)], 0.022, STEEL, 8))
    tail = box('tailgate', (0, 0.96, -2.355), (1.62, 0.40, 0.04), PAINT, 0.01)
    part(tail)
    part(board('apples', (0, 0.98, -2.38), 1.36, 0.17, 'pickupTail', '-z', WHITE, 0.012))
    part(box('chassis', (0, 0.56, -1.2), (0.80, 0.16, 2.3), UNDER, 0.02))
    part(box('floor', (0, 0.44, 1.0), (1.1, 0.16, 2.4), UNDER, 0.02))
    part(box('bumper', (0, 0.50, 2.31), (1.56, 0.17, 0.12), BLACK, 0.035))
    part(box('rearbumper', (0, 0.52, -2.37), (1.40, 0.09, 0.07), STEEL, 0.015))
    plate(2, 0.50, 2.377, '+z')
    plate(2, 0.80, -2.385, '-z', wide=0.36)
    # Wooden crates of apples, stacked and roped.
    for i, z in enumerate((-0.72, -1.22, -1.72, -2.12)):
        for x in (-0.53, 0.0, 0.53):
            tall = 2 if i < 3 else 1
            for h in range(tall):
                y = 0.80 + 0.30 * h
                wide, deep = 0.50, 0.46 if i < 3 else 0.32
                for s in (1, -1):
                    for k in range(3):
                        part(box('slatx', (x, y + 0.045 + 0.09 * k, z + s * deep / 2), (wide, 0.075, 0.014), WOOD, 0), k == 1)
                        part(box('slatz', (x + s * wide / 2, y + 0.045 + 0.09 * k, z), (0.014, 0.075, deep), WOOD, 0), k == 1)
                part(box('fill', (x, y + 0.13, z), (wide - 0.03, 0.24, deep - 0.03), RUST, 0))
            for a in range(4):
                for b in range(4 if i < 3 else 3):
                    part(ball('fruit', (x - 0.17 + 0.113 * a + random.uniform(-0.012, 0.012), 0.80 + 0.30 * (tall - 1) + 0.27 + random.uniform(-0.01, 0.02), z - deep / 2 + 0.07 + 0.108 * b),
                              (0.054, 0.05, 0.054), APPLE if random.random() < 0.7 else APPLE2, 7, 5), (a + b) % 2 == 1)
    seams([((0.46, 1.02), (1.10, 0.98)), ((0.46, -0.05), (1.12, -0.05)), ((0.45, 1.0), (0.45, -0.03))], side)
    handle(side(0.95, 0.05), 0.95, 0.06)


# --- Hill bus -----------------------------------------------------------------------------------
def bus():
    model('bus')
    half, front, rear = 1.2, 4.72, -4.72

    def lower(x, y, z, n):
        if y < 0.46:
            return BLACK
        if y < 0.98:
            return PAINT
        if y < 1.05:
            return ORANGE
        return CREAM
    levels = [(0.40, front - 0.02, rear + 0.02, half - 0.03, 0.22), (0.46, front, rear, half, 0.24), (0.98, front + 0.02, rear, half, 0.26), (1.05, front + 0.02, rear, half, 0.26), (1.45, front + 0.01, rear, half, 0.27)]
    body = cabin('lower', levels, [k / 12 for k in range(1, 12)], [0.25, 0.5, 0.75], lower, 0.0, 2)
    arches(body, [(2.5, 0.48), (-2.5, 0.48)], 0.60, half, UNDER, 0.5)
    side = surface_x(body)
    part(body)
    pillars = [k / 9 for k in range(10)]
    cuts = sorted(set([round(min(0.999, max(0.001, p + d)), 4) for p in pillars for d in (-0.0075, 0.0075)]))

    def upper(x, y, z, n):
        if n[1] > 0.7 or y < 1.50 or y > 2.32:
            return CREAM
        t = (front - 0.27 - z) / (front - rear - 0.54)
        if abs(n[0]) > 0.8:
            return CREAM if any(abs(t - p) < 0.009 for p in pillars) else GLASS
        if n[2] > 0.5 and abs(x) < 0.98:
            return BLACK if abs(x) < 0.03 else GLASS
        if n[2] < -0.5 and abs(x) < 0.80:
            return GLASS
        return CREAM
    top = cabin('upper', [(1.44, front + 0.01, rear, half, 0.27), (1.52, front, rear, half, 0.27), (2.30, front - 0.17, rear + 0.05, half - 0.045, 0.27), (2.42, front - 0.19, rear + 0.07, half - 0.06, 0.28),
                          (2.62, front - 0.22, rear + 0.10, half - 0.10, 0.30), (2.74, front - 0.32, rear + 0.20, half - 0.24, 0.30)],
                cuts, [0.02, 0.485, 0.515, 0.98], upper, 0.05)
    part(sink(top, GLASS, RUBBER, 0.02, 0.025))
    # Bars across the open windows, as every hill bus has.
    for s in (1, -1):
        for y in (1.68, 1.84):
            part(tube('windowbar', [(s * (half - 0.012 - (y - 1.52) * 0.058), y, 4.1), (s * (half - 0.012 - (y - 1.52) * 0.058), y, -4.3)], 0.011, STEEL, 5, False, 0), True)
        part(picture(box('name', (s * (half + 0.004), 1.255, 0), (0.012, 0.36, 5.76), WHITE, 0), 'busSide', (2, s * 2.88, -s * 2.88), (1, 1.075, 1.435), lambda c, n, s=s: n[0] * s > 0.9))
        part(tube('guardrail', [(s * (half + 0.012), 0.72, 1.75), (s * (half + 0.012), 0.72, -1.75)], 0.022, STEEL, 6, False, 0))
        for z in (3.2, 0.9, -0.9, -3.3):
            part(box('side lamp', (s * (half + 0.008), 0.90, z), (0.02, 0.05, 0.10), AMBER, 0.006), True)
        mirror(s * 1.13, 1.98, 4.58, 0.26, 0.36, 0.2)
        lamp((s * 0.86, 0.80, front + 0.02), 0.115, 'z')
        lamp((s * 0.60, 0.80, front + 0.02), 0.09, 'z')
        part(box('turn', (s * 1.06, 0.80, front - 0.07), (0.08, 0.16, 0.14), AMBER, 0.02))
        part(box('tailstop', (s * 0.98, 0.94, rear - 0.01), (0.14, 0.14, 0.05), STOP, 0.02))
        part(box('tailturn', (s * 0.98, 0.77, rear - 0.01), (0.14, 0.11, 0.05), AMBER, 0.02))
        part(box('mudflap', (s * 0.95, 0.36, -3.12), (0.42, 0.42, 0.015), RUBBER, 0), True)
        for k in range(2):
            part(tube('wiper', [(s * 0.15 + k * 0.0 + (0.4 if s > 0 else -0.02), 1.50, front + 0.02), (s * 0.15 + (0.05 if s > 0 else -0.36), 1.98, front - 0.075)], 0.009, BLACK, 5, False, 0), True)
    part(box('grille', (0, 0.80, front + 0.025), (0.84, 0.34, 0.04), BLACK, 0.03))
    for k in range(5):
        part(box('slat', (0, 0.68 + 0.06 * k, front + 0.05), (0.8, 0.018, 0.016), CHROME, 0.004), True)
    part(box('bumper', (0, 0.50, front + 0.06), (2.34, 0.22, 0.13), CREAM, 0.05))
    part(box('bumperstripe', (0, 0.50, front + 0.13), (1.8, 0.06, 0.01), ORANGE, 0.002), True)
    part(box('rearbumper', (0, 0.50, rear - 0.05), (2.3, 0.20, 0.10), BLACK, 0.04))
    part(board('destination', (0, 2.50, front - 0.165), 1.30, 0.245, 'busFront', '+z', WHITE, 0.07, 0))
    part(board('notice', (0, 1.25, rear - 0.008), 1.75, 0.328, 'busRear', '-z', WHITE, 0.012))
    plate(0, 0.56, front + 0.135, '+z', 0.5)
    plate(0, 0.72, rear - 0.012, '-z', 0.5)
    # Marigold garland across the windscreen.
    for k in range(25):
        x = -0.96 + 0.08 * k
        part(ball('marigold', (x, 2.28 - 0.11 * (1 - (x / 0.96) ** 2), front - 0.115), (0.045, 0.045, 0.04), YELLOW if k % 2 else ORANGE, 6, 5), k % 2 == 1)
    # Roof rack, ladder and luggage.
    y = 2.80
    for s in (1, -1):
        for h in (0.10, 0.24):
            part(tube('rackrail', [(s * 0.86, y + h, 2.6), (s * 0.86, y + h, -4.2)], 0.014, STEEL, 6, False, 0), h < 0.2)
        for z in [2.6 - 0.85 * k for k in range(9)]:
            part(tube('rackpost', [(s * 0.86, y - 0.05, z), (s * 0.86, y + 0.24, z)], 0.012, STEEL, 5, False, 0), True)
        part(tube('ladder', [(s * 0.19 - 0.7, 0.62, rear - 0.07), (s * 0.19 - 0.7, 2.62, rear - 0.04), (s * 0.19 - 0.7, 2.92, rear + 0.30)], 0.016, STEEL, 6))
    for z in (2.6, -4.2):
        part(tube('rackend', [(0.86, y + 0.24, z), (-0.86, y + 0.24, z)], 0.014, STEEL, 6, False, 0))
    for k in range(7):
        part(tube('rung', [(-0.51, 0.80 + 0.27 * k, rear - 0.068), (-0.89, 0.80 + 0.27 * k, rear - 0.068)], 0.011, STEEL, 5, False, 0), True)
    part(box('trunk', (0.35, y + 0.20, 1.9), (0.8, 0.34, 0.5), CASE, 0.03, rot=(0, 12, 0)))
    part(box('trunk2', (-0.42, y + 0.17, 1.6), (0.55, 0.28, 0.75), STEEL, 0.03, rot=(0, -8, 0)))
    part(tiled(ball('bundle', (0.05, y + 0.16, 0.45), (0.74, 0.30, 0.80), TARP_BLUE, 16, 8), 'canvas', 0.9))
    part(ball('sack', (0.42, y + 0.18, -0.85), (0.34, 0.20, 0.48), SACK, 12, 8))
    part(ball('sack2', (-0.35, y + 0.18, -0.95), (0.36, 0.20, 0.50), SACK, 12, 8))
    part(box('case', (0.0, y + 0.16, -1.85), (0.75, 0.26, 0.5), GREEN, 0.03, rot=(0, 20, 0)))
    part(cylinder('roll', (0.1, y + 0.18, -2.6), (1, 0.1, 0), 0.17, 1.2, CASE, 14, 0.03))
    # Door on the left, folding in two.
    for z0, z1 in ((3.72, 3.72), (3.02, 3.02), (3.37, 3.37)):
        part(tube('doorline', [(side(0.6, z0) + 0.002, 0.50, z0), (side(1.3, z0) + 0.002, 1.44, z1)], 0.012, BLACK, 4, False, 0), True)
    part(box('step', (1.10, 0.36, 3.37), (0.28, 0.05, 0.7), STEEL, 0.01))
    part(box('floor', (0, 0.45, 0), (1.5, 0.2, 8.8), UNDER, 0.02))


# --- Painted lorry ------------------------------------------------------------------------------
def lorry():
    model('lorry')
    half = 1.12
    front, back_ = 3.72, 1.98

    def paint(x, y, z, n):
        if n[1] > 0.7 or y > 2.33:
            return PAINT
        if y < 0.62:
            return BLACK
        if y < 1.42 or y > 2.16:
            return PAINT
        if n[2] > 0.5:
            return BLACK if abs(x) < 0.025 else (GLASS if abs(x) < 0.94 else PAINT)
        if abs(n[0]) > 0.7:
            return GLASS if 2.45 < z < 3.40 else PAINT
        return PAINT
    cab = cabin('cab', [(0.52, front - 0.02, back_, half - 0.02, 0.10), (0.62, front, back_, half, 0.12), (1.40, front + 0.01, back_, half, 0.13), (1.46, front, back_, half, 0.13), (2.14, front - 0.09, back_, half - 0.04, 0.13),
                        (2.30, front - 0.12, back_ + 0.02, half - 0.06, 0.14), (2.36, front - 0.20, back_ + 0.08, half - 0.12, 0.15)],
                [0.10, 0.18, 0.70, 0.78], [0.03, 0.487, 0.513, 0.97], paint, 0.04)
    sink(cab, GLASS, RUBBER, 0.024, 0.02)
    arches(cab, [(2.1, 0.5)], 0.62, half, UNDER, 0.5)
    side = surface_x(cab)
    part(cab)
    # Painted nose, crown and side panels.
    part(board('nose', (0, 1.12, front + 0.012), 1.86, 0.52, 'lorryNose', '+z', WHITE, 0.02))
    crown = extrude('crown', round_poly([(-1.06, 2.30), (1.06, 2.30), (1.06, 2.62), (0.5, 2.84), (0, 2.92), (-0.5, 2.84), (-1.06, 2.62)], 0.06, 3), 'z', front - 0.22, front - 0.15, YELLOW)
    part(picture(crown, 'lorryCrown', (0, -1.06, 1.06), (1, 2.32, 2.86), lambda c, n: n[2] > 0.9))
    part(tube('crownedge', [(1.07, 2.62, front - 0.17), (0.5, 2.85, front - 0.17), (0, 2.93, front - 0.17), (-0.5, 2.85, front - 0.17), (-1.07, 2.62, front - 0.17)], 0.022, CHROME, 6))
    part(box('grille', (0, 0.985, front + 0.028), (0.62, 0.24, 0.03), BLACK, 0.012))
    for k in range(5):
        part(box('slat', (0, 0.90 + 0.043 * k, front + 0.048), (0.58, 0.016, 0.014), CHROME, 0.004), True)
    part(box('bumper', (0, 0.60, front + 0.09), (2.30, 0.24, 0.14), YELLOW, 0.03))
    for k in range(6):
        part(box('bumperband', (-0.95 + 0.38 * k, 0.60, front + 0.163), (0.16, 0.225, 0.006), BLACK, 0, rot=(0, 0, 28)), True)
    plate(2, 0.60, front + 0.172, '+z', 0.5)
    for s in (1, -1):
        lamp((s * 0.80, 0.80, front + 0.03), 0.105, 'z')
        part(box('turn', (s * 1.03, 0.82, front - 0.02), (0.08, 0.14, 0.10), AMBER, 0.02))
        mirror(s * 1.08, 1.92, front - 0.16, 0.26, 0.38, 0.2)
        part(tube('streamer', [(s * 1.32, 1.70, front - 0.16), (s * 1.34, 1.42, front - 0.18), (s * 1.31, 1.20, front - 0.24)], 0.022, BLACK, 6))
        part(ball('knot', (s * 1.32, 1.72, front - 0.16), (0.04, 0.04, 0.04), RED, 8, 6), True)
        part(tube('horn', [(s * 0.45, 2.46, front - 0.5), (s * 0.45, 2.46, front - 0.26)], 0.03, CHROME, 8, False, 0), True)
        part(cylinder('hornbell', (s * 0.45, 2.46, front - 0.10), (0, 0, 1), 0.065, 0.05, CHROME, 14, 0.01), True)
        part(tube('wiper', [(s * 0.2 + 0.24, 1.46, front + 0.02), (s * 0.2 - 0.16, 1.86, front - 0.03)], 0.009, BLACK, 5, False, 0), True)
        part(box('steps', (s * 1.0, 0.50, 2.86), (0.22, 0.04, 0.42), STEEL, 0.01))
        part(tube('grab', [(s * (half + 0.02), 1.50, 2.30), (s * (half + 0.05), 1.50, 2.30), (s * (half + 0.05), 1.02, 2.30), (s * (half + 0.02), 1.02, 2.30)], 0.012, CHROME, 6), True)
    handle(side(1.2, 2.55), 1.24, 2.55)
    seams([((0.66, 3.44), (1.42, 3.46)), ((0.95, 2.40), (1.42, 2.40))], side, 0.008)
    # Load body: planks and posts behind painted panels.
    z0, z1, w, y0, y1 = 1.84, -3.72, 1.19, 1.08, 2.16
    mid, deep = (z0 + z1) / 2, z0 - z1
    part(tiled(box('bed', (0, 1.02, mid), (2.36, 0.12, deep), WOOD, 0.01), 'timber', 1.5))
    for s in (1, -1):
        panel = box('sidepanel', (s * w, 1.50, mid), (0.05, 0.84, deep), WHITE, 0)
        part(tiled(panel, 'timber', 1.4, turn=True, where=lambda c, n, s=s: n[0] * s < 0.9))
        picture(panel, 'lorrySide', (2, mid + s * deep / 2, mid - s * deep / 2), (1, 1.08, 1.92), lambda c, n, s=s: n[0] * s > 0.9)
        for k in range(9):
            z = z0 - 0.04 - (deep - 0.08) * k / 8
            part(box('stake', (s * (w + 0.035), 1.58, z), (0.05, 1.18, 0.07), RED if k % 2 else YELLOW, 0.008))
        for y in (1.98, 2.13):
            part(box('toprail', (s * w, y, mid), (0.045, 0.09, deep), BLUE if y < 2 else GREEN, 0.008))
        for k in range(12):
            part(box('skirt', (s * 1.14, 0.88, z0 - 0.3 - k * 0.43), (0.02, 0.10, 0.10), RED if k % 2 else CHROME, 0, rot=(45, 0, 0)), True)
        part(box('toolbox', (s * 0.98, 0.70, 0.35), (0.34, 0.36, 0.8), BLUE if s > 0 else STEEL, 0.02))
        part(tube('underguard', [(s * 1.08, 0.62, 1.05), (s * 1.08, 0.62, -0.95)], 0.028, YELLOW, 6, False, 0))
        part(box('mudflap', (s * 0.92, 0.42, -2.86), (0.56, 0.52, 0.015), RUBBER, 0))
        part(box('tail', (s * 0.96, 0.88, -3.75), (0.22, 0.11, 0.05), STOP, 0.015))
        part(box('tailturn', (s * 0.76, 0.88, -3.75), (0.12, 0.11, 0.05), AMBER, 0.015))
        for k in range(3):
            part(ball('tassel', (s * (0.35 + 0.28 * k), 0.70 - 0.02 * k, -3.74), (0.035, 0.12, 0.035), BLACK, 6, 6), True)
    part(board('tailgate', (0, 1.53, -3.735), 2.30, 1.22, 'lorryTail', '-z', WHITE, 0.05))
    part(tiled(box('headboard', (0, 1.85, 1.86), (2.36, 1.60, 0.06), WOOD, 0.008), 'timber', 1.5))
    part(box('rearbeam', (0, 0.86, -3.72), (2.3, 0.14, 0.06), YELLOW, 0.012))
    plate(2, 0.72, -3.76, '-z', 0.5)
    # Load under a roped tarpaulin.
    rings = 15

    def cover(i, t):
        z = z0 - 0.02 - (deep - 0.04) * t
        lump = 0.05 * math.sin(i * 2.1) + 0.03 * math.sin(i * 4.7)
        end = 1 - 0.35 * (abs(2 * t - 1) ** 8)
        crest = (0.86 + lump) * end
        out = []
        for k in range(15):
            a = math.pi * k / 14
            x = 1.13 * math.cos(a)
            y = 2.12 + crest * (math.sin(a) ** 0.62) + 0.02 * math.sin(k * 3 + i * 1.7)
            out.append((x, y, z))
        return out
    part(tiled(sweep('tarpaulin', rings, cover, TARP), 'canvas', 1.1))
    for i in range(1, rings - 1, 2):
        z = z0 - 0.02 - (deep - 0.04) * i / (rings - 1)
        pts = [(1.23, 1.74, z)] + [(p[0] * 1.02, p[1] + 0.03, p[2]) for p in cover(i, i / (rings - 1))[1:-1:2]] + [(-1.23, 1.74, z)]
        part(tube('rope', pts, 0.012, SACK, 5, False, 3), True)
    part(box('chassis', (0, 0.76, 0), (0.90, 0.26, 7.1), UNDER, 0.02))
    part(cylinder('tank', (0.92, 0.70, 1.15), (0, 0, 1), 0.20, 0.7, STEEL, 16, 0.02))
    for x, z in ((0, -2.1),):
        part(cylinder('axle', (x, 0.5, z), (1, 0, 0), 0.08, 1.9, UNDER, 12, 0.01))
        part(ball('diff', (x, 0.5, z), (0.2, 0.2, 0.22), UNDER, 12, 8))
    part(cylinder('spare', (0, 0.50, -3.1), (0, 1, 0), 0.46, 0.24, TYRE, 20, 0.05))


# --- Motorcycle and rider -----------------------------------------------------------------------
def bike():
    model('bike')
    r = 0.315
    f, b = 0.69, -0.69
    part(ball('tank', (0, 0.86, 0.17), (0.145, 0.135, 0.30), PAINT, 18, 10, -8))
    part(box('tankband', (0, 0.965, 0.17), (0.05, 0.03, 0.42), CHROME, 0.01, rot=(-6, 0, 0)), True)
    for s in (1, -1):
        part(ball('kneepad', (s * 0.13, 0.85, 0.09), (0.022, 0.07, 0.11), RUBBER, 10, 6), True)
        part(tube('fork', [(s * 0.085, r, f), (s * 0.085, 0.66, f - 0.115), (s * 0.085, 1.0, f - 0.215)], 0.026, CHROME, 8, False, 0))
        part(tube('swingarm', [(s * 0.10, r, b), (s * 0.12, 0.40, -0.12)], 0.022, BLACK, 6, False, 0))
        part(tube('damper', [(s * 0.13, r + 0.03, b + 0.02), (s * 0.13, 0.74, b + 0.13)], 0.03, CHROME, 8, False, 0))
        part(tube('bar', [(0, 1.06, 0.44), (s * 0.13, 1.09, 0.45), (s * 0.30, 1.11, 0.36), (s * 0.38, 1.10, 0.27)], 0.013, CHROME, 6))
        part(tube('grip', [(s * 0.29, 1.11, 0.365), (s * 0.385, 1.10, 0.265)], 0.018, RUBBER, 6, False, 0))
        part(tube('mirrorstem', [(s * 0.24, 1.11, 0.40), (s * 0.29, 1.25, 0.40)], 0.006, BLACK, 5, False, 0), True)
        part(ball('mirror', (s * 0.31, 1.28, 0.40), (0.06, 0.04, 0.014), BLACK, 10, 6))
        part(box('sidepanel', (s * 0.115, 0.62, -0.20), (0.03, 0.17, 0.26), PAINT, 0.02))
        part(box('bag', (s * 0.235, 0.62, -0.52), (0.17, 0.30, 0.40), LEATHER, 0.05, 3))
        part(box('flap', (s * 0.325, 0.68, -0.52), (0.02, 0.18, 0.38), CASE, 0.01), True)
        part(ball('turnfront', (s * 0.17, 0.93, 0.56), (0.03, 0.03, 0.04), AMBER, 8, 6))
        part(ball('turnrear', (s * 0.16, 0.74, -0.89), (0.03, 0.03, 0.04), AMBER, 8, 6))
        part(tube('peg', [(s * 0.1, 0.35, 0.02), (s * 0.27, 0.35, 0.02)], 0.014, RUBBER, 6, False, 0), True)
    # Single cylinder with cooling fins.
    part(box('crankcase', (0, 0.41, 0.03), (0.22, 0.22, 0.40), STEEL, 0.06, 3))
    part(cylinder('cover', (0.125, 0.40, 0.05), (1, 0, 0), 0.105, 0.05, CHROME, 18, 0.015))
    part(cylinder('cover2', (-0.125, 0.40, 0.05), (1, 0, 0), 0.10, 0.05, CHROME, 18, 0.015))
    for k in range(7):
        part(box('fin', (0, 0.535 + 0.031 * k, 0.12 + 0.006 * k), (0.20 - 0.008 * (k > 4) * k, 0.013, 0.22), STEEL, 0.003), k % 2 == 1)
    part(box('barrel', (0, 0.62, 0.135), (0.14, 0.24, 0.15), BLACK, 0.02))
    part(tube('header', [(-0.05, 0.66, 0.24), (-0.08, 0.60, 0.36), (-0.13, 0.36, 0.33), (-0.15, 0.27, 0.12), (-0.17, 0.28, -0.25)], 0.021, CHROME, 8))
    part(limb('silencer', [(-0.18, 0.285, -0.25, 0.03), (-0.19, 0.30, -0.40, 0.047), (-0.20, 0.33, -0.86, 0.045), (-0.20, 0.335, -0.93, 0.032)], CHROME, 12))
    part(tube('frame', [(0, 1.0, 0.42), (0, 0.50, 0.32), (0, 0.29, 0.20), (0, 0.29, -0.14), (0, 0.72, -0.24)], 0.024, BLACK, 8))
    part(tube('spine', [(0, 0.97, 0.43), (0, 0.76, 0.05), (0, 0.74, -0.80)], 0.024, BLACK, 8))
    part(box('seat', (0, 0.80, -0.26), (0.25, 0.10, 0.42), LEATHER, 0.045, 3))
    part(box('pillion', (0, 0.84, -0.60), (0.23, 0.10, 0.32), LEATHER, 0.045, 3))
    part(ball('lamp', (0, 0.94, 0.57), (0.095, 0.095, 0.09), BLACK, 16, 10))
    part(ball('lens', (0, 0.94, 0.615), (0.082, 0.082, 0.05), HEAD, 16, 8))
    part(ball('tailstop', (0, 0.76, -0.92), (0.05, 0.045, 0.03), STOP, 12, 8))
    for z, spread, a0, a1 in ((f, 0.07, 20, 150), (b, 0.085, 5, 165)):
        pts = [math.radians(a0 + (a1 - a0) * k / 12) for k in range(13)]
        verts = [(x, r + (r + 0.045 - abs(x) * 0.35) * math.sin(a), z + (r + 0.045 - abs(x) * 0.35) * math.cos(a)) for a in pts for x in (-spread, -spread * 0.55, 0, spread * 0.55, spread)]
        faces = [(i * 5 + k, i * 5 + k + 1, i * 5 + k + 6, i * 5 + k + 5) for i in range(12) for k in range(4)]
        guard = mesh_object('mudguard', verts, faces, PAINT)
        m = guard.modifiers.new('thick', 'SOLIDIFY')
        m.thickness = 0.006
        part(apply_modifiers(guard))
    part(tiled(ball('roll', (0, 1.0, -0.72), (0.34, 0.11, 0.12), TARP, 14, 8), 'canvas', 0.5))
    plate(3, 0.62, -0.985, '-z', 0.2)
    # Rider.
    for s in (1, -1):
        part(limb('thigh', [(s * 0.09, 0.90, -0.24, 0.092), (s * 0.17, 0.90, -0.02, 0.082), (s * 0.20, 0.83, 0.15, 0.062)], DENIM, 10))
        part(limb('shin', [(s * 0.20, 0.83, 0.15, 0.062), (s * 0.20, 0.62, 0.07, 0.058), (s * 0.19, 0.43, -0.01, 0.042)], DENIM, 10))
        part(limb('boot', [(s * 0.19, 0.45, -0.02, 0.05), (s * 0.19, 0.375, 0.0, 0.048), (s * 0.19, 0.37, 0.14, 0.04)], LEATHER, 10))
        part(limb('arm', [(s * 0.20, 1.36, -0.13, 0.07), (s * 0.29, 1.21, 0.05, 0.055), (s * 0.31, 1.14, 0.22, 0.042)], JACKET, 10))
        part(ball('glove', (s * 0.33, 1.125, 0.30), (0.045, 0.045, 0.06), LEATHER, 10, 8))
    part(limb('torso', [(0, 0.93, -0.27, 0.15), (0, 1.12, -0.25, 0.155), (0, 1.30, -0.17, 0.175), (0, 1.38, -0.14, 0.12)], JACKET, 14))
    part(ball('shoulders', (0, 1.36, -0.14), (0.235, 0.085, 0.115), JACKET, 14, 8))
    part(limb('scarf', [(-0.03, 1.44, -0.13, 0.085), (0.03, 1.47, -0.12, 0.08)], RED, 10))
    part(ball('helmet', (0, 1.585, -0.10), (0.128, 0.14, 0.152), PAINT, 18, 12))
    part(ball('visor', (0, 1.58, -0.045), (0.112, 0.062, 0.112), GLASS, 16, 8))
    part(box('rucksack', (0, 1.24, -0.42), (0.30, 0.40, 0.17), TARP, 0.06, 3, rot=(14, 0, 0)))


# --- Wheels -------------------------------------------------------------------------------------
def wheel_shape(name, r, w, spokes):
    """Wheel with its face to the left."""
    h = w / 2
    rim = r * 0.62
    tyre = lathe(name + 'tyre', [(rim, -h * 0.86), (r * 0.80, -h), (r * 0.95, -h * 0.94), (r, -h * 0.66), (r, -h * 0.22), (r * 0.985, -h * 0.18), (r * 0.985, h * 0.18), (r, h * 0.22), (r, h * 0.66), (r * 0.95, h * 0.94), (r * 0.80, h), (rim, h * 0.86)],
                 (0, 0, 0), (1, 0, 0), TYRE, 32)
    lip = lathe(name + 'lip', [(rim * 0.99, h * 0.88), (rim * 1.02, h * 0.92), (rim * 0.95, h * 0.80), (rim * 0.86, h * 0.45), (rim * 0.5, h * 0.52), (rim * 0.36, h * 0.72), (rim * 0.30, h * 0.80), (0, h * 0.82)], (0, 0, 0), (1, 0, 0), RIM, 28)
    inner = lathe(name + 'inner', [(rim, -h * 0.86), (rim * 0.5, -h * 0.3), (0, -h * 0.3)], (0, 0, 0), (1, 0, 0), UNDER, 20)
    out = [tyre, lip, inner]
    if spokes:
        for k in range(8):
            a = 2 * math.pi * k / 8
            out.append(cylinder(name + 'hole', (h * 0.50, rim * 0.70 * math.cos(a), rim * 0.70 * math.sin(a)), (1, 0, 0), rim * 0.125, h * 0.06, UNDER, 10, 0))
        for k in range(5):
            a = 2 * math.pi * (k + 0.5) / 5
            out.append(cylinder(name + 'nut', (h * 0.76, rim * 0.28 * math.cos(a), rim * 0.28 * math.sin(a)), (1, 0, 0), rim * 0.05, h * 0.12, CHROME, 6, 0))
    return out


def wheels():
    model('wheel_heavy')
    for i, o in enumerate(wheel_shape('heavy', 0.5, 0.27, True)):
        part(o, i > 2)
    part(cylinder('hub', (0.13, 0, 0), (1, 0, 0), 0.085, 0.10, RED, 16, 0.015))
    model('wheel_light')
    for i, o in enumerate(wheel_shape('light', 0.35, 0.22, True)):
        part(o, i > 2)
    model('wheel_bike')
    r = 0.315
    part(lathe('biketyre', [(r * 0.84, -0.038), (r * 0.93, -0.046), (r * 0.985, -0.03), (r, 0), (r * 0.985, 0.03), (r * 0.93, 0.046), (r * 0.84, 0.038)], (0, 0, 0), (1, 0, 0), TYRE, 32, True))
    part(lathe('bikerim', [(r * 0.845, -0.03), (r * 0.80, -0.02), (r * 0.80, 0.02), (r * 0.845, 0.03)], (0, 0, 0), (1, 0, 0), CHROME, 28, True))
    part(cylinder('bikehub', (0, 0, 0), (1, 0, 0), 0.055, 0.15, STEEL, 16, 0.01))
    for k in range(18):
        a = 2 * math.pi * k / 18
        s = 1 if k % 2 else -1
        e = a + (0.35 if k % 4 < 2 else -0.35)
        part(tube('spoke', [(s * 0.055, 0.045 * math.cos(a), 0.045 * math.sin(a)), (s * 0.01, r * 0.81 * math.cos(e), r * 0.81 * math.sin(e))], 0.0035, CHROME, 4, False, 0), k % 2 == 1)


BUILDERS = {'bus': bus, 'lorry': lorry, 'jeep': jeep, 'car': car, 'pickup': pickup, 'bike': bike, 'wheels': wheels}
for name, build in BUILDERS.items():
    if not ONLY or name in ONLY:
        build()
name = 'traffic.glb' if not ONLY else 'traffic-draft.glb'
export(os.path.join(HERE, '../../apps/client/public/models', name),
       {'bus': 0.3, 'lorry': 0.3, 'jeep': 0.3, 'car': 0.32, 'pickup': 0.25, 'bike': 0.3, 'wheel_heavy': 0.35, 'wheel_light': 0.35, 'wheel_bike': 0.35})
