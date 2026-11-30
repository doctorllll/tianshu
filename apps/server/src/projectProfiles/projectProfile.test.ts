import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  folderNameOf,
  isShortName,
  namingPrompt,
  parseShortNames,
  profileMeta,
  projectDocs,
} from "./projectProfile.ts";

describe("isShortName", () => {
  it("accepts the strictest registry's names", () => {
    for (const name of ["a", "book-club-240315", "p-240315-2024", "x".repeat(32)]) {
      assert.isTrue(isShortName(name), name);
    }
  });
  it("rejects what such a registry refuses", () => {
    for (const name of [
      "",
      "1abc",
      "Abc",
      "a_b",
      "a--b",
      "a-",
      "-a",
      "x".repeat(33),
      "中文",
      "a b",
      42,
      null,
    ]) {
      assert.isFalse(isShortName(name), String(name));
    }
  });
});

describe("projectDocs", () => {
  it("lists known documents first, in reading order, then other notes", () => {
    assert.deepStrictEqual(
      projectDocs(["notes.md", "README.md", "src", "brief.md", "CLAUDE.md", "a.md", "x.txt"]),
      ["CLAUDE.md", "brief.md", "README.md", "a.md", "notes.md"],
    );
  });
  it("skips hidden files, odd names and caps the list", () => {
    const many = Array.from({ length: 20 }, (_, index) => `n${String(index).padStart(2, "0")}.md`);
    assert.strictEqual(projectDocs(many).length, 8);
    assert.deepStrictEqual(projectDocs([".hidden.md", "a\nb.md", `${"x".repeat(90)}.md`]), []);
  });
});

describe("folderNameOf", () => {
  it("takes the last path segment", () => {
    assert.strictEqual(folderNameOf("/Users/x/work/240315-读书会"), "240315-读书会");
    assert.strictEqual(folderNameOf("/Users/x/work/proj/"), "proj");
    assert.strictEqual(folderNameOf("C:\\work\\proj"), "proj");
  });
});

describe("namingPrompt", () => {
  it("carries the folder name only, as JSON data", () => {
    const prompt = namingPrompt('a "quoted"\nname');
    assert.include(prompt, JSON.stringify({ folder: 'a "quoted"\nname' }));
    assert.notInclude(prompt, "/Users");
  });
});

describe("parseShortNames", () => {
  it.effect("keeps valid unique names, at most three, from a fenced reply too", () =>
    Effect.gen(function* () {
      const names = yield* parseShortNames(
        'Sure:\n```json\n{"names":["book-club","Bad Name","book-club","travel-log","p2","extra",7]}\n```',
      );
      assert.deepStrictEqual(names, ["book-club", "travel-log", "p2"]);
    }),
  );
  it.effect("returns nothing for a reply it cannot read", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* parseShortNames("no json here"), []);
      assert.deepStrictEqual(yield* parseShortNames('{"names":"x"}'), []);
      assert.deepStrictEqual(yield* parseShortNames(""), []);
    }),
  );
});

describe("profileMeta", () => {
  it("nests the profile under the key agents ask for", () => {
    assert.deepStrictEqual(
      profileMeta({ displayName: "240315-读书会", shortNames: ["book-club"], docs: ["BRIEF.md"] }),
      {
        tianshu: {
          projectProfile: {
            displayName: "240315-读书会",
            shortNames: ["book-club"],
            docs: ["BRIEF.md"],
          },
        },
      },
    );
  });
});
