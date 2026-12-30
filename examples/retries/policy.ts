export function readPolicy(limit?: string) {
  const maxAttempts = Number(limit ?? "5");
  const delayMs = (attempt: number) =>
    Math.min(100 * 2 ** (attempt - 1), 2000);

  return { maxAttempts, delayMs };
}
