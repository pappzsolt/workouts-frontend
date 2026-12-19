/** Shared workout bounds, aligned with the backend across all editors. */
export const WORKOUT_PRESCRIPTION_LIMITS = {
  maxSets: 20,
  maxRepetitions: 200,
  maxRestSeconds: 3600,
  maxWeightKg: 9999.99,
  maxRir: 10,
  maxSetNumber: 2147483647,
} as const;
