"""Small modelling kit for the truck. Everything is written in truck coordinates:
x to the left, y up, z forward, in metres, with the origin at hub height between the axles."""
import math
import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

PARTS = []


def V(x, y, z):
    """Truck coordinates to Blender's Z-up space. The glTF exporter turns them back."""
    return Vector((x, -z, y))


def srgb(hex_value):
    def channel(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(channel((hex_value >> s) & 255) for s in (16, 8, 0))


class Finish:
    """Surface look, stored per vertex so that many parts can share one draw call."""
    def __init__(self, name, colour, roughness=0.6, metal=0.0, kind='parts'):
        self.name, self.colour, self.roughness, self.metal, self.kind = name, srgb(colour), roughness, metal, kind
        self.material = bpy.data.materials.new(name)


def mesh_object(name, verts, faces, finish):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([V(*v) for v in verts], [], faces)
    mesh.materials.append(finish.material)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj['finish'] = finish.name
    return obj


def fix_normals(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def apply_modifiers(obj):
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph))
    obj.modifiers.clear()
    old = obj.data
    obj.data = mesh
    bpy.data.meshes.remove(old)
    return obj


def bevel(obj, width, segments=2, angle=32):
    if width > 0:
        m = obj.modifiers.new('bevel', 'BEVEL')
        m.width, m.segments, m.limit_method, m.angle_limit = width, segments, 'ANGLE', math.radians(angle)
        m.use_clamp_overlap = True
        apply_modifiers(obj)
    return obj


def extent(obj):
    return [(min(v.co[k] for v in obj.data.vertices), max(v.co[k] for v in obj.data.vertices)) for k in range(3)]


def boolean(obj, cutter, operation='DIFFERENCE', keep=False):
    before = extent(obj)
    m = obj.modifiers.new('bool', 'BOOLEAN')
    m.object, m.operation, m.solver = cutter, operation, 'EXACT'
    m.material_mode = 'TRANSFER'
    apply_modifiers(obj)
    # The solver sometimes returns the cutter when the two never touch.
    if any(a[0] < b[0] - 1e-3 or a[1] > b[1] + 1e-3 for a, b in zip(extent(obj), before)):
        raise RuntimeError(f'Cutting {obj.name} with {cutter.name} made it larger')
    if not keep:
        discard(cutter)
    return obj


def discard(obj):
    mesh = obj.data
    bpy.data.objects.remove(obj)
    if mesh.users == 0:
        bpy.data.meshes.remove(mesh)


def add(obj, group='body'):
    """Registers a finished part."""
    obj['group'] = group
    PARTS.append(obj)
    return obj


def round_poly(points, radius, segments=5):
    """Rounds the corners of a closed 2D polygon."""
    out = []
    n = len(points)
    for i, p in enumerate(points):
        r = radius[i] if isinstance(radius, (list, tuple)) else radius
        a, b = Vector(points[i - 1]), Vector(points[(i + 1) % n])
        p = Vector(p)
        da, db = (a - p), (b - p)
        r = min(r, da.length * 0.49, db.length * 0.49)
        if r < 1e-4:
            out.append(tuple(p))
            continue
        s, e = p + da.normalized() * r, p + db.normalized() * r
        for k in range(segments + 1):
            t = k / segments
            out.append(tuple(s * (1 - t) ** 2 + p * 2 * t * (1 - t) + e * t * t))
    return out


def extrude(name, poly, axis, lo, hi, finish):
    """Extrudes a 2D polygon. The polygon is (z, y) for axis x, (x, y) for axis z and (x, z) for axis y."""
    place = {'x': lambda a, b, t: (t, b, a), 'z': lambda a, b, t: (a, b, t), 'y': lambda a, b, t: (a, t, b)}[axis]
    n = len(poly)
    verts = [place(a, b, lo) for a, b in poly] + [place(a, b, hi) for a, b in poly]
    faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
    faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return fix_normals(mesh_object(name, verts, faces, finish))


def box(name, centre, size, finish, bev=0.01, seg=2, rot=(0, 0, 0)):
    """Box with optional rotation in degrees about the truck's x, y and z axes."""
    hx, hy, hz = (s / 2 for s in size)
    m = Matrix.Rotation(math.radians(rot[1]), 3, 'Y') @ Matrix.Rotation(math.radians(rot[0]), 3, 'X') @ Matrix.Rotation(math.radians(rot[2]), 3, 'Z')
    corners = [Vector((x, y, z)) for x in (-hx, hx) for y in (-hy, hy) for z in (-hz, hz)]
    verts = [tuple(m @ c + Vector(centre)) for c in corners]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return bevel(fix_normals(mesh_object(name, verts, faces, finish)), min(bev, min(size) * 0.45), seg)


def mirrored(make):
    """Calls make(side) for the left (+1) and right (-1) of the truck."""
    return [make(1), make(-1)]


def frame_for(direction):
    d = Vector(direction).normalized()
    a = Vector((0, 1, 0)) if abs(d.y) < 0.9 else Vector((1, 0, 0))
    u = d.cross(a).normalized()
    return u, d.cross(u).normalized()


