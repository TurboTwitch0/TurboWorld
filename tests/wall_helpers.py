"""Measurements shared by the fitted wall checks."""
from pathlib import Path
import re


def youtube_ids():
    source = (Path(__file__).resolve().parents[1] / "src/featuredCameras.ts").read_text()
    section = source.split("const youtubeLiveSources")[1].split("function publicYouTubeCamera")[0]
    ids = re.findall(r'id: "(live-[^"]+)"', section)
    assert len(ids) == len(set(ids)) == 16
    return ids


def assert_fitted(elements):
    """Every player fits, is visible and has unobstructed corners."""
    boxes = elements.evaluate_all("""nodes => nodes.map(el => {
      const {left:x, top:y, width:w, height:h} = el.getBoundingClientRect();
      const clear = [[x+2,y+2],[x+w-2,y+2],[x+2,y+h-2],[x+w-2,y+h-2]].every(
        ([a,b]) => el.contains(document.elementFromPoint(a,b)));
      return {x,y,w,h,clear};
    })""")
    assert len(boxes) == 16, boxes
    assert all(r["clear"] and min(r["w"], r["h"]) >= 200 for r in boxes), boxes
    return boxes


def advanced(first, last):
    return (last["time"] > first["time"] + 1 and
            last["frames"] > first["frames"] + 5)
