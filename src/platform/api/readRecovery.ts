// Automatic recovery is limited to reads that failed at the network or server.
export const readRetryDelay = 4_000;
export const readRecoveryWindow = 60_000;

export function isTransientReadFailure(reason: unknown): boolean {
  return !!reason && typeof reason === "object" && "status" in reason &&
    typeof reason.status === "number" && [0, 500, 502, 503, 504, 520, 521, 522, 523, 524].includes(reason.status);
}
