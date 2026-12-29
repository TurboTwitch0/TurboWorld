export type Observation = {
  id: string;
  kind: string;
  title: string;
  lat: number;
  lon: number;
  description: string;
  time?: string | number;
  url?: string;
  source: string;
  details?: Record<string, unknown>;
};
export type PositionReview = {
  reports: Observation[];
  index: number;
};
export type Fence = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusKm: number;
  kinds?: string[];
};
export type Camera = Observation & {
  details?: Record<string, unknown> & {
    mode?: string;
    providerUrl?: string;
    streamUrl?: string;
  };
};
export type FeedResult = {
  items: Observation[];
  source: string;
  provider?: string;
  updatedAt: string;
  status: "live" | "available" | "unavailable";
  error?: string;
  sourceUrl?: string;
  providerUpdatedAt?: string;
  coverage?: string;
  center?: { lat: number; lon: number };
  stale?: boolean;
  partial?: boolean;
  unavailableSymbols?: string[];
  incompleteSymbols?: string[];
  sourceStatuses?: { url: string; status: string; cameras: number }[];
  lastAttemptAt?: string;
};
export type ExtensionMode =
  | "extensions"
  | "fences"
  | "cameras"
  | "history"
  | "sources"
  | "export"
  | "settings"
  | "workspace";
