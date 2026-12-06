const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A simple retry (a replacement for p-retry with no dependencies).
 * Total attempts = retries + 1. Calls onFailedAttempt after every failure.
 */
export async function retry(fn, { retries = 3, delayMs = 0, onFailedAttempt } = {}) {
  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      return await fn(attempt);
    } catch (error) {
      const retriesLeft = retries - (attempt - 1) - 1;
      error.attemptNumber = attempt;
      error.retriesLeft = retriesLeft;
      if (onFailedAttempt) onFailedAttempt(error);
      if (error.noRetry || retriesLeft < 0) throw error; // Batch 2: noRetry = an error that retrying cannot help (such as a wrong key)
      if (delayMs > 0) await sleep(delayMs * attempt);
    }
  }
}
