import { createContext } from "react";
import type { Camera } from "./types";

// Outage controls can use the optional public directory if it has already
// loaded. They never open a feed or trigger the directory import themselves.
export const RegionalMedia = createContext<{
  streams: readonly Camera[];
  photos: readonly Camera[];
}>({ streams: [], photos: [] });
