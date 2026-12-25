"""Builds the animals and people that move along the roads, and writes them as glTF.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/roadside/creatures.py [-- name ...]

Original designs, after the flocks, pack animals and people of Himachal. No third-party assets. Every model faces +Z and
stands on y = 0 with straight legs. Their steps are worked out by the graphics card from the joints written here."""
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
random.seed(4)
PI = math.pi

# Painted parts take the colour of the individual.
COAT = finish('coat', 0xFFFFFF, 0.92, 0.0, kind='paint')
CLOTHES = finish('clothes', 0xFFFFFF, 0.92, 0.0, kind='paint')
FACE = finish('face', 0x2C221D, 0.85)
DARK = finish('dark', 0x1D1613, 0.85)
HOOF = finish('hoof', 0x2A211C, 0.6)
HORN = finish('horn', 0x5C5044, 0.5)
PALE = finish('pale', 0xC9BCA2, 0.55)
PINK = finish('pink', 0xB98274, 0.7)
MUZZLE = finish('muzzle', 0x3A2C27, 0.6)
CREAM = finish('cream', 0xDCD2BD, 0.95)
BRASS = finish('brass', 0xC2963F, 0.3, 0.85)
RED = finish('red', 0xA8281C, 0.85)
SACK = finish('sack', 0xD9D2BE, 0.8)
SACKBLUE = finish('sackblue', 0x3D6C9A, 0.7)
ROPE = finish('rope', 0x8F7B55, 0.9)
RUG = finish('rug', 0x6E2C36, 0.95)
SKIN = finish('skin', 0x8A5A3C, 0.65)
HAIR = finish('hair', 0x17110E, 0.7)
WOOL = finish('wool', 0x7A6A55, 0.95)
SHIRT = finish('shirt', 0xD9D4C6, 0.9)
TROUSERS = finish('trousers', 0x3C3A3E, 0.9)
NAVY = finish('navy', 0x1E2C49, 0.9)
SKY = finish('sky', 0x9DB9D3, 0.9)
SHOE = finish('shoe', 0x2A1E18, 0.8)
STICK = finish('stick', 0x5D4029, 0.9)
GRASS = finish('grass', 0x56762B, 0.95)
CANE = finish('cane', 0xA07B45, 0.9)
FUR = finish('fur', 0xFFFFFF, 0.92, 0.0, kind='paint')

STILL = (0, 0, 0, 0)


def leg(side, z, hip, knee, x, thick, coat, swing=0.42, bend=0.7, phase=0.0, bow=0.0, hoof=HOOF, segments=8):
    """One straight leg: hip and knee heights, and (thigh, knee, shin, foot) radii."""
    joint, gait = (hip, z, knee, phase), (swing, bend, 0, 0)
    a, b, c, d = thick
    part(limb('leg', [(side * x, hip, z, a), (side * x, (hip + knee) / 2, z + bow * 0.6, (a + b) / 2), (side * x, knee, z + bow, b), (side * x, knee * 0.45, z, c), (side * x, d * 1.4, z, c)], coat, segments), False, joint, gait)
    if hoof:
        part(limb('hoof', [(side * x, d * 1.35, z, d), (side * x, d * 0.75, z + d * 0.35, d * 1.12)], hoof, segments), False, joint, gait)


def four(front, back, hip, knee, x, thick, coat, **kw):
    """Four legs that walk as animals do: hind left, fore left, hind right, fore right."""
    for side, z, phase, bow in ((1, back, 0.0, -0.03), (1, front, PI * 1.5, 0.01), (-1, back, PI, -0.03), (-1, front, PI * 0.5, 0.01)):
        leg(side, z, hip, knee, x, thick, coat, phase=phase, bow=bow, **kw)


def neck_of(y, z, long):
    """Numbers for parts that nod with the head. The bend is spread over the length of the neck."""
    return (y, z, long, 0), (0, 0, 1, 0)


def tail_of(y, z):
    return (y, z, 0, 0), (0, 0, 0, 1)


