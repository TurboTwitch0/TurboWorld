import { useMemo } from "react";
import {
  Cartesian2,
  Cartesian3,
  Color,
  ConstantPositionProperty,
  LabelStyle,
  NearFarScalar,
  PolylineDashMaterialProperty,
  VerticalOrigin,
  type Viewer,
} from "cesium";
import {
  CesiumContext,
  Entity,
  LabelGraphics,
  PointGraphics,
  PolylineGraphics,
} from "resium";
import type { Observation } from "./types";
import { orbitEntityId, type OrbitPoint } from "./satellitePosition.js";
const orbitColor = Color.fromCssColorString("#d0baff");
const heldColor = orbitColor.withAlpha(0.6);
const outlineColor = Color.fromCssColorString("#111027");
const labelOffset = new Cartesian2(0, -13);
const labelFade = new NearFarScalar(1_000_000, 1, 22_000_000, 0.55);
const orbitDash = new PolylineDashMaterialProperty({
  color: orbitColor.withAlpha(0.9),
  dashLength: 14,
});

export default function GlobeOrbitOverlay({
  viewer,
  position,
  held,
  orbitPath,
}: {
  viewer: Viewer;
  position?: Observation;
  held: boolean;
  orbitPath?: OrbitPoint[];
}) {
  const context = useMemo(
    () => ({
      entityCollection: viewer.entities,
      __$internal: {
        imageryLayerWaitingList: [],
        onUpdate: () => {
          if (!viewer.isDestroyed()) viewer.scene.requestRender();
        },
      },
    }),
    [viewer],
  );
  const lat = position?.lat;
  const lon = position?.lon;
  const altitude = position?.details?.altitude;
  const height =
    typeof altitude === "number" && Number.isFinite(altitude) && altitude > 0
      ? altitude * 1000
      : 0;
  const coordinates = useMemo(
    () =>
      lat === undefined || lon === undefined
        ? undefined
        : new ConstantPositionProperty(
            Cartesian3.fromDegrees(lon, lat, height),
          ),
    [height, lat, lon],
  );
  const groundTrack = useMemo(
    // Lift the drawing above terrain so its ground projection stays readable
    // over mountains and while detailed imagery and elevation are loading.
    () => orbitPath?.map(({ lon, lat }) => Cartesian3.fromDegrees(lon, lat, 15_000)),
    [orbitPath],
  );

  return (
    <CesiumContext.Provider value={context}>
      {groundTrack && groundTrack.length > 1 && (
        <Entity
          id="turboworld-iss-predicted-ground-track"
          name="ISS predicted ground track"
        >
          <PolylineGraphics
            positions={groundTrack}
            material={orbitDash}
            width={4}
          />
        </Entity>
      )}
      {position && coordinates && (
        <Entity id={orbitEntityId} name={position.title} position={coordinates}>
          <PointGraphics
            pixelSize={13}
            color={held ? heldColor : orbitColor}
            outlineWidth={2}
            outlineColor={outlineColor}
          />
          <LabelGraphics
            text={
              held
                ? "ISS · held"
                : position.details?.modelBased
                  ? "ISS · estimate"
                  : "ISS"
            }
            font="600 13px Inter, sans-serif"
            fillColor={held ? heldColor : orbitColor}
            outlineColor={outlineColor}
            outlineWidth={3}
            style={LabelStyle.FILL_AND_OUTLINE}
            verticalOrigin={VerticalOrigin.BOTTOM}
            pixelOffset={labelOffset}
            translucencyByDistance={labelFade}
          />
        </Entity>
      )}
    </CesiumContext.Provider>
  );
}
