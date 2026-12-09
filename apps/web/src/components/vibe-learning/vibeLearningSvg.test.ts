import { describe, expect, it } from "vite-plus/test";

import { countSvgSteps, parseStepRange } from "./vibeLearningSvg";

describe("vibeLearningSvg helpers", () => {
  it("parses single-start and bounded data-step ranges", () => {
    expect(parseStepRange("2")).toEqual({ start: 2, end: Number.POSITIVE_INFINITY });
    expect(parseStepRange(" 2 - 4 ")).toEqual({ start: 2, end: 4 });
    expect(parseStepRange("0")).toBeNull();
    expect(parseStepRange("4-2")).toBeNull();
    expect(parseStepRange("bad")).toBeNull();
  });

  it("derives total steps from declared steps and SVG step/say markers", () => {
    const svg = `<svg viewBox="0 0 600 300"><g data-step="2"></g><g data-step="3-4"></g><text data-say="5">done</text></svg>`;
    expect(countSvgSteps(svg, 3)).toBe(5);
    expect(countSvgSteps(undefined, 2)).toBe(2);
    expect(countSvgSteps(undefined, 0)).toBe(1);
  });
});
