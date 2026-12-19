import { WORKOUT_PRESCRIPTION_LIMITS as limits } from './workout-prescription-limits';

const integerInRange = (value: number, min: number, max: number): boolean =>
  Number.isInteger(value) && value >= min && value <= max;

export const validSetRepetitions = (value: number): boolean =>
  integerInRange(value, 1, limits.maxRepetitions);

export const validSetRest = (value: number): boolean =>
  integerInRange(value, 0, limits.maxRestSeconds);

export const validSetRir = (value: number): boolean =>
  integerInRange(value, 0, limits.maxRir);

export const validSetWeight = (value: number): boolean =>
  Number.isFinite(value) && value >= 0 && value <= limits.maxWeightKg &&
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;

export const validSetRpe = (value: number): boolean =>
  Number.isFinite(value) && value >= 0 && value <= 10 && Number.isInteger(value * 2);

interface ActualSetValues {
  actualRepetitions: number | null;
  actualWeightKg: number | null;
  actualRpe?: number | null;
  rir?: number | null;
}

/** Return a localized message key; optional values remain nullable. */
export function actualSetValueError(values: ActualSetValues): string | null {
  if (values.actualRepetitions != null && !validSetRepetitions(values.actualRepetitions))
    return 'workoutSetValidation.repetitions';
  if (values.actualWeightKg != null && !validSetWeight(values.actualWeightKg))
    return 'workoutSetValidation.weight';
  if (values.actualRpe != null && !validSetRpe(values.actualRpe))
    return 'workoutSetValidation.rpe';
  if (values.rir != null && !validSetRir(values.rir))
    return 'workoutSetValidation.rir';
  return null;
}

interface PrescribedSetValues {
  targetRepetitions: number;
  targetWeightKg: number | null;
  restSeconds: number | null;
  targetRpe?: number | null;
}

export function prescribedSetValueError(values: PrescribedSetValues): string | null {
  if (!validSetRepetitions(values.targetRepetitions)) return 'workoutSetValidation.repetitions';
  if (values.targetWeightKg != null && !validSetWeight(values.targetWeightKg))
    return 'workoutSetValidation.weight';
  if (values.restSeconds != null && !validSetRest(values.restSeconds))
    return 'workoutSetValidation.rest';
  if (values.targetRpe != null && !validSetRpe(values.targetRpe))
    return 'workoutSetValidation.rpe';
  return null;
}
