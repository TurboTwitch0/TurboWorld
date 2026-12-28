"""Build TurboWorld's generic twinjet, facing glTF +Z with +Y up.

From the repository root run
    blender -b --factory-startup -t 2 --python scripts/build_airliner.py
An argument after -- overrides the output path. Uses Blender 4.3. Dimensions
are metres. No textures, airline markings or external models are used.
"""
from pathlib import Path
import sys

import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from airframe_parts import (amber, assemble, deep, fin, foil, glass, loft,
                            metal, pearl, section, slate, teal)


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

loft([fin(*s) for s in [
    (1.3, 10, 19, .31), (3.2, 13.35, 19.3, .24),
    (6, 15.9, 19.8, .16), (6.8, 16.52, 19.95, .13),
    (8.35, 17.68, 20.2, .09), (8.65, 17.9, 20.2, .07)
]], lambda row, i: (deep, teal, pearl, deep, amber)[row], False, True)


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
assemble("Twinjet")
out = Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else Path('public/models/turboworld-aircraft.glb')
bpy.ops.export_scene.gltf(filepath=str(out.resolve()), export_format='GLB', export_yup=True,
    export_vertex_color='ACTIVE', export_animations=False, export_copyright='TurboWorld, original twinjet')