def ear(x, y, z, length, width, coat, tilt, moves, thick=0.02, droop=0.0):
    o = ball('ear', (0, 0, 0), (length, thick, width), coat, 8, 5)
    o.data.transform(Matrix.Translation(V(x, y, z)) @ Matrix.Rotation(math.radians(tilt), 4, 'Y') @ Matrix.Rotation(math.radians(droop), 4, 'X'))
    part(o, True, *moves)


def fleece(name, radii, y, n, lump, coat):
    """A woolly body: many soft lumps on a barrel."""
    part(ball('barrel', (0, y, 0), radii, coat, 14, 9))
    for _ in range(n):
        a, t = random.uniform(-0.75, PI + 0.75), random.uniform(-0.94, 0.94)
        r = math.sqrt(1 - t * t)
        k = random.uniform(0.8, 1.2) * lump
        part(ball('lump', (radii[0] * r * math.cos(a) * 0.86, y + radii[1] * r * math.sin(a) * 0.86, radii[2] * t * 0.9), (k, k * 0.92, k * 1.15), coat, 7, 5))


def sheep():
    model('sheep')
    fleece('sheep', (0.185, 0.19, 0.38), 0.5, 26, 0.1, COAT)
    neck = neck_of(0.58, 0.28, 0.2)
    part(limb('neck', [(0, 0.55, 0.26, 0.13), (0, 0.65, 0.38, 0.105), (0, 0.72, 0.45, 0.085)], COAT, 10), False, *neck)
    part(limb('head', [(0, 0.755, 0.46, 0.07), (0, 0.72, 0.55, 0.062), (0, 0.655, 0.64, 0.042)], FACE, 9), False, *neck)
    part(ball('crown', (0, 0.80, 0.44), (0.07, 0.05, 0.08), COAT, 8, 6), False, *neck)
    for s in (1, -1):
        ear(s * 0.105, 0.765, 0.45, 0.065, 0.028, FACE, s * 28, neck)
        part(ball('eye', (s * 0.055, 0.755, 0.52), (0.012, 0.014, 0.014), HORN, 6, 4), True, *neck)
    four(0.23, -0.24, 0.40, 0.21, 0.1, (0.05, 0.03, 0.022, 0.024), FACE, segments=7)
    part(limb('tail', [(0, 0.60, -0.37, 0.05), (0, 0.47, -0.42, 0.045), (0, 0.38, -0.41, 0.025)], COAT, 7), False, *tail_of(0.6, -0.36))


def goat():
    model('goat')
    part(ball('barrel', (0, 0.57, -0.02), (0.15, 0.185, 0.38), COAT, 14, 9))
    part(ball('chest', (0, 0.58, 0.24), (0.135, 0.18, 0.17), COAT, 11, 8))
    part(ball('rump', (0, 0.61, -0.29), (0.14, 0.16, 0.16), COAT, 11, 8))
    # Long hair hangs down both sides.
    for s in (1, -1):
        for k in range(7):
            z = -0.32 + k * 0.095
            part(limb('hair', [(s * 0.13, 0.56, z, 0.045), (s * 0.15, 0.44, z + 0.01, 0.034), (s * 0.145, 0.34 + 0.03 * (k % 2), z, 0.012)], COAT, 5))
    neck = neck_of(0.66, 0.27, 0.28)
    part(limb('neck', [(0, 0.62, 0.25, 0.115), (0, 0.76, 0.38, 0.082), (0, 0.87, 0.45, 0.062)], COAT, 10), False, *neck)
    part(limb('head', [(0, 0.905, 0.46, 0.064), (0, 0.865, 0.56, 0.054), (0, 0.80, 0.66, 0.036)], COAT, 9), False, *neck)
    part(limb('beard', [(0, 0.80, 0.60, 0.022), (0, 0.72, 0.62, 0.015), (0, 0.67, 0.61, 0.006)], COAT, 5), False, *neck)
    for s in (1, -1):
        part(limb('horn', [(s * 0.032, 0.95, 0.45, 0.021), (s * 0.05, 1.05, 0.40, 0.018), (s * 0.085, 1.11, 0.30, 0.012), (s * 0.12, 1.10, 0.20, 0.005)], HORN, 6), False, *neck)
        ear(s * 0.11, 0.905, 0.45, 0.075, 0.03, COAT, s * 12, neck)
        part(ball('eye', (s * 0.05, 0.90, 0.525), (0.012, 0.014, 0.014), PALE, 6, 4), True, *neck)
    four(0.24, -0.27, 0.48, 0.26, 0.095, (0.055, 0.031, 0.021, 0.023), COAT, segments=7)
    part(limb('tail', [(0, 0.70, -0.40, 0.024), (0, 0.78, -0.46, 0.024), (0, 0.80, -0.52, 0.01)], COAT, 6), False, *tail_of(0.7, -0.4))


