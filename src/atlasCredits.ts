/** MapLibre replaces the attribution contents as layers come and go. Keep its
 * sanitized links intact, including the licence links for regional overlays. */
export function addLayerCredits(container: HTMLElement) {
  const list = container.querySelector<HTMLElement>(".maplibregl-ctrl-attrib-inner");
  if (!list) return;
  const bar = document.createElement("div");
  bar.className = "atlas-credit-bar";
  const more = document.createElement("button");
  more.type = "button";
  more.textContent = "All credits";
  more.setAttribute("aria-haspopup", "dialog");
  const dialog = document.createElement("dialog");
  dialog.className = "atlas-credit-dialog";
  dialog.setAttribute("aria-label", "Map credits");
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  close.onclick = () => dialog.close();
  const title = document.createElement("strong");
  title.textContent = "Map credits";
  const header = document.createElement("header");
  header.append(title, close);
  const sources = document.createElement("div");
  dialog.append(header, sources);
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  more.onclick = () => {
    dialog.showModal();
    sources.scrollTop = 0;
  };
  const refresh = () => {
    if (!list.querySelector(".layer-credit")) {
      dialog.close();
      bar.remove();
      dialog.remove();
      return;
    }
    // Keep the basemap and radar links immediately available on narrow maps.
    bar.replaceChildren("© Esri");
    for (const link of list.querySelectorAll<HTMLAnchorElement>("a")) {
      if (!link.hostname.endsWith("openstreetmap.org") && !link.hostname.endsWith("rainviewer.com")) continue;
      const copy = link.cloneNode(true) as HTMLAnchorElement;
      if (link.hostname.endsWith("openstreetmap.org")) copy.textContent = "OpenStreetMap";
      bar.append(copy);
    }
    bar.append(more);
    if (!bar.isConnected) list.after(bar, dialog);
    // MapLibre separates the attribution fragments with standalone text nodes.
    sources.replaceChildren();
    let row = sources.appendChild(document.createElement("p"));
    for (const child of list.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim() === "|")
        row = sources.appendChild(document.createElement("p"));
      else row.append(child.cloneNode(true));
    }
  };
  const observer = new MutationObserver(refresh);
  observer.observe(list, {childList: true});
  refresh();
  return () => {
    observer.disconnect();
    dialog.close();
    dialog.remove();
    bar.remove();
  };
}
