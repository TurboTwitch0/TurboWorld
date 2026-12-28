"""Identify painted airframes and bearings from pixels, independent of the map layer properties."""
import base64
import math
from functools import lru_cache
from io import BytesIO
import re

from PIL import Image, ImageChops


def blobs(image, max_size=40):
    """Find connected aircraft-colour pixels, tolerating alpha and antialiasing."""
    r, g, b = image.convert("RGB").split()
    mask = ImageChops.darker(r.point(lambda c: 255 if c > 220 else 0),
                              g.point(lambda c: 255 if c > 204 else 0))
    mask = ImageChops.darker(mask, ImageChops.subtract(r, b).point(lambda c: 255 if 56 < c < 104 else 0))
    mask = ImageChops.darker(mask, ImageChops.subtract(r, g).point(lambda c: 255 if 5 < c < 28 else 0))
    pixels = mask.tobytes()
    stride = mask.width
    points = {m.start() for m in re.finditer(b"\xff", pixels)}
    while points:
        component = [points.pop()]
        for i in component:
            for j in (i-1, i+1, i-stride, i+stride, i-stride-1, i-stride+1, i+stride-1, i+stride+1):
                if j in points:
                    component.append(j)
                    points.remove(j)
        if len(component) < 55:
            continue
        x = [i % stride for i in component]
        y = [i // stride for i in component]
        box = (min(x), min(y), max(x)+1, max(y)+1)
        crop = mask.crop(box)
        if 12 <= min(crop.size) and max(crop.size) <= max_size:
            yield ((box[0]+box[2])/2, (box[1]+box[3])/2, crop)


def fit_angles(texture):
    # Use the alpha-bearing bright interior. The dark stroke is intentionally
    # excluded so the background and outlines cannot dictate the result.
    sprite = ImageChops.darker(texture.getchannel("R"), texture.getchannel("A"))
    targets = []
    for angle in range(0, 360, 3):
        mask = sprite.rotate(-angle, resample=Image.Resampling.BICUBIC, expand=True).point(lambda c: 255 if c >= 184 else 0)
        targets.append((mask.crop(mask.getbbox()), angle))

    @lru_cache(maxsize=80)
    def options(size):
        return [(mask.resize(size, Image.Resampling.LANCZOS), angle) for mask, angle in targets]

    def compare(crop):
        return min((sum(ImageChops.difference(crop, mask).tobytes()) / (255*crop.width*crop.height), angle)
                   for mask, angle in options(crop.size))
    return compare


def capture_templates(page):
    page.add_init_script("""
        const original = HTMLCanvasElement.prototype.getContext;
        window.__planeTextures = {};
        HTMLCanvasElement.prototype.getContext = function(...args) {
            if (this.dataset.aircraftSprite==='ordinary' && this.dataset.airframe)
                window.__planeTextures[this.dataset.airframe]=this;
            return original.apply(this,args);
        };
    """)


def silhouette_matchers(page):
    sprites = page.evaluate("""Object.fromEntries(Object.entries(window.__planeTextures)
        .map(([name,c]) => [name,c.toDataURL()]))""")
    assert sorted(sprites) == ["highwing", "plane", "quadjet", "rearjet", "rotorcraft", "singleprop", "twinprop"], list(sprites)
    return {name: fit_angles(Image.open(BytesIO(base64.b64decode(url.split(',')[1]))))
            for name, url in sprites.items()}


def painted_model(path, sample):
    # In the fixed Follow view the jet wings and the rotor extend beyond
    # the 48px fallback symbol. Check the steel body and both outer edges,
    # and reject an amber selection ring even if the GLB request succeeded.
    x, y = round(sample["screenX"]), round(sample["screenY"])
    with Image.open(path) as shot:
        image = shot.convert("RGB")
        colors = [(dx, dy, *image.getpixel((x + dx, y + dy)))
                  for dx in range(-45, 46) for dy in range(-30, 31)]
    ring = sum(17 < math.hypot(dx, dy) < 25 and r > 145 and g > 118 and r > 1.4*b and g > 1.25*b
               for dx, dy, r, g, b in colors)
    body = sum(abs(dx) < 20 and abs(dy) < 16 and g > 70 and g > r+6 and b > r+9
               for dx, dy, r, g, b in colors)
    edges = [sum(dx*side > 25 and b > g+2 and b > 75 and g > r+6
                 for dx, dy, r, g, b in colors) for side in (-1, 1)]
    assert ring < 40 and body > 100 and min(edges) >= 3, (path, ring, body, edges)
    return {"body": body, "edges": edges, "ring": ring}
