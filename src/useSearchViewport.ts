import { useEffect } from "react";
import "./search-viewport.css";

// The iOS keyboard can pan the visual viewport without changing dvh or the
// WebGL canvases. Only resize the active results panel, never the maps.
export function useSearchViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let active: HTMLInputElement | undefined;
    let box: HTMLElement | undefined;
    let wall: HTMLElement | null = null;
    let frame = 0;
    let blurTimer = 0;
    let pressed: number | undefined;

    function reset() {
      wall?.style.removeProperty("--wall-keyboard");
      wall = null;
      if (!box?.hasAttribute("data-keyboard")) return;
      delete box.dataset.keyboard;
      box.style.removeProperty("--search-bottom");
      box.style.removeProperty("--search-height");
      box.style.removeProperty("--search-top");
    }
    function release() {
      clearTimeout(blurTimer);
      cancelAnimationFrame(frame);
      reset();
      pressed = undefined;
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("pointercancel", finish, true);
      document.removeEventListener("click", settle);
      window.removeEventListener("blur", release);
      active?.removeEventListener("input", schedule);
      active = undefined;
      box = undefined;
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
    }
    function fit() {
      if (!active?.isConnected || !box?.isConnected || !viewport) return release();
      // A pinch also shrinks visualViewport. Never follow or undo that gesture.
      if (Math.abs(viewport.scale - 1) > .05 || innerHeight - viewport.height < 80) return reset();
      const parent = box.offsetParent;
      if (!parent) return release();
      const bounds = parent.getBoundingClientRect();
      const top = viewport.offsetTop;
      const bottom = top + viewport.height;
      box.dataset.keyboard = viewport.height < 230 ? "short" : viewport.height < 325 ? "compact" : "open";
      if (box.classList.contains("tw-wall-picker")) {
        // Keep the field and first result together. Only scroll the existing
        // dialog, leaving the map and any playing tiles mounted in place.
        wall = box.closest<HTMLElement>(".tw-ext-main");
        const list = box.querySelector(".tw-wall-picker-list");
        if (!wall || !list) return release();
        const visible = wall.getBoundingClientRect();
        const start = Math.max(visible.top, top);
        const end = Math.min(visible.bottom, bottom);
        const inset = end - start > 170 ? 28 : 4;
        // The previous cap may already be clipping the first result. Size
        // relative to the input before scrolling, so an empty search or a
        // rotation cannot trap the new list at the previous viewport height.
        const offset = list.getBoundingClientRect().top - active.getBoundingClientRect().top;
        const height = Math.floor(end - start - inset - offset - 3);
        box.style.setProperty("--search-height", Math.max(46, height) + "px");
        // A short results list can otherwise leave too little scroll range
        // to move the first result above an overlay keyboard.
        wall.style.setProperty("--wall-keyboard", Math.max(0, visible.bottom - end) + "px");
        wall.scrollTop += active.getBoundingClientRect().top - start - inset;
      } else if (box.classList.contains("cinema-panel")) {
        const space = Math.max(0, viewport.height - (viewport.height > 345 ? 76 : 12));
        box.style.setProperty("--search-bottom", Math.max(6, bounds.bottom - bottom + 6) + "px");
        box.style.setProperty("--search-height", Math.floor(space) + "px");
        // Scroll the region and tabs above the input so they stay reachable.
        const field = active.closest(".cinema-search") || active;
        box.scrollTop += field.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
      } else {
        box.style.setProperty("--search-top", Math.max(4, top - bounds.top + 4) + "px");
        const end = box.querySelector(".map-search")?.getBoundingClientRect().bottom;
        if (end) box.style.setProperty("--search-height", Math.max(0, Math.min(bottom, bounds.bottom) - end - 11) + "px");
      }
    }
    // A keyboard can close on pointerdown, before the user releases a
    // result. Let the browser decide whether this press becomes a click.
    // Reflowing earlier can move an entirely different row under the pointer.
    function press(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || !box?.hasAttribute("data-keyboard")) return;
      const button = event.target instanceof Element && event.target.closest("button");
      if (!button || !box.contains(button)) return;
      clearTimeout(blurTimer);
      cancelAnimationFrame(frame);
      pressed = event.pointerId;
    }
    function settle() {
      if (pressed === undefined) return;
      pressed = undefined;
      clearTimeout(blurTimer);
      if (document.activeElement === active) schedule();
      else release();
    }
    function finish(event: PointerEvent) {
      if (pressed !== event.pointerId) return;
      if (event.type === "pointercancel") return settle();
      // An ended drag need not fire click. Also allow for delayed touch clicks.
      blurTimer = window.setTimeout(settle, 350);
    }
    function schedule() {
      if (pressed !== undefined) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    }
    function focus(event: FocusEvent) {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !input.matches(".cinema-search input, .map-search input, .tw-wall-picker-filters input")) return;
      release();
      const container = input.closest<HTMLElement>(".cinema-panel, .map-search-wrap, .tw-wall-picker");
      if (!container) return;
      active = input;
      box = container;
      document.addEventListener("pointerdown", press, true);
      document.addEventListener("pointerup", finish, true);
      document.addEventListener("pointercancel", finish, true);
      document.addEventListener("click", settle);
      window.addEventListener("blur", release);
      if (box.classList.contains("tw-wall-picker")) active.addEventListener("input", schedule);
      viewport?.addEventListener("resize", schedule);
      viewport?.addEventListener("scroll", schedule);
      schedule();
    }
    function blur(event: FocusEvent) {
      // Do not move the target between a result's pointerdown and click.
      if (event.target === active && pressed === undefined) blurTimer = window.setTimeout(release, 250);
    }
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", blur);
    return () => {
      release();
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", blur);
    };
  }, []);
}