def cow():
    model('cow_walk')
    part(ball('barrel', (0, 0.98, -0.02), (0.30, 0.335, 0.62), COAT, 16, 10, 3))
    part(ball('chest', (0, 0.96, 0.42), (0.25, 0.32, 0.30), COAT, 14, 9))
    part(ball('rump', (0, 1.03, -0.50), (0.275, 0.30, 0.30), COAT, 14, 9))
    part(ball('hump', (0, 1.27, 0.42), (0.13, 0.11, 0.24), COAT, 12, 8))
    neck = neck_of(1.1, 0.55, 0.5)
    part(limb('neck', [(0, 1.08, 0.56, 0.235), (0, 1.19, 0.79, 0.17), (0, 1.28, 0.95, 0.125)], COAT, 12), False, *neck)
    part(ball('dewlap', (0, 1.0, 0.68), (0.05, 0.17, 0.25), COAT, 10, 7, -34), False, *neck)
    part(limb('head', [(0, 1.33, 0.99, 0.125), (0, 1.24, 1.15, 0.10), (0, 1.13, 1.29, 0.075)], COAT, 12), False, *neck)
    part(ball('muzzle', (0, 1.10, 1.345), (0.078, 0.07, 0.075), MUZZLE, 12, 8), False, *neck)
    part(ball('udder', (0, 0.70, -0.36), (0.13, 0.10, 0.15), PINK, 10, 6))
    for s in (1, -1):
        part(ball('eye', (s * 0.098, 1.32, 1.10), (0.02, 0.024, 0.026), HAIR, 7, 5), True, *neck)
        part(limb('horn', [(s * 0.075, 1.43, 0.97, 0.024), (s * 0.13, 1.53, 0.96, 0.018), (s * 0.12, 1.64, 0.99, 0.008)], PALE, 7), False, *neck)
        ear(s * 0.21, 1.34, 0.95, 0.12, 0.055, COAT, s * 22, neck, 0.022)
    four(0.44, -0.50, 0.84, 0.46, 0.155, (0.13, 0.068, 0.046, 0.055), COAT, swing=0.36, segments=9)
    tail = tail_of(1.18, -0.76)
    part(limb('tail', [(0, 1.18, -0.78, 0.028), (0.02, 0.95, -0.86, 0.02), (0.03, 0.62, -0.86, 0.018)], COAT, 7), False, *tail)
    part(ball('tuft', (0.03, 0.52, -0.86), (0.035, 0.10, 0.035), HAIR, 7, 5), False, *tail)
    part(lathe('collar', [(0.165, -0.015), (0.18, 0), (0.165, 0.015)], (0, 1.17, 0.77), (0, 0.5, 0.86), RED, 14, True), True, *neck)
    part(ball('bell', (0, 0.98, 0.89), (0.04, 0.05, 0.04), BRASS, 8, 6), True, *neck)


