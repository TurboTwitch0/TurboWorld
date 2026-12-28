"""Original, representative Follow models. No external meshes or textures.

blender -b --factory-startup -t 2 --python scripts/build_airframes.py
Pass -- directory to override public/models. Blender 4.3, metres, glTF +Z nose.
"""
import math
from pathlib import Path
import sys

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
from airframe_parts import (amber, assemble, deep, fin, foil, glass, loft,
                            metal, pearl, section, slate, teal)

output = Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else Path('public/models')
output.mkdir(parents=True, exist_ok=True)


def cabin(length, radius, tractor=False):
    # Stations along the fuselage, section radius, height of the centre and
    # vertical radius. Piston / single turboprop cabins start aft of the cowl.
    nose = [
        (-.480, .39, -.10, .39), (-.457, .69, -.1, .58),
        (-.31, .77, -.05, .68), (-.252, .83, -.05, .7),
        (-.164, 1, .06, 1.09), (-.13, 1, .06, 1.09),
    ] if tractor else [
        (-.5, .07, -.13, .06), (-.489, .39, -.13, .29),
        (-.463, .74, -.12, .61), (-.439, .86, -.09, .74),
        (-.398, .96, -.01, .97), (-.367, 1, 0, 1),
    ]
    sections = nose + [
        (-.09, 1, .04, 1.07 if tractor else 1),
        (.058 if tractor else .20, 1, .03, 1.03),
        (.115 if tractor else .265, .88 if tractor else .97, .05, .93),
        (.19 if tractor else .323, .61 if tractor else .89, .14, .76),
        (.273 if tractor else .38, .41 if tractor else .68, .26, .56),
        (.44, .24 if tractor else .38, .42, .31), (.495, .08, .48, .12),
    ]

    def paint(row, side):
        if row == 3 and side in (0, 1, 2, 5, 6, 7):
            return glass
        if row in (5, 6, 7) and side in ((0, 1, 6, 7) if tractor else (0, 7)):
            return glass if tractor else deep
        if side in (8, 15) or row == 9:
            return teal
        return metal if side in range(9, 15) else pearl

    loft([section(y*length, r*radius, z*radius, h*radius, count=16)
          for y, r, z, h in sections], paint)


def tail(length, radius, top, halfspan, t_tail):
    loft([fin(z, a*length, b*length, w*radius) for z, a, b, w in (
        (.53*radius, .265, .478, .18), (top*.45, .346, .48, .139),
        (top*.69, .38, .487, .097), (top*.79, .399, .489, .079),
        (top*.95, .421, .493, .063), (top, .428, .493, .052),
    )], lambda row, i: (deep, teal, pearl, deep, amber)[row], False, True)
    base, front = (top*.955, .39) if t_tail else (.44*radius, .31)
    for side in (-1, 1):
        loft([foil(side*x*halfspan, (front+y)*length, c*length, base + lift*radius, h*radius)
              for x, y, c, lift, h in (
                  (0, 0, .132, 0, .29), (.45, .045, .087, .1, .21),
                  (.92, .088, .05, .22, .11), (1, .097, .039, .24, .063)
              )], lambda row, i: teal if row == 2 else pearl, True, side < 0)


def wing(side, span, root, tip, chord, height, lift, winglet=0):
    def paint(row, i):
        if row >= 4:
            return amber if row == 6 else teal
        if i in (0, 3, 8):
            return metal
        return pearl if i < 4 else slate
    profile = [(0, 1, 0), (.22, .87, 0), (.52, .59, 0), (.8, .395, 0), (.967, .262, .08)]
    if winglet:
        profile += [(.985, .189, .24), (.998, .091, .904), (1, .075, 1)]
    else:
        profile.append((1, .226, 0))
    loft([foil(side*f*span/2, root+(tip-root)*f + rise*winglet*.35,
               scale*chord, height+lift*f+rise*winglet, scale*chord*.107)
          for f, scale, rise in profile], paint, True, side < 0)


def turbofan(x, y, z, r):
    # Intake lip, low fan face, bypass shroud and a separate exhaust recess.
    rings = [(.64, .59, glass), (.02, .73, metal), (0, .84, metal), (.22, .98, teal),
             (.45, 1, pearl), (2.01, .92, metal), (2.46, .81, metal), (2.51, .71, glass),
             (2.18, .64, slate), (3.12, .53, slate), (3.14, .42, glass), (2.87, .24, glass)]
    loft([section(y+d*r, w*r, z, w*r, x, 12) for d, w, _ in rings],
         lambda row, i: rings[row][2])


