"""Build TurboWorld's generic twinjet, facing glTF +Z with +Y up.

From the repository root run
    blender -b --factory-startup -t 2 --python scripts/build_airliner.py
An argument after -- overrides the output path. Uses Blender 4.3. Dimensions
are metres. No textures, airline markings or external models are used.
"""
import math
from pathlib import Path
import sys

import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)

# Author in Blender's coordinates. X goes across the span, Y runs from
# nose to tail and Z is height. Each loft has a closed cross-section.
pearl = (0.94, 0.98, 1.0)
metal = (0.52, 0.65, 0.75)
slate = (0.20, 0.28, 0.36)
glass = (0.014, 0.05, 0.08)
teal = (0.013, 0.46, 0.40)
deep = (0.006, 0.15, 0.19)
amber = (1, 0.48, 0.055)
vertices, faces, colors, smooth = [], [], [], []


def face(indices, paint, rounded=False):
    faces.append(indices)
    colors.append((*paint, 1))
    smooth.append(rounded)


def loft(rings, color, rounded=True, reverse=False):
    start = len(vertices)
    n = len(rings[0])
    for ring in rings:
        assert len(ring) == n
        vertices.extend(ring)
    for row in range(len(rings) - 1):
        for i in range(n):
            a, b = start + row*n+i, start + row*n+(i+1) % n
            f = (a, a+n, b+n, b)
            face(f[::-1] if reverse else f, color(row, i), rounded)
    for row in (0, len(rings) - 1):
        cap = [start + row*n+i for i in range(n)]
        if bool(row) != reverse:
            cap.reverse()
        face(cap, color(row-1 if row else 0, 0))


def section(y, radius, center, height, x=0, count=20):
    return [(x + radius*math.cos(math.tau*i/count), y,
             center + height*math.sin(math.tau*i/count)) for i in range(count)]


def body_color(row, side):
    if row == 3 and side in (0, 1, 2, 3, 6, 7, 8, 9):
        return glass
    if side in (9, 0) and 5 <= row <= 8:
        return deep
    if side in (10, 19) and 4 <= row <= 9:
        return teal
    if side in range(11, 19):
        return metal
    if row == 10:
        return teal
    return pearl


loft([section(*s) for s in [
    (-21, .12, -.47, .12), (-20.7, .65, -.46, .61),
    (-19.5, 1.37, -.36, 1.22), (-18.5, 1.65, -.3, 1.46),
    (-17, 1.91, -.08, 1.88), (-15.6, 2.02, 0, 2.02),
    (-13.8, 2.05, 0, 2.05), (8, 2.05, 0, 2.05),
    (11.6, 2.02, .02, 2), (13.5, 1.85, .13, 1.82),
    (15, 1.57, .34, 1.58), (16, 1.4, .52, 1.37),
    (18.5, .81, .96, .85), (20.75, .2, 1.22, .24),
]], body_color)

# Tapered fin. The light diagonal band is visible from either side.
def fin(z, front, back, w):
    return [(w, front, z), (w, back, z), (-w, back, z), (-w, front, z)]


loft([fin(*s) for s in [
    (1.3, 10, 19, .31), (3.2, 13.35, 19.3, .24),
    (6, 15.9, 19.8, .16), (6.8, 16.52, 19.95, .13),
    (8.35, 17.68, 20.2, .09), (8.65, 17.9, 20.2, .07)
]], lambda row, i: (deep, teal, pearl, deep, amber)[row], False, True)


def foil(x, front, chord, z, thickness):
    # Rounded leading edge and a thin trailing edge.
    return [(x, front + t*chord, z + h*thickness) for t, h in [
        (0, 0), (.07, .41), (.34, .6), (.74, .35), (1, .025),
        (1, -.025), (.55, -.32), (.18, -.4), (.025, -.24)
    ]]


def wing_color(row, i):
    if row >= 5:
        return (teal, deep, amber)[row - 5]
    if i in (0, 8):
        return metal
    if i == 3 and row < 4:
        return metal
    return pearl if i < 4 else slate


for side in (-1, 1):
    loft([foil(side*x, *shape) for x, *shape in [
        (1, -5.4, 10.5, -1.14, 1.1), (3, -4.4, 9.12, -1.03, .91),
        (6.1, -2.9, 6.34, -.78, .73), (10.3, -.48, 4.57, -.36, .52),
        (15.9, 2.74, 2.39, .34, .28), (17.55, 3.7, 1.73, .63, .2),
        (18.15, 4.18, 1.36, 1.05, .16), (18.45, 4.92, .76, 2.65, .1),
        (18.5, 5.1, .59, 2.95, .08)
    ]], wing_color, True, side < 0)
    loft([foil(side*x, *shape) for x, *shape in [
        (.32, 12.95, 5.25, .82, .56), (3.3, 14.95, 3.84, 1.08, .39),
        (7.06, 17.7, 1.67, 1.6, .22), (7.48, 18.1, 1.3, 1.68, .1)
    ]], lambda row, i: teal if row == 2 else pearl, True, side < 0)
    # Pylon, engine cowling, intake rim and recessed exhaust.
    x = side*6.33
    loft([section(y, .24, z, h, x, 8) for y, z, h in [
        (-5.1, -1.66, .16), (-3, -1.28, .52), (.68, -1.25, .58), (1.6, -1, .15)
    ]], lambda row, i: metal)
    nacelle = [
        (-5.43, .78, glass), (-6.24, 1.06, metal),
        (-6.24, 1.18, metal), (-5.94, 1.35, teal),
        (-5.04, 1.46, pearl), (-3.7, 1.46, pearl),
        (-2, 1.26, metal), (-1.92, 1.04, glass),
        (-2.4, .81, slate), (-1.01, .74, slate),
        (-.92, .67, glass), (-1.35, .45, glass),
    ]
    loft([section(y, r, -2.82, r, x, 16) for y, r, _ in nacelle],
         lambda row, i: nacelle[row][2])
    for offset, y, z in [(8.55, 3.94, -.77), (12.22, 4.57, -.45)]:
        loft([section(y+d, r, z, r, side*offset, 6)
              for d, r in [(-1.82, .11), (0, .21), (1.5, .055)]],
             lambda row, i: metal)

# Vertex colors let Cesium draw the entire airliner in a single primitive.
mesh = bpy.data.meshes.new('Twinjet')
mesh.from_pydata(vertices, [], faces)
assert not mesh.validate()
paint = mesh.color_attributes.new(name='Paint', type='BYTE_COLOR', domain='CORNER')
for polygon, color, curved in zip(mesh.polygons, colors, smooth, strict=True):
    polygon.use_smooth = curved
    for index in polygon.loop_indices:
        paint.data[index].color = color
mesh.color_attributes.active_color = paint
material = bpy.data.materials.new('Aircraft finish')
material.diffuse_color = (1, 1, 1, 1)
material.metallic, material.roughness = .12, .38
mesh.materials.append(material)
jet = bpy.data.objects.new('Twinjet', mesh)
bpy.context.scene.collection.objects.link(jet)
out = Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else Path('public/models/turboworld-aircraft.glb')
bpy.ops.export_scene.gltf(filepath=str(out.resolve()), export_format='GLB', export_yup=True,
    export_vertex_color='ACTIVE', export_animations=False, export_copyright='TurboWorld, original twinjet')
