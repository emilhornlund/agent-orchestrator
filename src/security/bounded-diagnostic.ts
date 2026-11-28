import { redactSecrets } from "./redact-secrets.js";

export const MAX_EXTERNAL_DIAGNOSTIC_LENGTH = 2_000;
export const EXTERNAL_DIAGNOSTIC_TRUNCATION_MARKER = "... [truncated]";

/** A fresh execution artifact is evidence of the same unresolved failure, not
 * a new notification event. Keep semantic text/head identities intact. */
export function diagnosticEventIdentityText(value: string): string {
  return value
    .replace(
      /process-executions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//giu,
      "process-executions/<execution>/",
    )
    .replace(/\s+/gu, " ")
    .trim();
}

/** Redacts external text before applying the shared concise-diagnostic bound. */
export function presentExternalDiagnostic(
  value: string,
  secretValues: readonly (string | undefined)[] = [],
  maximumLength = MAX_EXTERNAL_DIAGNOSTIC_LENGTH,
): string {
  if (!Number.isSafeInteger(maximumLength) || maximumLength < 1) {
    throw new Error("External diagnostic maximum length must be positive");
  }
  const redacted = redactSecrets(value, secretValues);

  if (redacted.length <= maximumLength) {
    return redacted;
  }

  const contentLength = Math.max(0, maximumLength - EXTERNAL_DIAGNOSTIC_TRUNCATION_MARKER.length);

  return `${redacted.slice(0, contentLength)}${EXTERNAL_DIAGNOSTIC_TRUNCATION_MARKER}`.slice(
    0,
    maximumLength,
  );
}

/** Failed quality commands often report the failing assertions after verbose setup output. */
export function presentFailedCommandDiagnostic(
  output: string | undefined,
  errorOutput: string | undefined,
  secretValues: readonly (string | undefined)[] = [],
): string {
  const stdout = redactSecrets(output ?? "", secretValues);
  const stderr = redactSecrets(errorOutput ?? "", secretValues);
  const limit = MAX_EXTERNAL_DIAGNOSTIC_LENGTH;

  function tail(value: string, budget: number): string {
    if (value.length <= budget) return value;
    const marker = `${EXTERNAL_DIAGNOSTIC_TRUNCATION_MARKER}\n`;
    return marker + value.slice(-(budget - marker.length));
  }

  if (stdout.length === 0) return tail(stderr, limit);
  if (stderr.length === 0) return tail(stdout, limit);

  // Reserve space for both stream tails and let a short stream lend its unused budget.
  const combinedLimit = limit - 1;
  const stdoutBudget = combinedLimit - Math.min(stderr.length, Math.floor(combinedLimit / 2));
  const stderrBudget = combinedLimit - Math.min(stdout.length, stdoutBudget);
  return `${tail(stdout, stdoutBudget)}\n${tail(stderr, stderrBudget)}`;
}
