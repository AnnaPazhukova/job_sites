export type QueuedUpdate<T> = T | ((previous: T) => T);

interface Options<T> {
  ready: () => Promise<void>;
  getConfirmed: () => T;
  setConfirmed: (value: T) => void;
  write: (value: T) => Promise<void>;
  refetch?: () => Promise<T>;
  isConflict: (error: unknown) => boolean;
}

// Recompute each operation from the last successful write, not the snapshot
// captured when the user clicked. This also keeps local writes from racing
// each other for the same optimistic-concurrency token.
export function createPersistenceQueue<T>(options: Options<T>) {
  let tail = Promise.resolve();
  return (update: QueuedUpdate<T>): Promise<T> => {
    const operation = tail.then(async () => {
      await options.ready();
      for (let attempt = 0; ; attempt++) {
        const value = typeof update === "function"
          ? (update as (previous: T) => T)(options.getConfirmed())
          : update;
        try {
          await options.write(value);
          options.setConfirmed(value);
          return value;
        } catch (error) {
          // A full replacement cannot be safely rebased. Functional edits
          // can be reapplied to fresh server data after a concurrent edit.
          if (typeof update !== "function" || !options.refetch || !options.isConflict(error) || attempt >= 3) throw error;
          options.setConfirmed(await options.refetch());
        }
      }
    });
    // One rejected save must not permanently block later saves.
    tail = operation.then(() => {}, () => {});
    return operation;
  };
}
