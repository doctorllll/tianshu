import { createContext } from "react";
export const OfficeFallback = createContext<(() => void) | null>(null);