def yak():
    model('yak')
    body = loft('body', [(-0.92, 0.18, 0.80, 1.12), (-0.78, 0.31, 0.60, 1.28), (-0.45, 0.39, 0.47, 1.34), (0, 0.42, 0.43, 1.33), (0.38, 0.42, 0.45, 1.50), (0.62, 0.36, 0.52, 1.52), (0.84, 0.26, 0.66, 1.34), (0.96, 0.15, 0.82, 1.18)],
                lambda x, y, z, n: COAT, 20, 0.16, 0.05, 0.03)
    # The hem of its coat hangs in ragged locks.
    for v in body.data.vertices:
        x, y, z = back(v.co)
        if y < 0.62:
            v.co.z += random.uniform(-0.055, 0.05)
    part(body)
    for s in (1, -1):
        # Broad locks that lie over each other, each of its own length.
        for k in range(17):
            z = -0.76 + k * 0.092 + random.uniform(-0.02, 0.02)
            part(limb('lock', [(s * 0.35, 0.78, z, 0.095), (s * 0.385, 0.58, z + 0.01, 0.085), (s * 0.375, 0.36 + random.uniform(-0.03, 0.09), z + random.uniform(-0.03, 0.03), 0.03)], COAT, 5))
    neck = neck_of(1.2, 0.72, 0.5)
    part(limb('neck', [(0, 1.18, 0.70, 0.30), (0, 1.12, 0.95, 0.225), (0, 1.08, 1.10, 0.165)], COAT, 12), False, *neck)
    part(limb('head', [(0, 1.12, 1.12, 0.165), (0, 1.0, 1.30, 0.135), (0, 0.87, 1.44, 0.10)], COAT, 12), False, *neck)
    part(ball('muzzle', (0, 0.84, 1.50), (0.10, 0.085, 0.085), PALE, 11, 7), False, *neck)
    part(ball('blaze', (0, 1.10, 1.235), (0.07, 0.11, 0.07), CREAM, 9, 7, 36), True, *neck)
    part(ball('fringe', (0, 1.23, 1.10), (0.13, 0.09, 0.12), COAT, 9, 7), False, *neck)
    for s in (1, -1):
        part(limb('horn', [(s * 0.10, 1.24, 1.10, 0.043), (s * 0.27, 1.27, 1.11, 0.036), (s * 0.39, 1.40, 1.15, 0.026), (s * 0.36, 1.60, 1.16, 0.010)], HORN, 8), False, *neck)
        ear(s * 0.21, 1.13, 1.08, 0.11, 0.05, COAT, s * 20, neck, 0.022)
        part(ball('eye', (s * 0.125, 1.08, 1.245), (0.02, 0.024, 0.026), HAIR, 7, 5), True, *neck)
    four(0.5, -0.56, 0.72, 0.40, 0.2, (0.14, 0.085, 0.062, 0.068), COAT, swing=0.36, segments=8)
    tail = tail_of(1.14, -0.9)
    part(limb('tail', [(0, 1.14, -0.90, 0.04), (0, 0.95, -1.02, 0.08), (0, 0.70, -1.02, 0.115), (0, 0.45, -0.98, 0.07), (0, 0.33, -0.97, 0.02)], COAT, 9), False, *tail)


