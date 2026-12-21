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
  const [moduleError, setModuleError] = useState<Error>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let engineReady = false;
    loadCesium()
      .then(() => {
        engineReady = true;
        return import("./ImmersiveGlobe");
      })
      .then(({ default: Globe }) => {
        if (!cancelled) setRenderer(() => Globe);
      })
      .catch(error => {
        if (cancelled) return;
        // A rejected ES module is cached for the document's lifetime.
        // Let the workspace offer a reload instead of retrying a dead import.
        if (engineReady) {
          setModuleError(error instanceof Error ? error : new Error("3D renderer unavailable"));
          return;
        }
        setFailed(true);
        onError?.("The 3D globe could not load.");
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, onError]);

  if (moduleError) throw moduleError;
  if (Renderer && !failed) return (
    <Renderer ref={ref} {...props} onUnavailable={(message, view) => {
      setFailed(true);
      props.onUnavailable?.(message, view);
    }} />
  );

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
            if (!Renderer) setAttempt((previous) => previous + 1);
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
