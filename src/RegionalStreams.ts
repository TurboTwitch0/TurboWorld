import { createContext } from "react";
import type { Camera } from "./types";

// The main application supplies only previously verified cameras from the
// optional first-party directory. Failure UI never triggers its own import.
export const RegionalStreams = createContext<readonly Camera[]>([]);
