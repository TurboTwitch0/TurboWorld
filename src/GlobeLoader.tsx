import { forwardRef, useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import { loadCesium } from "./loadCesium";
import type { ImmersiveGlobeHandle, ImmersiveGlobeProps } from "./ImmersiveGlobe";

type GlobeRenderer = typeof import("./ImmersiveGlobe").default;

export default forwardRef<ImmersiveGlobeHandle, ImmersiveGlobeProps>(function GlobeLoader(
  props,
  ref,
) {
  const { onError } = props;
  const [Renderer, setRenderer] = useState<GlobeRenderer>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadCesium()
      .then(() => import("./ImmersiveGlobe"))
      .then(({ default: Globe }) => {
        if (!cancelled) setRenderer(() => Globe);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        onError?.("The 3D globe could not load.");
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, onError]);

  if (Renderer) return <Renderer ref={ref} {...props} />;

  return (
    <div className="cinema-loading">
      <Globe2 size={40} aria-hidden="true" />
      {failed ? (
        <button
          type="button"
          className="cinema-exit"
          style={{ position: "relative", zIndex: 6 }}
          onClick={() => {
            onError?.("");
            setFailed(false);
            setAttempt((previous) => previous + 1);
          }}
        >
          Retry 3D globe
        </button>
      ) : (
        <p role="status">Loading the 3D globe…</p>
      )}
    </div>
  );
});
