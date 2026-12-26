"""Build TurboWorld's original generic rotorcraft symbol with Blender 4.3.

Run blender -b --factory-startup -t 2 --python scripts/build_rotorcraft.py
from the repository. No textures or external models are required. Geometry
is in metres. The glTF nose points along +Z and up along +Y, like the jet.
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30
scene.frame_start, scene.frame_end = 1, 9


def material(name, rgb, metal=0.1):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1)
    m.metallic, m.roughness = metal, 0.42
    return m


body = material("Pearl", (0.88, 0.94, 1.0))
glass = material("Glazing", (0.026, 0.105, 0.166), 0.45)
teal = material("Teal", (0.01, 0.46, 0.44))
amber = material("Amber", (1, 0.53, 0.04))
charcoal = material("Graphite", (0.05, 0.07, 0.095), 0.35)
metal = material("Steel", (0.28, 0.33, 0.39), 0.61)


def paint(obj, mat):
    obj.data.materials.append(mat)
    return obj


def mesh(name, vertices, faces, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return paint(obj, mat)


def loft(name, rings, mat, n=16):
    # Sections progress from nose to tail. Each gives distance aft, half
    # width and the lowest and highest points along the vertical axis.
    vertices = []
    for y, width, low, high in rings:
        for i in range(n):
            theta = math.tau * i / n
            vertices.append((width * math.cos(theta), y, (low + high + (high-low)*math.sin(theta))/2))
    faces = []
    for j in range(len(rings)-1):
        for i in range(n):
            a, b = j*n + i, j*n + (i+1) % n
            faces.append((a, a+n, b+n, b))
    faces += [list(range(n)), list(reversed(range(len(vertices)-n, len(vertices))))]
    return mesh(name, vertices, faces, mat)


def strut(a, b, radius, mat=charcoal):
    axis = Vector(b) - Vector(a)
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=radius, depth=axis.length,
        location=(Vector(a)+Vector(b))/2, rotation=axis.to_track_quat('Z','Y').to_euler())
    return paint(bpy.context.object, mat)


def plate(outline, depth, mat, vertical=False):
    points = [(z, x, y) if vertical else (x, y, z) for z in depth for x, y in outline]
    n = len(outline)
    faces = [[i, (i+1)%n, n+(i+1)%n, i+n] for i in range(n)]
    faces += [list(reversed(range(n))), list(range(n, n*2))]
    return mesh("Panel", points, faces, mat)


shell = loft("Cabin", [
    (-3.2, .22, -.35, -.05), (-2.9, .74, -.70, .43), (-2.14, 1.03, -.9, .97),
    (-1.94, 1.08, -.93, 1.03), (-.87, 1.15, -.95, 1.09), (-.76, 1.15, -.95, 1.09),
    (.53, 1.13, -.93, 1.05), (.64, 1.1, -.93, 1.04), (1.52, .98, -.77, 1),
    (2.23, .69, -.43, .89), (2.8, .46, .02, .78),
], body)
for mat in [glass, teal, amber]:
    shell.data.materials.append(mat)
for face in shell.data.polygons:
    row, sector = divmod(face.index, 16)
    if row == 1 and sector < 8 or row in (3, 5, 7) and sector in (0, 1, 6, 7):
        face.material_index = 1
    elif row < 10 and sector in (8, 15):
        face.material_index = 2
    elif 5 <= row < 10 and sector in (9, 14):
        face.material_index = 3
    face.use_smooth = True
strut((0, -2.95, .42), (0, -2.15, 1.02), .045, body)
loft("Turbine housing", [(-1.25, .4, .72, 1.2), (-.6, .78, .6, 1.55),
                         (1.3, .68, .76, 1.44), (1.9, .42, .9, 1.22)], teal, 12)
loft("Tail boom", [(1.8, .51, -.1, .88), (3.6, .33, .22, .89),
                   (7.5, .18, .65, 1.05)], body, 10)
plate([(6.55, .84), (7.26, -.14), (7.7, -.15), (7.96, 2.36),
       (7.43, 2.25)], (-.095, .095), teal, True)
plate([(7.38, 2.04), (7.95, 2.12), (8, 2.41), (7.46, 2.33)], (-.1, .1), amber, True)
plate([(-1.55, 5.35), (0, 5.08), (1.55, 5.35), (1.55, 5.74), (-1.55, 5.74)], (.55, .68), teal)
for sign in [-1, 1]:
    strut((sign*.44, 1.14, 1.25), (sign*.44, 1.96, 1.27), .19)
    for y in [-1.52, 1.06]:
        strut((sign*.66, y, -.55), (sign*1.09, y, -1.28), .07, metal)
    strut((sign*1.09, -2.29, -1.28), (sign*1.09, 1.85, -1.28), .076)
    strut((sign*1.09, -2.29, -1.28), (sign*1.09, -2.67, -1.04), .076)
strut((0, 0, 1.25), (0, 0, 2.01), .136, metal)
strut((0, 7.3, .96), (.43, 7.3, .96), .13, metal)


def combine(name):
    bpy.ops.object.select_all(action='DESELECT')
    parts = [obj for obj in scene.objects if obj.type == 'MESH' and obj.name not in ('Body','Main rotor')]
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.object.name = name
    return bpy.context.object


combine("Body")
# Eight frames per revolution. This is an animated symbol, not measured RPM.
for main in [True, False]:
    radius, width = (5.7, .26) if main else (1.05, .15)
    for i in range(4):
        theta = math.tau*(i+.5)/4
        for start, end, mat in [(0,.91,charcoal), (.91,1,amber)]:
            blade = plate([(start*radius, -width/2), (end*radius,-width/2),
                           (end*radius,width/2), (start*radius,width/2)], (-.028,.028), mat)
            blade.rotation_euler.z = theta
    rotor = combine("Main rotor" if main else "Tail rotor")
    rotor.location = (0, 0, 1.96) if main else (.4, 7.3, .96)
    if not main:
        rotor.rotation_euler.y = math.pi/2
    for frame in (1, 3, 5, 7, 9):
        rotor.rotation_euler.z = math.tau * (frame-1) / 8
        rotor.keyframe_insert(data_path="rotation_euler", frame=frame)
    for curve in rotor.animation_data.action.fcurves:
        for key in curve.keyframe_points:
            key.interpolation = 'LINEAR'
scene.frame_set(1)
out = Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else Path('public/models/turboworld-rotorcraft.glb')
bpy.ops.export_scene.gltf(filepath=str(out.resolve()), export_format='GLB', export_yup=True,
                          export_animation_mode='ACTIVE_ACTIONS', export_force_sampling=True,
                          export_copyright='TurboWorld, original low-poly rotorcraft')
