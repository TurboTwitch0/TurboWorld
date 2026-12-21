"""Automated WCAG checks plus text and control size diagnostics in a real browser.
Run from a built preview, alongside manual keyboard, contrast and layout checks.
"""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, workspace_tab, launch, new_page, by_button, extension, wait_for_globe

engine=os.getenv("TW_ENGINE","chromium")
width=int(os.getenv("TW_WIDTH","1280"))
height=int(os.getenv("TW_HEIGHT","860"))
out=OUTPUT / f"accessibility-{engine}-{width}"
out.mkdir(exist_ok=True,parents=True)
axe=Path(__file__).resolve().parent.parent / "node_modules" / "axe-core" / "axe.min.js"
errors, checks = [], {}
run_axe="""async () => {
 const {violations,incomplete,passes} = await axe.run(document,{
    runOnly: {type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},
    resultTypes:['violations','incomplete']});
 const details = violation => ({id:violation.id,impact:violation.impact,help:violation.help,
   nodes:violation.nodes.map(n=>({target:n.target,summary:n.failureSummary,html:n.html.slice(0,240)}))});
 const tiny={}, small={}, overflow={};
 for (const el of document.querySelectorAll("body *")) {
    const rect=el.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.x>=innerWidth || rect.right<0 || rect.y>=innerHeight || rect.bottom<0) continue;
    const style=getComputedStyle(el);
    if(style.visibility!=='visible'||style.opacity==='0')continue;
    let path=el.localName;
    for(let node=el;node;node=node.parentElement){
      if(typeof node.className==='string'&&node.className.trim()){path=node.className.trim().split(' ')[0]+' '+path;break;}
    }
    if([...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim()) && parseFloat(style.fontSize)<12)
      tiny[path]=[style.fontSize,el.textContent.trim().slice(0,55)];
    if (el.matches("button,select,input,a,summary") && !el.disabled) {
      const label=el.getAttribute("aria-label")||el.textContent.trim().slice(0,42);
      const box=(el.matches('input[type="checkbox"],input[type="radio"]') && el.closest('label') || el).getBoundingClientRect();
      if(box.width<41 || box.height<41) small[path]=[label,Math.round(box.width),Math.round(box.height)];
      if(el.scrollWidth>el.clientWidth+3 && !el.matches("input,select") && style.display!=='inline')
         overflow[path]=[label,el.scrollWidth-el.clientWidth];
    }
 }
 return {violations:violations.map(details),incomplete:incomplete.map(v=>v.id),passes:passes.length,
     tiny,small,overflow,documentOverflow:document.documentElement.scrollWidth-innerWidth};
}"""


def check(key):
    pg.evaluate("()=>document.fonts.ready")
    pg.wait_for_timeout(250)
    item=pg.evaluate(run_axe)
    print(key,"violations",[(x["id"],len(x["nodes"])) for x in item["violations"]],
          "small controls",len(item["small"]),"tiny labels",len(item["tiny"]),flush=True)
    checks[key]=item
    if item["violations"] or item["documentOverflow"] or os.getenv("TW_A11Y_SCREENSHOTS"):
        pg.screenshot(path=out/f"{key}.png",scale="css",timeout=40000)


def atlas():
    pg.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>1",timeout=60000)
    check("atlas")
    by_button(pg,"Layers").click()
    expect(pg.get_by_role("checkbox",name="Automatic feed updates")).to_be_attached()
    check("layers")
    by_button(pg,"Close layers").click()
    pg.get_by_label("Search the world",exact=True).click()
    by_button(pg.locator(".search-results"),"London").click()
    expect(pg.locator(".env-indices")).to_be_visible(timeout=35000)
    check("weather")
    by_button(pg,"Close observation").click()
    by_button(pg,"Show analyst desk" if height<=700 or (width>900 and height<=800) else "Expand analyst desk").click()
    check("desk")
    by_button(pg,"Add panel").click()
    check("picker")
    pg.keyboard.press("Escape")
    pg.keyboard.press("Escape")
    dialog=extension(pg,"Extensions")
    check("extensions")
    for label in ["My workspace","Geofences","Observed history","Import & export","Data sources","Preferences","Camera wall"]:
        workspace_tab(dialog,label)
        check(label.lower().split()[0])
    by_button(dialog,"Close extensions").click()


def globe():
    wait_for_globe(pg)
    nav=pg.get_by_role("navigation",name="3D workspace tools")
    check("globe")
    for label in ["Flights","Imagery","Space","Weather","Director","Cameras","Sources"]:
        button=by_button(nav,label)
        if button.get_attribute("aria-pressed")!="true": button.click()
        pg.wait_for_timeout(1200)
        check("globe-"+label.lower())


with sync_playwright() as playwright:
    browser = launch(playwright,engine)
    try:
        for mode in os.getenv("TW_A11Y_VIEWS","atlas 3d").split():
            pg=new_page(browser,width,height,mode,errors)
            pg.goto(BASE,wait_until="domcontentloaded")
            pg.add_script_tag(path=str(axe))
            if mode=="atlas":
                atlas()
            else:
                globe()
            pg.close()
    finally:
        browser.close()
        (out/"results.json").write_text(json.dumps({"checks":checks,"errors":errors},indent=2))
    assert not errors, errors
    failures={key:[x["id"] for x in item["violations"]] for key,item in checks.items()
              if item["violations"] or item["documentOverflow"]}
    assert not failures,failures
