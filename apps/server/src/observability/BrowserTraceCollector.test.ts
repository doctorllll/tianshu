import { assert, it } from "@effect/vitest";
import type { OtlpTraceRecord, TraceRecord } from "@t3tools/shared/observability";
import * as Effect from "effect/Effect";

import * as BrowserTraceCollector from "./BrowserTraceCollector.ts";

const makeRecord = (overrides: Partial<OtlpTraceRecord>): OtlpTraceRecord => ({
  type: "otlp-span",
  name: "span",
  kind: "internal",
  traceId: "trace-1",
  spanId: "span-1",
  sampled: true,
  startTimeUnixNano: "0",
  endTimeUnixNano: "1000000",
  durationMs: 1,
  attributes: {},
  resourceAttributes: {},
  scope: { attributes: {} },
  events: [],
  links: [],
  status: { code: "0" },
  ...overrides,
});

const makeRecordingSink = () => {
  const pushed: Array<TraceRecord> = [];
  return {
    pushed,
    sink: {
      filePath: "unused",
      push: (record: TraceRecord) => {
        pushed.push(record);
      },
      flush: Effect.void,
      flushSync: () => {},
      close: () => Effect.void,
    },
  };
};

it.effect("forwards all browser spans by default when minDurationMs is omitted or zero", () =>
  Effect.gen(function* () {
    const { pushed, sink } = makeRecordingSink();
    const collector = BrowserTraceCollector.make(sink);
    const fast = makeRecord({ name: "fast-ui", durationMs: 0.2 });
    yield* collector.record([fast]);
    assert.deepStrictEqual(
      pushed.map((record) => record.name),
      ["fast-ui"],
    );
  }),
);

it.effect("filters fast non-error browser spans when minDurationMs is positive", () =>
  Effect.gen(function* () {
    const { pushed, sink } = makeRecordingSink();
    const collector = BrowserTraceCollector.make(sink, { minDurationMs: 50 });
    yield* collector.record([
      makeRecord({ name: "fast-noise", durationMs: 0 }),
      makeRecord({ name: "slow-ui", durationMs: 55 }),
      makeRecord({ name: "fast-error", durationMs: 1, status: { code: "2" } }),
      makeRecord({
        name: "fast-with-event",
        durationMs: 2,
        events: [{ name: "warn", timeUnixNano: "1", attributes: {} }],
      }),
    ]);
    assert.deepStrictEqual(
      pushed.map((record) => record.name),
      ["slow-ui", "fast-error", "fast-with-event"],
    );
  }),
);
