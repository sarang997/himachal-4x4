"""Renders exported models for a visual check.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/roadside/preview.py -- FILE OUT.png "name[:x,z,yawDegrees]" ... [--eye x,y,z --look x,y,z --lens mm]"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[sys.argv.index('--') + 1:]


def option(name, default):
    if name not in args:
        return default
    i = args.index(name)
    value = args[i + 1]
    del args[i:i + 2]
    return [float(v) for v in value.split(',')]


eye, look, lens = option('--eye', [7, 2.6, 9]), option('--look', [0, 1.2, 0]), option('--lens', [40])[0]
file, out, items = args[0], args[1], args[2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
for f in file.split('+'):
    bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '../../apps/client/public/models', f))
atlas = bpy.data.images.load(os.path.join(HERE, '../../apps/client/public/models/atlas.webp'))


def V(x, y, z):
    return Vector((x, -z, y))


m = bpy.data.materials.new('all')
m.use_nodes = True
n, l = m.node_tree.nodes, m.node_tree.links
b = n['Principled BSDF']
c, s, t = n.new('ShaderNodeVertexColor'), n.new('ShaderNodeAttribute'), n.new('ShaderNodeTexImage')
s.attribute_name = '_SURFACE'
t.image = atlas
mix, split = n.new('ShaderNodeVectorMath'), n.new('ShaderNodeSeparateXYZ')
mix.operation = 'MULTIPLY'
l.new(c.outputs['Color'], mix.inputs[0])
l.new(t.outputs['Color'], mix.inputs[1])
l.new(mix.outputs[0], b.inputs['Base Color'])
l.new(s.outputs['Vector'], split.inputs[0])
l.new(split.outputs['X'], b.inputs['Roughness'])
meshes = {o.name: o for o in bpy.context.scene.objects if o.type == 'MESH'}
for o in meshes.values():
    o.data.materials.clear()
    o.data.materials.append(m)
    o.hide_render = True
for item in items:
    name, _, place = item.partition(':')
    v = [float(k) for k in place.split(',')] if place else [0, 0, 0]
    y = v[3] if len(v) > 3 else 0
    scale = v[4] if len(v) > 4 else 1
    o = meshes[name].copy()
    bpy.context.scene.collection.objects.link(o)
    o.hide_render = False
    o.matrix_world = Matrix.Translation(V(v[0], y, v[1])) @ Matrix.Rotation(math.radians(v[2]), 4, 'Z') @ Matrix.Scale(scale, 4) @ meshes[name].matrix_world
bpy.ops.mesh.primitive_plane_add(size=200)
g = bpy.data.materials.new('ground')
g.use_nodes = True
g.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.16, 0.155, 0.15, 1)
g.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.95
bpy.context.object.data.materials.append(g)
scene = bpy.context.scene
world = scene.world = bpy.data.worlds.new('sky')
world.use_nodes = True
sky = world.node_tree.nodes.new('ShaderNodeTexSky')
sky.sun_elevation, sky.sun_rotation, sky.sun_disc = math.radians(38), math.radians(140), False
world.node_tree.links.new(sky.outputs[0], world.node_tree.nodes['Background'].inputs[0])
world.node_tree.nodes['Background'].inputs[1].default_value = 0.25
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy, sun.data.angle = 3.2, 0.02
sun.rotation_euler = (math.radians(48), 0, math.radians(35))
scene.collection.objects.link(sun)
camera = scene.camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
scene.collection.objects.link(camera)
camera.location, camera.data.lens = V(*eye), lens
camera.rotation_euler = (V(*look) - V(*eye)).to_track_quat('-Z', 'Y').to_euler()
scene.render.engine = 'BLENDER_EEVEE'
scene.eevee.taa_render_samples = 24
scene.render.resolution_x, scene.render.resolution_y = 1400, 800
scene.view_settings.view_transform = 'AgX'
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
