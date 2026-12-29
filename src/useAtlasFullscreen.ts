import { useCallback, useEffect, useState } from "react";

/** Keep overlays, dialogs and drawers in the same document as the fullscreen
 * map. Browsers without element fullscreen still get the full viewport. */
export function useAtlasFullscreen() {
  const [active, setActive] = useState(false);
  const exit = useCallback(() => {
    setActive(false);
    if (document.fullscreenElement === document.documentElement)
      void document.exitFullscreen().catch(() => setActive(true));
  }, []);
  useEffect(() => {
    function changed() {
      if (!document.fullscreenElement) setActive(false);
    }
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  function toggle() {
    if (active) return exit();
    setActive(true);
    if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
      // A denied browser request leaves an intentional in-page expanded view.
      void document.documentElement.requestFullscreen().catch(() => setActive(true));
    }
  }
  return { active, toggle, exit };
}
