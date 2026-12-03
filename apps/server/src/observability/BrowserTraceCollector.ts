import {
  shouldPersistTraceRecord,
  type TraceRecord,
  type TraceSink,
} from "@t3tools/shared/observability";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class BrowserTraceCollector extends Context.Service<
  BrowserTraceCollector,
  {
    readonly record: (records: ReadonlyArray<TraceRecord>) => Effect.Effect<void>;
  }
>()("t3/observability/BrowserTraceCollector") {}

export interface BrowserTraceCollectorOptions {
  /** Minimum span duration (ms) to persist when non-error and without events. Defaults to 0 (all spans). */
  readonly minDurationMs?: number;
}

/** @public */
export const make = (
  sink: TraceSink,
  options?: BrowserTraceCollectorOptions,
): BrowserTraceCollector["Service"] => {
  const minDurationMs = Math.max(0, options?.minDurationMs ?? 0);
  return BrowserTraceCollector.of({
    record: Effect.fn("BrowserTraceCollector.record")(function (records) {
      return Effect.sync(() => {
        for (const record of records) {
          if (shouldPersistTraceRecord(record, minDurationMs)) {
            sink.push(record);
          }
        }
      });
    }),
  });
};

export const layer = (sink: TraceSink, options?: BrowserTraceCollectorOptions) =>
  Layer.succeed(BrowserTraceCollector, make(sink, options));
