"""Shared geometry for TurboWorld's original, vertex-painted aircraft assets."""
import math

import bpy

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


# Tapered fin. The light diagonal band is visible from either side.
def fin(z, front, back, w):
    return [(w, front, z), (w, back, z), (-w, back, z), (-w, front, z)]


def foil(x, front, chord, z, thickness):
    # Rounded leading edge and a thin trailing edge.
    return [(x, front + t*chord, z + h*thickness) for t, h in [
        (0, 0), (.07, .41), (.34, .6), (.74, .35), (1, .025),
        (1, -.025), (.55, -.32), (.18, -.4), (.025, -.24)
    ]]


def assemble(name):
    """Finish one draw primitive and free the builder for the next part."""
    mesh = bpy.data.meshes.new(name)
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
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    vertices.clear()
    faces.clear()
    colors.clear()
    smooth.clear()
    return obj
