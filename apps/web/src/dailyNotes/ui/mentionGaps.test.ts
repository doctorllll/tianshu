import { describe, expect, it } from "vite-plus/test";

import { todayMentionGaps } from "./MentionChip";

// A mention occupies one character of the node text; "￼" stands in for it here.
const M = "￼";

describe("todayMentionGaps", () => {
  it("adds no gap beside a space, punctuation or the text edge", () => {
    expect(todayMentionGaps(`${M}`, 0)).toEqual({ before: false, after: false });
    expect(todayMentionGaps(`test ${M} should`, 5)).toEqual({ before: false, after: false });
    expect(todayMentionGaps(`flag${M},`, 4)).toEqual({ before: true, after: false });
    expect(todayMentionGaps(`（${M}）`, 1)).toEqual({ before: false, after: false });
  });

  it("adds a gap against letters, CJK text and other mentions", () => {
    expect(todayMentionGaps(`看${M}这个`, 1)).toEqual({ before: true, after: true });
    expect(todayMentionGaps(`${M}${M}`, 0)).toEqual({ before: false, after: true });
    expect(todayMentionGaps(`${M}${M}`, 1)).toEqual({ before: true, after: false });
    expect(todayMentionGaps(`ab${M}cd`, 2)).toEqual({ before: true, after: true });
  });
});
