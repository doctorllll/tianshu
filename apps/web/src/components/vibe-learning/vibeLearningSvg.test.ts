import { describe, expect, it } from "vite-plus/test";

import {
  countSvgSteps,
  parseSayRange,
  parseStepRange,
  rectsOverlapSubstantially,
  resolveSvgStepVisibility,
  type SvgRect,
} from "./vibeLearningSvg";

const lineRect = (x: number, y: number, width = 260, height = 16): SvgRect => ({
  left: x,
  top: y,
  right: x + width,
  bottom: y + height,
});

describe("vibeLearningSvg helpers", () => {
  it("parses single-start and bounded data-step ranges", () => {
    expect(parseStepRange("2")).toEqual({ start: 2, end: Number.POSITIVE_INFINITY });
    expect(parseStepRange(" 2 - 4 ")).toEqual({ start: 2, end: 4 });
    expect(parseStepRange("0")).toBeNull();
    expect(parseStepRange("4-2")).toBeNull();
    expect(parseStepRange("bad")).toBeNull();
  });

  it("parses single-page and bounded data-say ranges", () => {
    expect(parseSayRange("2")).toEqual({ start: 2, end: 2 });
    expect(parseSayRange(" 2 - 3 ")).toEqual({ start: 2, end: 3 });
    expect(parseSayRange("0")).toBeNull();
    expect(parseSayRange("3-2")).toBeNull();
    expect(parseSayRange("bad")).toBeNull();
  });

  it("derives total steps from declared steps and SVG step/say markers", () => {
    const svg = `<svg viewBox="0 0 600 300"><g data-step="2"></g><g data-step="3-4"></g><text data-say="5">done</text></svg>`;
    expect(countSvgSteps(svg, 3)).toBe(5);
    expect(countSvgSteps(undefined, 2)).toBe(2);
    expect(countSvgSteps(undefined, 0)).toBe(1);
  });

  it("hides earlier overlapping single-slot data-say captions instead of dimming them behind active text", () => {
    const sharedBox = lineRect(140, 464, 320, 18);
    const result = resolveSvgStepVisibility({
      step: 4,
      stepItems: [],
      sayItems: [
        { id: 0, range: { start: 1, end: 1 }, textRects: [sharedBox] },
        { id: 1, range: { start: 2, end: 2 }, textRects: [sharedBox] },
        { id: 2, range: { start: 3, end: 3 }, textRects: [sharedBox] },
        { id: 3, range: { start: 4, end: 4 }, textRects: [sharedBox] },
      ],
    });
    expect(result.sayStates.get(0)).toBe("hidden");
    expect(result.sayStates.get(1)).toBe("hidden");
    expect(result.sayStates.get(2)).toBe("hidden");
    expect(result.sayStates.get(3)).toBe("active");
  });

  it("keeps non-overlapping vertical data-say narrative rows dimmed across steps", () => {
    const sayItems = [
      { id: 0, range: { start: 1, end: 1 }, textRects: [lineRect(25, 248, 360, 16)] },
      { id: 1, range: { start: 2, end: 2 }, textRects: [lineRect(25, 274, 360, 16)] },
      { id: 2, range: { start: 3, end: 3 }, textRects: [lineRect(25, 300, 360, 16)] },
      { id: 3, range: { start: 4, end: 4 }, textRects: [lineRect(25, 326, 360, 16)] },
    ];
    expect(rectsOverlapSubstantially(sayItems[0]!.textRects[0]!, sayItems[1]!.textRects[0]!)).toBe(
      false,
    );

    const step2 = resolveSvgStepVisibility({ step: 2, stepItems: [], sayItems });
    expect(step2.sayStates.get(0)).toBe("dimmed");
    expect(step2.sayStates.get(1)).toBe("active");
    expect(step2.sayStates.get(2)).toBe("hidden");
    expect(step2.sayStates.get(3)).toBe("hidden");

    const step4 = resolveSvgStepVisibility({ step: 4, stepItems: [], sayItems });
    expect(step4.sayStates.get(0)).toBe("dimmed");
    expect(step4.sayStates.get(1)).toBe("dimmed");
    expect(step4.sayStates.get(2)).toBe("dimmed");
    expect(step4.sayStates.get(3)).toBe("active");
  });

  it("hides superseded open-ended data-step text when a later active step overlaps the same coordinates", () => {
    const statusBox = lineRect(540, 250, 68, 14);
    const outerHeader = lineRect(40, 60, 140, 16);
    const stepItems = [
      { id: 0, range: { start: 1, end: Number.POSITIVE_INFINITY }, textRects: [outerHeader] },
      { id: 1, range: { start: 3, end: Number.POSITIVE_INFINITY }, textRects: [statusBox] },
      { id: 2, range: { start: 4, end: Number.POSITIVE_INFINITY }, textRects: [statusBox] },
    ];

    const onStep3 = resolveSvgStepVisibility({ step: 3, stepItems, sayItems: [] });
    expect(onStep3.stepStates.get(0)).toBe("visible");
    expect(onStep3.stepStates.get(1)).toBe("visible");
    expect(onStep3.stepStates.get(2)).toBe("hidden");

    const onStep4 = resolveSvgStepVisibility({ step: 4, stepItems, sayItems: [] });
    expect(onStep4.stepStates.get(0)).toBe("visible");
    expect(onStep4.stepStates.get(1)).toBe("hidden");
    expect(onStep4.stepStates.get(2)).toBe("visible");
  });
});
