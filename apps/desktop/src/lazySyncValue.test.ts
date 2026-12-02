import { expect, it, vi } from "vite-plus/test";
import { createLazySyncCache } from "./lazySyncValue.ts";

it("reads lazily once and returns the cached value afterwards", () => {
  const read = vi.fn(() => ({ label: "天枢" }));
  const get = createLazySyncCache(read);
  expect(read).not.toHaveBeenCalled();

  const first = get();
  const second = get();
  expect(first).toEqual({ label: "天枢" });
  expect(second).toBe(first);
  expect(read).toHaveBeenCalledOnce();
});

it("caches undefined/null when shouldCache accepts it, and retries when shouldCache rejects transient null", () => {
  let calls = 0;
  const read = vi.fn<() => boolean | null>(() => (++calls < 3 ? null : false));
  const get = createLazySyncCache(read, (value) => value !== null);

  expect(get()).toBeNull();
  expect(get()).toBeNull();
  expect(get()).toBe(false);
  expect(get()).toBe(false);
  expect(read).toHaveBeenCalledTimes(3);
});