def propeller(x, y, z, radius, blades, name):
    # Build blade sections around the longitudinal axis. Include washout
    # towards the tip and a separate spinner. Animation is symbolic, not RPM.
    loft([section(d*radius, r*radius, 0, r*radius, count=10)
          for d, r in ((-.3,.015),(-.2,.115),(-.1,.144),(.07,.14))],
         lambda row, i: metal)
    for index in range(blades):
        a = math.tau * index/blades
        rings = []
        for distance, width, pitch in ((.095,.076,.81),(.34,.139,.52),(.76,.1,.28),
                                      (.91,.091,.25),(.993,.066,.2)):
            points = []
            for u, v, w in foil(distance, -width/2, width, 0, width*.22):
                along = v*math.sin(pitch) - w*math.cos(pitch)
                cross = v*math.cos(pitch) + w*math.sin(pitch)
                points.append((radius*(u*math.cos(a) + cross*math.sin(a)), radius*along,
                               radius*(cross*math.cos(a) - u*math.sin(a))))
            rings.append(points)
        loft(rings, lambda row, i: amber if row == 3 else glass)
    prop = assemble(name)
    prop.location = (x, y, z)
    for frame in (1, 3, 5, 7, 9):
        prop.rotation_euler.y = math.tau * (frame-1)/8
        prop.keyframe_insert(data_path="rotation_euler", frame=frame)
    for curve in prop.animation_data.action.fcurves:
        for key in curve.keyframe_points:
            key.interpolation = 'LINEAR'


def rearjet():
    cabin(33, 1.42)
    tail(33, 1.42, 6.05, 4.33, True)
    for side in (-1, 1):
        wing(side, 25.8, -1.9, 4.44, 6.32, -.94, .85, 1.52)
        loft([foil(side*x, y, c, z, .38) for x, y, c, z in [
            (.75, 6.75, 3.4, .36), (2.26, 7.48, 2.17, .82)
        ]], lambda row, i: metal, True, side < 0)
        turbofan(side*2.65, 6.27, .91, .96)
    assemble("Aft-mounted twinjet")


def quadjet():
    cabin(71, 3.36)
    tail(71, 3.36, 14.13, 11.8, False)
    for side in (-1, 1):
        wing(side, 66, -11.4, 10.94, 18.7, -1.86, 3.63, 1.85)
        for x in (10.7, 20.34):
            y = -11.4 + x*.677
            z = -1.86 + x*.11
            loft([section(y+d, .315, z+offset, h, x*side, 8)
                  for d, offset, h in ((-1.71,-1.67,.24),(-.7,-1.37,.78),(1.92,-.81,1.3),(4.5,-.18,.32))],
                 lambda row, i: metal)
            turbofan(x*side, y-2.88, z-3.02, 1.84)
    assemble("Four-engine widebody")


def twinprop():
    cabin(29, 1.41)
    tail(29, 1.41, 5.67, 4.36, True)
    for side in (-1, 1):
        wing(side, 28.5, -2.19, -.07, 4.25, 1.14, .48)
        loft([section(y, r, z, h, side*4.95, 12) for y, r, z, h in [
            (-4.2,.34,.39,.37),(-3.91,.56,.37,.54),(-3.05,.76,.34,.69),
            (-1.91,.83,.46,.93),(1.9,.74,.49,.86),(2.65,.56,.61,.61),(3.62,.12,.77,.14)
        ]], lambda row, i: (metal, teal, pearl, pearl, slate, metal)[row])
    assemble("High-wing twin turboprop")
    for side in (-1, 1):
        propeller(side*4.95, -4.37, .39, 1.96, 6, "Left propeller" if side < 0 else "Right propeller")


def single(high):
    length, radius = (8.48, .61) if high else (14.12, .89)
    cabin(length, radius, True)
    tail(length, radius, 1.89 if high else 3.33, 1.85 if high else 2.61, not high)
    for side in (-1, 1):
        if high:
            # Exposed lift struts attach the cabin sill to each main spar.
            wing(side, 11.13, -1.12, -.49, 1.96, .64, .22)
            loft([foil(side*x, -.56, .15, z, .077) for x,z in [(.37,-.38), (3.37,.764)]],
                 lambda row, i: metal, True, side < 0)
        else:
            wing(side, 16.26, -1.23, .31, 3.12, -.67, .67, .86)
    assemble("High-wing single" if high else "Low-wing single")
    propeller(0, -length*.488, -.10*radius, 1.03 if high else 1.35, 2 if high else 4, "Propeller")


for model, build in (("rearjet",rearjet), ("quadjet",quadjet), ("twinprop",twinprop),
                     ("highwing",lambda: single(True)), ("singleprop",lambda: single(False))):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end, scene.render.fps = 1, 9, 24
    build()
    scene.frame_set(1)
    bpy.ops.export_scene.gltf(filepath=str((output / f"turboworld-{model}.glb").resolve()),
        export_format="GLB", export_yup=True, export_vertex_color="ACTIVE",
        export_animation_mode="ACTIVE_ACTIONS", export_force_sampling=True,
        export_copyright="TurboWorld, original representative aircraft")
