import {
  actualSetValueError, prescribedSetValueError,
  validSetRepetitions, validSetWeight, validSetRest, validSetRir, validSetRpe,
} from './workout-set-validation';

describe('Workout set numeric validation', () => {
  it('accepts inclusive database and business bounds', () => {
    expect(validSetWeight(0)).toBeTrue();
    expect(validSetWeight(9999.99)).toBeTrue();
    expect(validSetRepetitions(1)).toBeTrue();
    expect(validSetRepetitions(200)).toBeTrue();
    expect(validSetRest(3600)).toBeTrue();
    expect(validSetRir(0)).toBeTrue();
    expect(validSetRir(10)).toBeTrue();
    expect(validSetRpe(9.5)).toBeTrue();
  });

  it('rejects negative, fractional integer, overflowing and non-finite fields', () => {
    for (const weight of [-0.01, 9999.995, 10000, Infinity, NaN, 5.123])
      expect(validSetWeight(weight)).toBeFalse();
    for (const reps of [0, -1, 200.5, 201, Infinity, NaN])
      expect(validSetRepetitions(reps)).toBeFalse();
    for (const rest of [-1, 0.5, 3601, Infinity])
      expect(validSetRest(rest)).toBeFalse();
    for (const rir of [-1, 0.5, 11, Infinity])
      expect(validSetRir(rir)).toBeFalse();
    expect(validSetRpe(7.25)).toBeFalse();
  });

  it('keeps optional values clearable and provides field-specific translation keys', () => {
    expect(actualSetValueError({ actualRepetitions: null, actualWeightKg: null, rir: null, actualRpe: null })).toBeNull();
    expect(prescribedSetValueError({ targetRepetitions: 200, targetWeightKg: null, restSeconds: null })).toBeNull();
    expect(actualSetValueError({ actualRepetitions: 201, actualWeightKg: 20 })).toBe('workoutSetValidation.repetitions');
    expect(actualSetValueError({ actualRepetitions: 1, actualWeightKg: 10000 })).toBe('workoutSetValidation.weight');
    expect(actualSetValueError({ actualRepetitions: 1, actualWeightKg: 20, rir: 11 })).toBe('workoutSetValidation.rir');
    expect(prescribedSetValueError({ targetRepetitions: 20, targetWeightKg: 20, restSeconds: 3601 })).toBe('workoutSetValidation.rest');
  });
});