def mule():
    model('mule')
    part(ball('barrel', (0, 0.98, -0.02), (0.255, 0.285, 0.56), COAT, 15, 10))
    part(ball('chest', (0, 0.98, 0.40), (0.215, 0.28, 0.26), COAT, 13, 9))
    part(ball('rump', (0, 1.03, -0.44), (0.24, 0.27, 0.28), COAT, 13, 9))
    neck = neck_of(1.12, 0.5, 0.55)
    part(limb('neck', [(0, 1.06, 0.48, 0.21), (0, 1.27, 0.68, 0.145), (0, 1.43, 0.82, 0.108)], COAT, 11), False, *neck)
    part(limb('head', [(0, 1.48, 0.84, 0.112), (0, 1.36, 0.99, 0.095), (0, 1.20, 1.14, 0.068)], COAT, 11), False, *neck)
    part(ball('muzzle', (0, 1.165, 1.175), (0.066, 0.068, 0.062), PALE, 10, 7), False, *neck)
    part(limb('mane', [(0, 1.24, 0.46, 0.035), (0, 1.43, 0.63, 0.035), (0, 1.57, 0.76, 0.028)], DARK, 6), False, *neck)
    for s in (1, -1):
        part(limb('ear', [(s * 0.055, 1.56, 0.82, 0.030), (s * 0.085, 1.68, 0.81, 0.034), (s * 0.10, 1.80, 0.83, 0.010)], COAT, 7), False, *neck)
        part(ball('eye', (s * 0.088, 1.44, 0.93), (0.016, 0.02, 0.022), HAIR, 7, 5), True, *neck)
    four(0.40, -0.44, 0.86, 0.47, 0.13, (0.115, 0.058, 0.04, 0.048), COAT, swing=0.38, segments=8)
    tail = tail_of(1.16, -0.68)
    part(limb('tail', [(0, 1.16, -0.69, 0.03), (0, 1.0, -0.78, 0.045), (0, 0.68, -0.78, 0.05), (0, 0.5, -0.77, 0.012)], DARK, 7), False, *tail)
    # Its load: a blanket, a wooden saddle, two sacks and a rope around it all.
    part(ball('blanket', (0, 1.05, -0.04), (0.285, 0.27, 0.40), RUG, 14, 9))
    for s, sack in ((1, SACK), (-1, SACKBLUE)):
        o = box('sack', (s * 0.40, 1.02, -0.04), (0.27, 0.42, 0.74), sack, 0.1, 3)
        part(o)
        for z in (-0.24, 0.16):
            part(tube('rope', [(0, 1.36, z), (s * 0.30, 1.27, z), (s * 0.55, 1.10, z), (s * 0.555, 0.88, z), (s * 0.33, 0.76, z)], 0.014, ROPE, 5, False, 1), True)
    part(box('top', (0, 1.36, -0.04), (0.40, 0.16, 0.58), SACK, 0.06, 2))


def dog():
    model('dog')
    part(limb('body', [(0, 0.455, 0.20, 0.118), (0, 0.45, 0.02, 0.105), (0, 0.475, -0.18, 0.083), (0, 0.475, -0.26, 0.086)], COAT, 11))
    neck = neck_of(0.53, 0.24, 0.18)
    part(limb('neck', [(0, 0.50, 0.23, 0.088), (0, 0.60, 0.33, 0.066)], COAT, 9), False, *neck)
    part(ball('skull', (0, 0.655, 0.375), (0.068, 0.062, 0.078), COAT, 10, 7), False, *neck)
    part(limb('snout', [(0, 0.638, 0.42, 0.045), (0, 0.622, 0.51, 0.028)], COAT, 8), False, *neck)
    part(ball('nose', (0, 0.632, 0.54), (0.016, 0.014, 0.012), HAIR, 6, 4), False, *neck)
    for s in (1, -1):
        part(limb('ear', [(s * 0.042, 0.695, 0.36, 0.026), (s * 0.056, 0.765, 0.355, 0.006)], COAT, 5), False, *neck)
        part(ball('eye', (s * 0.038, 0.672, 0.44), (0.009, 0.01, 0.01), HAIR, 6, 4), True, *neck)
    four(0.2, -0.24, 0.42, 0.22, 0.065, (0.05, 0.027, 0.018, 0.021), COAT, swing=0.5, hoof=COAT, segments=7)
    part(limb('tail', [(0, 0.53, -0.32, 0.022), (0, 0.64, -0.39, 0.024), (0, 0.72, -0.34, 0.021), (0, 0.71, -0.26, 0.01)], COAT, 7), False, *tail_of(0.52, -0.31))


