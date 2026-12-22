# The three shapes everything comes down to: one metre each way, centred, with soft edges.
#
# Usage: Blender -b --factory-startup -P scripts/plain-shapes.py -- <output folder>
import math
import os
import sys

import bpy

out = sys.argv[sys.argv.index('--') + 1]
os.makedirs(out, exist_ok=True)
for name in ('block', 'drum', 'ball'):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if name == 'block':
        bpy.ops.mesh.primitive_cube_add(size=1)
    elif name == 'drum':
        # The axis ends up along z in the game, as a clock's does.
        bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=1, vertices=40, rotation=(math.pi / 2, 0, 0))
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, segments=36, ring_count=18)
    made = bpy.context.object
    made.name = name
    bpy.ops.object.transform_apply(rotation=True)
    if name != 'ball':
        bevel = made.modifiers.new('soft', 'BEVEL')
        bevel.width = 0.012
        bevel.segments = 2
        bpy.ops.object.modifier_apply(modifier='soft')
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(40))
    else:
        bpy.ops.object.shade_smooth()
    plain = bpy.data.materials.new('plain')
    plain.use_nodes = True
    surface = plain.node_tree.nodes['Principled BSDF']
    surface.inputs['Base Color'].default_value = (1, 1, 1, 1)
    surface.inputs['Roughness'].default_value = 0.85
    surface.inputs['Metallic'].default_value = 0
    made.data.materials.append(plain)
    if not made.data.uv_layers.active:
        made.data.uv_layers.new()
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(out, name + '.gltf'),
        export_format='GLTF_SEPARATE',
        export_yup=True,
        export_animations=False,
    )
