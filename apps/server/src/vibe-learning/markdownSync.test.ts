import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { syncVibeLearningMarkdownDirectory } from "./markdownSync.ts";

describe("syncVibeLearningMarkdownDirectory", () => {
  it.live("writes Obsidian-compatible wikilinked concepts and _index.md", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();

      const result = yield* syncVibeLearningMarkdownDirectory({
        directory: dir,
        nodes: [
          {
            id: "n1",
            title: "事件驱动架构",
            aliases: ["EDA"],
            domain: "软件架构",
            summary: "通过不可变事件串联异步模块。",
            keyPoints: ["命令只产出事件，不直接触发 I/O"],
            pitfalls: ["把副作用塞进决策事务"],
            mastery: "mastered",
            featuredBlock: {
              t: "view",
              kind: "draw",
              title: "事件流",
              svg: '<svg viewBox="0 0 100 50"><rect/></svg>',
            },
            sources: [
              {
                sessionId: "s1",
                sourceKind: "thread",
                sourceId: "t1",
                sourceTitle: "架构评审",
                addedAt: "2026-12-09T00:00:00.000Z",
              },
            ],
            reviewCount: 1,
            createdAt: "2026-12-09T00:00:00.000Z",
            updatedAt: "2026-12-09T00:00:00.000Z",
          },
          {
            id: "n2",
            title: "Outbox 模式",
            aliases: [],
            domain: "软件架构",
            summary: "保证消息与状态原子提交。",
            keyPoints: [],
            pitfalls: [],
            mastery: "introduced",
            sources: [],
            reviewCount: 0,
            createdAt: "2026-12-09T00:00:00.000Z",
            updatedAt: "2026-12-09T00:00:00.000Z",
          },
        ],
        edges: [
          {
            id: "e1",
            fromId: "n1",
            toId: "n2",
            kind: "extends",
            reason: "用于保证事件不丢",
            createdAt: "2026-12-09T00:00:00.000Z",
          },
        ],
        syntheses: [],
      });

      expect(result.writtenFiles).toBe(3);
      const conceptMd = yield* fs.readFileString(path.join(dir, "concepts", "事件驱动架构.md"));
      expect(conceptMd).toContain("[[Outbox 模式]]");
      expect(conceptMd).toContain("费曼通过");
      const indexMd = yield* fs.readFileString(path.join(dir, "_index.md"));
      expect(indexMd).toContain("## 软件架构");
      expect(indexMd).toContain("[[事件驱动架构]]");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