def monkey():
    model('monkey')
    part(limb('body', [(0, 0.40, 0.17, 0.095), (0, 0.42, 0, 0.098), (0, 0.41, -0.18, 0.105)], FUR, 11))
    neck = neck_of(0.44, 0.2, 0.12)
    part(ball('head', (0, 0.505, 0.275), (0.072, 0.07, 0.078), FUR, 11, 8), False, *neck)
    part(ball('face', (0, 0.49, 0.325), (0.05, 0.052, 0.04), PINK, 9, 7), False, *neck)
    part(limb('nape', [(0, 0.43, 0.18, 0.078), (0, 0.49, 0.25, 0.06)], FUR, 8), False, *neck)
    for s in (1, -1):
        ear(s * 0.076, 0.51, 0.275, 0.018, 0.022, PINK, 0, neck, 0.024)
        part(ball('eye', (s * 0.02, 0.51, 0.357), (0.008, 0.009, 0.008), HAIR, 5, 4), True, *neck)
    four(0.16, -0.18, 0.38, 0.2, 0.075, (0.052, 0.034, 0.024, 0.026), FUR, swing=0.55, hoof=PINK, segments=7)
    part(limb('tail', [(0, 0.45, -0.27, 0.017), (0, 0.56, -0.36, 0.017), (0, 0.63, -0.44, 0.016), (0, 0.62, -0.50, 0.01)], FUR, 6), False, *tail_of(0.45, -0.27))
    model('monkey_sit')
    part(limb('body', [(0, 0.10, -0.04, 0.115), (0, 0.24, -0.02, 0.105), (0, 0.37, 0.02, 0.085)], FUR, 11))
    neck = neck_of(0.40, 0.02, 0.12)
    part(ball('head', (0, 0.475, 0.055), (0.072, 0.07, 0.078), FUR, 11, 8), False, *neck)
    part(ball('face', (0, 0.462, 0.107), (0.05, 0.052, 0.04), PINK, 9, 7), False, *neck)
    for s in (1, -1):
        ear(s * 0.076, 0.48, 0.055, 0.018, 0.022, PINK, 0, neck, 0.024)
        part(ball('eye', (s * 0.02, 0.482, 0.14), (0.008, 0.009, 0.008), HAIR, 5, 4), True, *neck)
        part(limb('thigh', [(s * 0.09, 0.09, 0.0, 0.055), (s * 0.13, 0.20, 0.12, 0.038), (s * 0.10, 0.04, 0.17, 0.024), (s * 0.10, 0.025, 0.24, 0.02)], FUR, 7))
        part(limb('arm', [(s * 0.085, 0.36, 0.03, 0.04), (s * 0.13, 0.24, 0.10, 0.028), (s * 0.12, 0.20, 0.18, 0.02)], FUR, 7))
    part(limb('tail', [(0, 0.05, -0.13, 0.017), (0.05, 0.02, -0.28, 0.016), (0.14, 0.02, -0.36, 0.01)], FUR, 6))


# --- People ---------------------------------------------------------------------------------------
def face(x, y, z, hood=None, cap=True, moustache=True):
    part(ball('head', (x, y, z), (0.082, 0.112, 0.096), SKIN, 13, 9))
    part(ball('nose', (x, y - 0.01, z + 0.093), (0.015, 0.023, 0.019), SKIN, 6, 5), True)
    part(limb('throat', [(x, y - 0.17, z - 0.02, 0.05), (x, y - 0.09, z - 0.01, 0.048)], SKIN, 8))
    if hood:
        part(ball('hood', (x, y + 0.03, z - 0.024), (0.098, 0.112, 0.104), hood, 13, 8))
        part(limb('drape', [(x, y - 0.03, z - 0.09, 0.085), (x, y - 0.22, z - 0.10, 0.13), (x, y - 0.42, z - 0.105, 0.10)], hood, 10))
        return
    part(ball('hair', (x, y + 0.02, z - 0.02), (0.088, 0.108, 0.097), HAIR, 11, 7))
    if moustache:
        part(ball('moustache', (x, y - 0.045, z + 0.087), (0.038, 0.012, 0.016), HAIR, 7, 4), True)
    if cap:
        part(lathe('cap', [(0.098, -0.03), (0.104, 0.0), (0.102, 0.072), (0.086, 0.088), (0, 0.092)], (x, y + 0.055, z - 0.02), (0, 1, 0), WOOL, 14))
        band = lathe('band', [(0.107, 0.0), (0.109, 0.01), (0.108, 0.06), (0.105, 0.068)], (x, y + 0.055, z - 0.02), (0, 1, 0), RED, 14)
        part(picture(band, 'rug', (0, x - 0.11, x + 0.11), (1, y + 0.055, y + 0.125)))


