# Makes the floor lamp the game uses from the one it is based on: fewer triangles, tarnished
# brass for its nickel and yellowed linen for its shade.
#
# Lamp: "ÅRSTID Floor lamp" by Luka Vodopivec on BlenderKit (asset cd259516-4f81-48a5-9097-77789637cbf4).
# Linen: rough_linen from Poly Haven. Both are CC0.
#
# Usage: Blender -b --factory-startup -P scripts/floor-lamp.py -- <lamp.glb> <folder with linen.jpg
# and linen_normal.jpg> <output folder>
import math
import os
import sys

import bpy

source, linen, out = sys.argv[sys.argv.index('--') + 1 :]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)

# What each piece becomes, and how much of its detail it keeps.
PIECES = {
    'lamp base': ('brass', 0.2),
    'metal holder': ('brass', 0.4),
    'switch stand': ('brass', 1),
    'cap': ('brass', 0.25),
    'pull switch': ('brass', 0.015),
    'Bulb': ('bulb', 0.08),
    'Bulb tap': ('bulb', 0.15),
    'Shade': ('shade', 0.36),
}


def material(name, color, metallic, roughness):
    made = bpy.data.materials.new(name)
    made.use_nodes = True
    surface = made.node_tree.nodes['Principled BSDF']
    surface.inputs['Base Color'].default_value = (*color, 1)
    surface.inputs['Metallic'].default_value = metallic
    surface.inputs['Roughness'].default_value = roughness
    return made


materials = {
    'brass': material('brass', (0.36, 0.25, 0.11), 0.8, 0.44),
    'bulb': material('bulb', (0.9, 0.85, 0.75), 0, 0.3),
    'shade': material('shade', (1, 1, 1), 0, 0.95),
}
tree = materials['shade'].node_tree
surface = tree.nodes['Principled BSDF']
color = tree.nodes.new('ShaderNodeTexImage')
color.image = bpy.data.images.load(os.path.join(linen, 'linen.jpg'))
tree.links.new(color.outputs['Color'], surface.inputs['Base Color'])
weave = tree.nodes.new('ShaderNodeTexImage')
weave.image = bpy.data.images.load(os.path.join(linen, 'linen_normal.jpg'))
weave.image.colorspace_settings.name = 'Non-Color'
bump = tree.nodes.new('ShaderNodeNormalMap')
tree.links.new(weave.outputs['Color'], bump.inputs['Color'])
tree.links.new(bump.outputs['Normal'], surface.inputs['Normal'])

base = bpy.data.objects['lamp base']
corners = [base.matrix_world @ v.co for v in base.data.vertices]
middle = [(min(c[i] for c in corners) + max(c[i] for c in corners)) / 2 for i in range(2)]
floor = min(c[2] for c in corners)

kept = {}
for piece in [o for o in bpy.data.objects if o.type == 'MESH']:
    if piece.name not in PIECES:
        bpy.data.objects.remove(piece)
        continue
    name, ratio = PIECES[piece.name]
    world = piece.matrix_world.copy()
    piece.parent = None
    piece.matrix_world = world
    bpy.ops.object.select_all(action='DESELECT')
    piece.select_set(True)
    bpy.context.view_layer.objects.active = piece
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if piece.data.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    # The file splits every vertex along its seams, which decimation would tear open.
    bpy.ops.mesh.remove_doubles(threshold=0.00005)
    bpy.ops.object.mode_set(mode='OBJECT')
    if ratio < 1:
        fewer = piece.modifiers.new('fewer', 'DECIMATE')
        fewer.ratio = ratio
        bpy.ops.object.modifier_apply(modifier='fewer')
    for v in piece.data.vertices:
        v.co = (v.co.x - middle[0], v.co.y - middle[1], v.co.z - floor)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(50))
    piece.data.materials.clear()
    piece.data.materials.append(materials[name])
    kept.setdefault(name, []).append(piece)

# Wrap the linen round the shade. v runs from the bottom rim up, which the glow is laid by.
for shade in kept['shade']:
    mesh = shade.data
    low = min(v.co.z for v in mesh.vertices)
    high = max(v.co.z for v in mesh.vertices)
    uvs = mesh.uv_layers.active or mesh.uv_layers.new()
    for face in mesh.polygons:
        turns = [math.atan2(mesh.vertices[i].co.y, mesh.vertices[i].co.x) / math.tau for i in face.vertices]
        for loop, index, turn in zip(face.loop_indices, face.vertices, turns):
            # Keep a face that crosses the back seam from running the long way round.
            if turn - turns[0] > 0.5:
                turn -= 1
            elif turn - turns[0] < -0.5:
                turn += 1
            uvs.data[loop].uv = (turn * 4, (mesh.vertices[index].co.z - low) / (high - low))
    print('SHADE', round(low, 3), round(high, 3))

for name, pieces in kept.items():
    bpy.ops.object.select_all(action='DESELECT')
    for piece in pieces:
        piece.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    if len(pieces) > 1:
        bpy.ops.object.join()
    pieces[0].name = name
    pieces[0].data.calc_loop_triangles()
    heights = [v.co.z for v in pieces[0].data.vertices]
    print('PART', name, len(pieces[0].data.loop_triangles), 'triangles', round(min(heights), 3), round(max(heights), 3))

for empty in [o for o in bpy.data.objects if o.type != 'MESH']:
    bpy.data.objects.remove(empty)
os.makedirs(out, exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=os.path.join(out, 'floor_lamp.gltf'),
    export_format='GLTF_SEPARATE',
    export_yup=True,
    export_animations=False,
    export_copyright='CC0 1.0. Lamp after Luka Vodopivec on BlenderKit, linen from Poly Haven',
)
