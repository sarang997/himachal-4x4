"""Renders the exported truck for a visual check.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/truck/preview.py -- OUT_DIR [view ...]"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[sys.argv.index('--') + 1:]
out, wanted = args[0], args[1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '../../apps/client/public/models/truck.glb'))
occlusion = bpy.data.images.load(os.path.join(HERE, '../../apps/client/public/models/truck-ao.webp'))
occlusion.colorspace_settings.name = 'Non-Color'
scene = bpy.context.scene


def V(x, y, z):
    return Vector((x, -z, y))


def material(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b = n['Principled BSDF']
    c = n.new('ShaderNodeVertexColor')
    s = n.new('ShaderNodeAttribute')
    s.attribute_name = '_SURFACE'
    split = n.new('ShaderNodeSeparateXYZ')
    l.new(s.outputs['Vector'], split.inputs[0])
    if name.startswith('body'):
        image = n.new('ShaderNodeTexImage')
        image.image = occlusion
        mix = n.new('ShaderNodeVectorMath')
        mix.operation = 'MULTIPLY'
        l.new(c.outputs['Color'], mix.inputs[0])
        l.new(image.outputs['Color'], mix.inputs[1])
        l.new(mix.outputs[0], b.inputs['Base Color'])
    else:
        l.new(c.outputs['Color'], b.inputs['Base Color'])
    l.new(split.outputs['X'], b.inputs['Roughness'])
    if name == 'glass':
        b.inputs['Alpha'].default_value = 0.35
    return m


meshes = {o.name: o for o in scene.objects if o.type == 'MESH'}
for name, o in meshes.items():
    o.data.materials.clear()
    o.data.materials.append(material(name))


def copy(name, matrix):
    o = meshes[name].copy()
    scene.collection.objects.link(o)
    o.matrix_world = matrix @ meshes[name].matrix_world


for z in (1.3, -1.3):
    for s in (1, -1):
        m = Matrix.Translation(V(s * 0.81, 0, z)) @ (Matrix.Identity(4) if s > 0 else Matrix.Rotation(math.pi, 4, 'Z'))
        copy('wheel', m)
        copy('hub', m)
        copy('spring', Matrix.Translation(V(s * 0.5, 0.03, z)) @ Matrix.Diagonal((1, 1, 0.3, 1)))
    copy('axle', Matrix.Translation(V(0, 0, z)))
copy('wheel', Matrix.Translation(V(0, 0.60, -2.055)) @ Matrix.Rotation(math.radians(90), 4, 'Z'))
for name in ('wheel', 'hub', 'spring', 'axle', 'body_low', 'wheel_low'):
    meshes[name].hide_render = True

bpy.ops.mesh.primitive_plane_add(size=60, location=V(0, -0.42, 0))
ground = bpy.data.materials.new('ground')
ground.use_nodes = True
ground.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.22, 0.20, 0.17, 1)
ground.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.95
bpy.context.object.data.materials.append(ground)

world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
sky = world.node_tree.nodes.new('ShaderNodeTexSky')
sky.sun_elevation, sky.sun_rotation, sky.sun_disc = math.radians(38), math.radians(140), False
world.node_tree.links.new(sky.outputs[0], world.node_tree.nodes['Background'].inputs[0])
world.node_tree.nodes['Background'].inputs[1].default_value = 0.28
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy, sun.data.angle = 3.2, 0.02
sun.rotation_euler = (math.radians(48), 0, math.radians(35))
scene.collection.objects.link(sun)

camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
scene.collection.objects.link(camera)
scene.camera = camera
scene.render.engine = 'BLENDER_EEVEE'
scene.eevee.taa_render_samples = 32
scene.render.resolution_x, scene.render.resolution_y = 1280, 800
scene.view_settings.view_transform = 'AgX'
VIEWS = {
    'front': ((3.0, 1.25, 4.6), (0, 0.5, 0.2), 40),
    'rear': ((-3.2, 1.7, -4.6), (0, 0.5, -0.2), 40),
    'side': ((6.5, 0.7, 0.0), (0, 0.5, 0.0), 45),
    'face': ((0.9, 0.75, 4.2), (0, 0.45, 1.6), 50),
    'wheel': ((2.4, 0.25, 2.3), (0.8, 0.05, 1.3), 50),
    'top': ((2.6, 4.2, 2.6), (0, 0.9, -0.1), 42),
}
for name in wanted or VIEWS:
    eye, look, lens = VIEWS[name]
    camera.location = V(*eye)
    camera.data.lens = lens
    camera.rotation_euler = (V(*look) - V(*eye)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.join(out, name + '.png')
    bpy.ops.render.render(write_still=True)