def walks(hip, knee, x, thick, cloth, shoe=SHOE, swing=0.46):
    for s in (1, -1):
        joint, gait = (hip, 0, knee, 0 if s == 1 else PI), (swing, 0.85, 0, 0)
        a, b, c = thick
        part(limb('leg', [(s * x, hip, 0, a), (s * x * 1.04, knee, 0.012, b), (s * x * 1.08, 0.12, 0, c)], cloth, 9), False, joint, gait)
        part(limb('shoe', [(s * x * 1.08, 0.05, -0.025, 0.043), (s * x * 1.12, 0.042, 0.115, 0.037)], shoe, 7), False, joint, gait)


def arms(shoulder, x, long, thick, cloth, swing=0.42, only=(1, -1)):
    for s in only:
        joint, gait = (shoulder, 0, shoulder - long * 0.52, PI if s == 1 else 0), (swing, -0.35, 0, 0)
        part(limb('arm', [(s * x, shoulder, 0, thick), (s * (x + 0.035), shoulder - long * 0.5, 0.0, thick * 0.82), (s * (x + 0.02), shoulder - long * 0.92, 0.03, thick * 0.62)], cloth, 8), False, joint, gait)
        part(ball('hand', (s * (x + 0.02), shoulder - long * 1.02, 0.04), (0.027, 0.045, 0.036), SKIN, 7, 5), False, joint, gait)


def man():
    model('man')
    walks(0.86, 0.47, 0.088, (0.082, 0.064, 0.05), TROUSERS)
    part(limb('torso', [(0, 0.90, 0, 0.142), (0, 1.10, 0, 0.14), (0, 1.29, 0, 0.155), (0, 1.36, 0, 0.11)], CLOTHES, 13))
    part(ball('shoulders', (0, 1.33, 0), (0.20, 0.075, 0.10), CLOTHES, 12, 7))
    # The shirt hangs over the trousers.
    part(lathe('hem', [(0, 0.775), (0.172, 0.77), (0.176, 0.80), (0.158, 0.95), (0.146, 1.10), (0.12, 1.12)], (0, 0, 0), (0, 1, 0), CLOTHES, 14))
    part(ball('collar', (0, 1.40, 0.0), (0.085, 0.045, 0.08), SHIRT, 10, 6), True)
    arms(1.32, 0.19, 0.50, 0.053, CLOTHES)
    face(0, 1.555, 0.015)


def woman(name, load):
    model(name)
    walks(0.80, 0.44, 0.085, (0.09, 0.075, 0.046), SHIRT)
    part(lathe('kameez', [(0, 0.52), (0.205, 0.50), (0.21, 0.54), (0.172, 0.80), (0.142, 1.02), (0.150, 1.18), (0.145, 1.30), (0.07, 1.38), (0, 1.385)], (0, 0, 0), (0, 1, 0), CLOTHES, 16))
    part(ball('shoulders', (0, 1.27, 0), (0.18, 0.07, 0.09), CLOTHES, 12, 7))
    arms(1.26, 0.172, 0.48, 0.046, CLOTHES)
    lean = 0.05 if load else 0
    face(0, 1.485, 0.015 + lean, RED)
    if load:
        # A cane basket on her back, heaped with cut grass.
        part(lathe('kilta', [(0, 0.80), (0.10, 0.80), (0.215, 1.36), (0.20, 1.36), (0.12, 0.95)], (0, 0, -0.27), (0, 1, 0), CANE, 14))
        part(ball('grass', (0, 1.40, -0.27), (0.27, 0.17, 0.25), GRASS, 12, 8))
        for k in range(26):
            a, t = random.uniform(0, 6.28), random.uniform(0.0, 0.9)
            x, z = 0.24 * math.cos(a), -0.27 + 0.22 * math.sin(a)
            part(tube('blade', [(x, 1.38 + t * 0.12, z), (x * 1.55, 1.42 - t * 0.10, -0.27 + (z + 0.27) * 1.55)], 0.009, GRASS, 3, False, 0), k % 2 == 0)


