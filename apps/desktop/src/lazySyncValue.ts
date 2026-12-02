export function createLazySyncCache<T>(
  read: () => T,
  shouldCache: (value: T) => boolean = () => true,
) {
  let hasValue = false;
  let cached: T;
  return (): T => {
    if (hasValue) return cached;
    const value = read();
    if (shouldCache(value)) {
      cached = value;
      hasValue = true;
    }
    return value;
  };
}
