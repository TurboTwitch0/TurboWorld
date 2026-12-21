import type { FeatureCollection, Geometry } from "geojson";

export type StormMode = "active" | "archive";
export type Storm = {
  id: string;
  name: string;
  basin: string;
  classification: string;
  advisoryAt: string;
  observedAt: string;
  advisoryNumber: string;
  center: [number, number];
  bounds: [number, number, number, number] | null;
  windKnots: number | null;
  archived: boolean;
  geometryAvailable: boolean;
};
export type StormProperties = {
  stormId: string;
  name: string;
  role: "center" | "track" | "forecast" | "cone";
  time: string | null;
  advisoryAt: string;
  archived: boolean;
  advisoryNumber?: string;
  windKnots?: number | null;
};
export type StormSnapshot = {
  status: "live" | "available" | "unavailable";
  archived: boolean;
  source: string;
  sourceUrl: string;
  updatedAt: string;
  observedAt: string | null;
  coverage: string;
  note: string;
  storms: Storm[];
  geojson: FeatureCollection<Geometry, StormProperties>;
  error?: string;
};