def shepherd():
    model('shepherd')
    walks(0.84, 0.46, 0.09, (0.085, 0.066, 0.052), WOOL)
    # The white woollen coat of the Gaddi, tied up with a long black rope.
    part(lathe('chola', [(0, 0.60), (0.225, 0.58), (0.23, 0.63), (0.185, 0.88), (0.158, 1.0), (0.170, 1.12), (0.168, 1.28), (0.08, 1.38), (0, 1.385)], (0, 0, 0), (0, 1, 0), CREAM, 16))
    for k in range(4):
        part(lathe('dora', [(0.163, -0.018), (0.180, 0), (0.163, 0.018)], (0, 0.965 + k * 0.032, 0), (0, 1, 0), DARK, 16, True), k % 2 == 1)
    part(ball('shoulders', (0, 1.32, 0), (0.205, 0.078, 0.105), CREAM, 12, 7))
    part(limb('blanket', [(-0.20, 1.40, 0.06, 0.05), (0.02, 1.26, 0.155, 0.065), (0.17, 1.02, 0.12, 0.05)], WOOL, 8))
    arms(1.31, 0.195, 0.50, 0.056, CREAM, 0.42, (1,))
    # The other hand holds his stick.
    part(limb('arm', [(-0.195, 1.31, 0, 0.056), (-0.255, 1.08, 0.05, 0.046), (-0.25, 1.05, 0.25, 0.036)], CREAM, 8))
    part(ball('hand', (-0.25, 1.05, 0.29), (0.03, 0.036, 0.036), SKIN, 7, 5))
    part(tube('stick', [(-0.25, 0.0, 0.33), (-0.25, 0.8, 0.30), (-0.25, 1.55, 0.27)], 0.014, STICK, 6, False, 1), False, (1.05, 0.29, 0, 0), (0.12, 0, 0, 0))
    face(0, 1.555, 0.015)


def child():
    model('child')
    walks(0.58, 0.31, 0.062, (0.055, 0.044, 0.034), NAVY, SHOE, 0.5)
    part(limb('torso', [(0, 0.60, 0, 0.098), (0, 0.76, 0, 0.098), (0, 0.90, 0, 0.105), (0, 0.95, 0, 0.075)], SKY, 11))
    part(lathe('hem', [(0, 0.53), (0.118, 0.525), (0.120, 0.55), (0.108, 0.66), (0.099, 0.76), (0.08, 0.78)], (0, 0, 0), (0, 1, 0), SKY, 12))
    part(ball('shoulders', (0, 0.93, 0), (0.135, 0.052, 0.07), SKY, 10, 6))
    arms(0.925, 0.13, 0.36, 0.036, SKY, 0.5)
    o = box('bag', (0, 0.79, -0.15), (0.22, 0.28, 0.13), CLOTHES, 0.04, 2)
    part(o)
    for s in (1, -1):
        part(tube('strap', [(s * 0.07, 0.93, -0.11), (s * 0.075, 0.97, 0.0), (s * 0.07, 0.85, 0.10), (s * 0.075, 0.70, 0.02)], 0.012, DARK, 5, False, 1), True)
    part(ball('head', (0, 1.115, 0.01), (0.078, 0.10, 0.09), SKIN, 12, 8))
    part(limb('throat', [(0, 0.96, -0.01, 0.036), (0, 1.03, 0, 0.034)], SKIN, 7))
    part(ball('hair', (0, 1.14, -0.012), (0.085, 0.095, 0.092), HAIR, 11, 7))


for build in (sheep, goat, cow, yak, mule, dog, monkey, man, lambda: woman('woman', False), lambda: woman('woman_load', True), shepherd, child):
    build()
for name in list(MODELS):
    if ONLY and name not in ONLY:
        for o in MODELS.pop(name):
            kit.discard(o)
LOW = {'sheep': 0.22, 'goat': 0.26, 'cow_walk': 0.28, 'yak': 0.26, 'mule': 0.26, 'dog': 0.32, 'monkey': 0.3, 'monkey_sit': 0.3, 'man': 0.28, 'woman': 0.28, 'woman_load': 0.26, 'shepherd': 0.28, 'child': 0.3}
export(os.path.join(HERE, '../../apps/client/public/models', 'creatures.glb' if not ONLY else 'creatures-draft.glb'), LOW, 0.7, None, True)
