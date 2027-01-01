import { forwardRef, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Globe2 } from "lucide-react";
import { loadWorkspaceModule } from "./WorkspaceLoader";
import { loadCesium } from "./loadCesium";
import type { ImmersiveGlobeHandle, ImmersiveGlobeProps } from "./ImmersiveGlobe";

type GlobeRenderer = typeof import("./ImmersiveGlobe").default;

type Props = ImmersiveGlobeProps & { retrySlot?: HTMLElement | null; keepCamera: boolean };

export default forwardRef<ImmersiveGlobeHandle, Props>(function GlobeLoader(
  { retrySlot, keepCamera, ...props },
  ref,
) {
  const { onError } = props;
  const [Renderer, setRenderer] = useState<GlobeRenderer>();
  const [failed, setFailed] = useState(false);
  const [moduleError, setModuleError] = useState<Error>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    let cancelled = false;
    let engineReady = false;
    loadCesium()
      .then(() => {
        engineReady = true;
        if (cancelled) return;
        return loadWorkspaceModule(() => import("./ImmersiveGlobe"), "renderer", request, () => !cancelled);
      })
      .then(module => {
        if (!cancelled && module) setRenderer(() => module.default);
      })
      .catch(error => {
        if (cancelled) return;
        // Keep the normal workspace recovery for a standalone map. A
        // camera can stay mounted while the user retries just this file.
        if (engineReady) {
          setModuleError(error instanceof Error ? error : new Error("3D renderer unavailable"));
        }
        setFailed(true);
        onError?.("The 3D globe could not load.");
      });
    return () => {
      cancelled = true;
      request.abort();
    };
  }, [attempt, onError]);

  if (moduleError && !keepCamera) throw moduleError;
  if (Renderer && !failed) return (
    <Renderer ref={ref} {...props} onUnavailable={(message, view) => {
      setFailed(true);
      props.onUnavailable?.(message, view);
    }} />
  );

  const retry = failed && (
    <button
      type="button"
      className="cinema-exit"
      style={{ position: "relative", zIndex: 6 }}
      onClick={() => {
        onError?.("");
        setFailed(false);
        setModuleError(undefined);
        if (!Renderer) setAttempt((previous) => previous + 1);
      }}
    >
      Retry 3D globe
    </button>
  );
  // A camera sheet can cover the centre of the map, especially on a
  // phone. Keep the single retry action in the visible error message.
  if (retry && retrySlot) return createPortal(retry, retrySlot);
  return (
    <div className="cinema-loading">
      <Globe2 size={40} aria-hidden="true" />
      {retry || <p role="status">Loading the 3D globe…</p>}
    </div>
  );
});
