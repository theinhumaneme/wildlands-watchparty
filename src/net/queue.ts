/** People waiting until there's room for them. They stop waiting when what they wait for isn't needed any more. */
export class Queue {
  private readonly waiting = new Set<() => void>();

  /** Resolves when it's worth looking again. */
  wait(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const go = () => {
        this.waiting.delete(go);
        signal.removeEventListener("abort", go);
        if (signal.aborted) {
          reject(signal.reason as Error);
        } else {
          resolve();
        }
      };
      this.waiting.add(go);
      signal.addEventListener("abort", go);
    });
  }

  wake(): void {
    [...this.waiting].forEach((go) => go());
  }
}