def lathe(name, profile, centre, axis, finish, segments=32, closed=False):
    """Revolves (radius, along) points around an axis through `centre`."""
    d = Vector(axis).normalized()
    u, w = frame_for(d)
    verts, faces = [], []
    n = len(profile)
    for i in range(segments):
        a = 2 * math.pi * i / segments
        r = u * math.cos(a) + w * math.sin(a)
        verts += [tuple(Vector(centre) + r * p[0] + d * p[1]) for p in profile]
    for i in range(segments):
        j = (i + 1) % segments
        for k in range(n if closed else n - 1):
            m = (k + 1) % n
            faces.append((i * n + k, i * n + m, j * n + m, j * n + k))
    obj = mesh_object(name, verts, faces, finish)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def cylinder(name, centre, axis, radius, length, finish, segments=24, bev=0.004):
    b = min(bev, radius * 0.4, length * 0.4)
    h = length / 2
    return lathe(name, [(0, -h), (radius - b, -h), (radius, -h + b), (radius, h - b), (radius - b, h), (0, h)], centre, axis, finish, segments)


def tube(name, points, radius, finish, segments=10, closed=False, smooth=6):
    """Round bar through 3D points, with softened corners."""
    pts = [Vector(p) for p in points]
    path = []
    n = len(pts)
    for i, p in enumerate(pts):
        if smooth == 0 or (not closed and i in (0, n - 1)):
            path.append(p)
            continue
        a, b = pts[i - 1], pts[(i + 1) % n]
        r = min(radius * 3.2, (a - p).length * 0.45, (b - p).length * 0.45)
        s, e = p + (a - p).normalized() * r, p + (b - p).normalized() * r
        for k in range(smooth + 1):
            t = k / smooth
            path.append(s * (1 - t) ** 2 + p * 2 * t * (1 - t) + e * t * t)
    verts, faces = [], []
    m = len(path)
    ref = None
    for i, p in enumerate(path):
        before = path[i - 1] if (closed or i > 0) else p
        after = path[(i + 1) % m] if (closed or i < m - 1) else p
        d = (after - before).normalized()
        if ref is None:
            ref = frame_for(d)[0]
        ref = (ref - d * ref.dot(d)).normalized()
        w = d.cross(ref)
        verts += [tuple(p + (ref * math.cos(2 * math.pi * k / segments) + w * math.sin(2 * math.pi * k / segments)) * radius) for k in range(segments)]
    for i in range(m if closed else m - 1):
        j = (i + 1) % m
        faces += [(i * segments + k, i * segments + (k + 1) % segments, j * segments + (k + 1) % segments, j * segments + k) for k in range(segments)]
    if not closed:
        faces += [tuple(range(segments)), tuple(range((m - 1) * segments, m * segments))]
    return fix_normals(mesh_object(name, verts, faces, finish))


def sweep(name, path, section, finish, caps=True):
    """Lofts a cross-section function section(i, t) -> list of 3D points along `path` steps."""
    rings = [section(i, i / (path - 1)) for i in range(path)]
    n = len(rings[0])
    verts = [p for ring in rings for p in ring]
    faces = [(i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k) for i in range(path - 1) for k in range(n)]
    if caps:
        faces += [tuple(range(n)), tuple(range((path - 1) * n, path * n))]
    return fix_normals(mesh_object(name, verts, faces, finish))


def grid(name, us, vs, point, finish):
    """Open surface from point(u, v)."""
    verts = [point(u, v) for v in vs for u in us]
    n = len(us)
    faces = [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(len(vs) - 1) for i in range(n - 1)]
    return mesh_object(name, verts, faces, finish)


def smooth(obj, angle=35):
    mesh = obj.data
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.set_sharp_from_angle(angle=math.radians(angle))
    m = obj.modifiers.new('normals', 'WEIGHTED_NORMAL')
    m.keep_sharp, m.weight, m.mode = True, 60, 'FACE_AREA'
    apply_modifiers(obj)


def occlusion(objects, blockers, rays=40, reach=0.55):
    """Per-vertex ambient occlusion, traced against `blockers`."""
    verts, polys = [], []
    for obj in blockers:
        base = len(verts)
        verts += [v.co.copy() for v in obj.data.vertices]
        polys += [tuple(base + i for i in p.vertices) for p in obj.data.polygons]
    tree = BVHTree.FromPolygons(verts, polys)
    golden = math.pi * (3 - math.sqrt(5))
    dirs = []
    for i in range(rays):
        z = math.sqrt(1 - (i + 0.5) / rays)
        r = math.sqrt(1 - z * z)
        dirs.append((r * math.cos(i * golden), r * math.sin(i * golden), z))
    result = {}
    for obj in objects:
        values = []
        for v in obj.data.vertices:
            n = v.normal
            u = n.orthogonal().normalized()
            w = n.cross(u)
            origin = v.co + n * 0.004
            shade = 0.0
            for x, y, z in dirs:
                hit = tree.ray_cast(origin, u * x + w * y + n * z, reach)
                if hit[0] is not None:
                    shade += (1 - hit[3] / reach) ** 0.6
            values.append(1 - shade / rays)
        result[obj.name] = values
    return result
