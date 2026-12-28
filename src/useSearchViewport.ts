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
    let frame = 0;
    let blurTimer = 0;

    function reset() {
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
      if (box.classList.contains("cinema-panel")) {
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
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    }
    function focus(event: FocusEvent) {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !input.matches(".cinema-search input, .map-search input")) return;
      release();
      const container = input.closest<HTMLElement>(".cinema-panel, .map-search-wrap");
      if (!container) return;
      active = input;
      box = container;
      viewport?.addEventListener("resize", schedule);
      viewport?.addEventListener("scroll", schedule);
      schedule();
    }
    function blur(event: FocusEvent) {
      // Do not move the target between a result's pointerdown and click.
      if (event.target === active) blurTimer = window.setTimeout(release, 250);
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
