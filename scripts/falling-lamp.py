# Makes the lamp that falls over from the ordinary one: a pleated crimson shade with a gold
# fringe, on a blackened stand. The rims stay the size they were, since it rolls on them.
#
# Usage: Blender -b --factory-startup -P scripts/falling-lamp.py -- <folder of floor_lamp.gltf>
import math
import os
import sys

import bpy

folder = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(folder, 'floor_lamp.gltf'))

LOW, HIGH = 1.221, 1.551
BOTTOM, TOP = 0.178, 0.108
PLEATS, ACROSS, ROWS = 44, 4, 7

iron = bpy.data.materials['brass'].node_tree.nodes['Principled BSDF']
iron.inputs['Base Color'].default_value = (0.045, 0.036, 0.03, 1)
iron.inputs['Metallic'].default_value = 0.6
iron.inputs['Roughness'].default_value = 0.36

gold = bpy.data.materials.new('gold')
gold.use_nodes = True
gold.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.5, 0.29, 0.07, 1)
gold.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = 0.3
gold.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.6


def add(name, vertices, faces, material):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(material)
    made = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(made)
    return made


def radius(t):
    # Drawn in towards the top in a curve, like a bell.
    return TOP + (BOTTOM - TOP) * (1 - t) ** 1.55


old = next(o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials[0].name == 'shade')
cloth = old.data.materials[0]
bpy.data.objects.remove(old)

columns = PLEATS * ACROSS
vertices, faces, uvs = [], [], []
for row in range(ROWS + 1):
    t = row / ROWS
    for i in range(columns + 1):
        a = math.tau * i / columns
        fold = 0.5 - 0.5 * math.cos(math.tau * i / ACROSS)
        r = radius(t) - 0.002 - 0.045 * radius(t) * fold
        vertices.append((r * math.cos(a), r * math.sin(a), LOW + (HIGH - LOW) * t))
        uvs.append((4 * i / columns, t))
for row in range(ROWS):
    for i in range(columns):
        a = row * (columns + 1) + i
        faces.append((a, a + 1, a + columns + 2, a + columns + 1))
shade = add('shade', vertices, faces, cloth)
layer = shade.data.uv_layers.new()
for loop in shade.data.loops:
    layer.data[loop.index].uv = uvs[loop.vertex_index]
shade.data.shade_smooth()

# A band round each rim, then the fringe under the lower one.
vertices, faces = [], []
for z, r, tall in ((LOW, BOTTOM, 0.014), (HIGH - 0.01, TOP, 0.01)):
    first = len(vertices)
    for i in range(48):
        a = math.tau * i / 48
        for dr, dz in ((0, 0), (0, tall), (-0.012, tall), (-0.012, 0)):
            vertices.append(((r + dr) * math.cos(a), (r + dr) * math.sin(a), z + dz))
    for i in range(48):
        for k in range(4):
            j, m = (i + 1) % 48, (k + 1) % 4
            faces.append((first + i * 4 + k, first + j * 4 + k, first + j * 4 + m, first + i * 4 + m))
for i in range(110):
    a = math.tau * i / 110
    first = len(vertices)
    long = 0.05 + 0.006 * math.sin(i * 2.4)
    for z, wide, r in ((LOW, 0.0018, 0.172), (LOW - long, 0.0032, 0.168)):
        for side in (-1, 1):
            b = a + side * wide / r
            vertices.append((r * math.cos(b), r * math.sin(b), z))
    faces.append((first, first + 1, first + 3, first + 2))
add('gold', vertices, faces, gold)

for made in [o for o in bpy.data.objects if o.type == 'MESH']:
    made.data.calc_loop_triangles()
    print('PART', made.name, made.data.materials[0].name, len(made.data.loop_triangles), 'triangles')
bpy.ops.export_scene.gltf(
    filepath=os.path.join(folder, 'falling_lamp.gltf'),
    export_format='GLTF_SEPARATE',
    export_yup=True,
    export_animations=False,
    export_copyright='CC0 1.0. Lamp after Luka Vodopivec on BlenderKit, linen from Poly Haven',
)
