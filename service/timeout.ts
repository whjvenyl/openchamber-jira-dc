// Wall-clock budget helper for service operations. The host enforces its own
// request deadline, so the service must settle first and answer a clear timeout
// error instead of leaving the caller or loopback socket hanging.

export class OperationTimeoutError extends Error {
  constructor(message = 'The operation did not answer in time.') {
    super(message);
    this.name = 'OperationTimeoutError';
  }
}

export const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  message?: string,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new OperationTimeoutError(message)), Math.max(1, timeoutMs));
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};
