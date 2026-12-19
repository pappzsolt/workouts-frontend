import { WORKOUT_PRESCRIPTION_LIMITS } from '../../../models/workout-prescription-limits';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NEVER, Observable, Subject, concat, finalize, of, takeUntil, tap, toArray } from 'rxjs';
import type { CoachWorkspaceService } from '../../../services/coach/coach-workspace.service';
import type { ClientSetValues } from '../../../models/coach-workspace.model';
import type { ClientDetailEffects } from './client-detail-effects';
import {
  type ClientWorkoutEntry, type EditableSet, type ExerciseSets,
  fillDownSets, isSetChanged, isSetInvalid, rebaseSet, restoreSet, setValues, toEditable,
} from './client-plan';

/** Owns editable sets, sequential saves, and confirmed exercise/workout totals. */
export class ClientSetEditor {
  private readonly workoutLoadsCancelled$ = new Subject<void>();
  private readonly saveRecoveryReads = new WeakMap<ExerciseSets, { cancel: Subject<void>; conflict: boolean }>();
  exerciseSets: ExerciseSets[] = [];
  saving = false;
  deleteSetId: number | null = null;
  setBusy = false;

  constructor(
    private readonly workspace: Pick<CoachWorkspaceService, 'getClientWorkoutSets' | 'addClientSet' | 'saveClientSet' | 'deleteClientSet'>,
    private readonly effects: ClientDetailEffects,
    private readonly selectedWorkout: () => ClientWorkoutEntry | null,
  ) {}

  reset(): void {
    this.clearWorkout();
    this.saving = false;
    this.setBusy = false;
  }

  clearWorkout(): void {
    this.workoutLoadsCancelled$.next();
    this.exerciseSets = [];
    this.deleteSetId = null;
  }

  loadWorkout(workout: ClientWorkoutEntry | null): void {
    this.clearWorkout();
    this.exerciseSets = (workout?.exercises ?? []).map(exercise => ({ exercise, sets: [], loading: true }));
    for (const entry of this.exerciseSets) this.loadSets(entry);
  }

  private loadSets(entry: ExerciseSets, keepEdits = false, saveRecovery?: Subject<void>): void {
    entry.loading = true;
    const previous = keepEdits ? entry.sets : [];
    this.workspace
      .getClientWorkoutSets(entry.exercise.userWorkoutExerciseId)
      .pipe(
        takeUntil(saveRecovery ?? NEVER),
        takeUntil(this.workoutLoadsCancelled$),
        takeUntil(this.effects.cancelled$),
        takeUntilDestroyed(this.effects.destroyRef),
        finalize(() => {
          entry.loading = false;
          if (saveRecovery) this.saveRecoveryReads.delete(entry);
        }),
      )
      .subscribe({
        next: (sets) => {
          entry.sets = [...sets]
            .sort((a, b) => a.setNumber - b.setNumber)
            .map((set) => {
              const edited = previous.find((row) => row.id === set.id);
              const latest = toEditable(set);
              return edited && this.isChanged(edited) ? rebaseSet(edited, latest) : latest;
            });
          // Use the server snapshot for totals while keeping unsaved input values intact.
          this.updateExerciseProgress(entry, sets);
          this.refreshWorkoutTotals();
        },
        error: (error) => {
          this.effects.showError(error, 'coachWorkspace.client.planLoadError');
        },
      });
  }

  // ----------------------------------------------------------
  // Sorozatok
  // ----------------------------------------------------------

  isChanged(row: EditableSet): boolean {
    return isSetChanged(row);
  }

  isInvalid(row: EditableSet): boolean {
    return isSetInvalid(row);
  }

  get changedRows(): EditableSet[] {
    return this.exerciseSets.flatMap((entry) => entry.sets.filter((row) => this.isChanged(row)));
  }

  get dirty(): boolean {
    return this.changedRows.length > 0;
  }

  completedCount(entry: ExerciseSets): number {
    return entry.sets.filter((row) => row.original.completed).length;
  }

  /** Az első sorozat cél értékei (ismétlés, súly, pihenő, tervezett RPE) a többi, nem teljesített sorozatra. */
  fillDown(entry: ExerciseSets): void {
    fillDownSets(entry);
  }

  addSet(entry: ExerciseSets): void {
    if (this.effects.workoutMutationPending() || entry.loading || !this.exerciseSets.includes(entry)) return;
    const last = entry.sets[entry.sets.length - 1];
    if (last && last.setNumber >= WORKOUT_PRESCRIPTION_LIMITS.maxSetNumber) {
      this.effects.showMessage('workoutSetValidation.setNumber', 'error');
      return;
    }
    const prefill = last ? this.values(last) : null;
    if (last && !prefill) {
      this.effects.showMessage('coachWorkspace.client.invalidSetValues', 'error');
      return;
    }
    this.setBusy = true;
    this.workspace
      .addClientSet(entry.exercise.userWorkoutExerciseId)
      .pipe(takeUntil(this.effects.cancelled$), takeUntilDestroyed(this.effects.destroyRef))
      .subscribe({
        next: (setId) => {
          // Creation has already committed even if the following prefill fails.
          if (setId) {
            entry.exercise.setsTotal += 1;
            entry.exercise.completed = false;
            this.refreshWorkoutTotals();
          }
          // Az új sorozat az előző sor cél értékeivel indul (utána szabadon módosítható).
          const save$: Observable<unknown> =
            prefill && setId
              ? this.workspace.saveClientSet(setId, {
                  ...prefill,
                  actualRepetitions: null,
                  actualWeightKg: null,
                  completed: false,
                  notes: null,
                })
              : of(null);
          save$.pipe(takeUntil(this.effects.cancelled$), takeUntilDestroyed(this.effects.destroyRef)).subscribe({
            next: () => {
              this.setBusy = false;
              this.loadSets(entry, true);
            },
            error: (error) => {
              this.setBusy = false;
              this.loadSets(entry, true);
              this.effects.showError(error, 'coachWorkspace.client.saveError');
            },
          });
        },
        error: (error) => {
          this.setBusy = false;
          this.effects.showError(error, 'coachWorkspace.client.addSetError');
        },
      });
  }

  askDeleteSet(row: EditableSet): void {
    if (!this.effects.workoutMutationPending()) this.deleteSetId = row.id;
  }

  cancelDeleteSet(): void {
    this.deleteSetId = null;
  }

  confirmDeleteSet(entry: ExerciseSets): void {
    const id = this.deleteSetId;
    if (id === null || this.effects.workoutMutationPending() || entry.loading ||
        !this.exerciseSets.includes(entry) || !entry.sets.some(row => row.id === id)) return;
    this.setBusy = true;
    this.workspace
      .deleteClientSet(id)
      .pipe(takeUntil(this.effects.cancelled$), takeUntilDestroyed(this.effects.destroyRef))
      .subscribe({
        next: () => {
          this.setBusy = false;
          this.deleteSetId = null;
          entry.sets = entry.sets.filter((row) => row.id !== id);
          this.updateExerciseProgress(entry);
          this.refreshWorkoutTotals();
          this.effects.showMessage('coachWorkspace.client.setDeleted', 'success');
          this.loadSets(entry, true);
        },
        error: (error) => {
          this.setBusy = false;
          this.deleteSetId = null;
          this.effects.showError(error, 'coachWorkspace.client.deleteSetError');
        },
      });
  }

  saveSets(after?: () => void): void {
    if (this.effects.workoutMutationPending()) return;
    const changedEntries = this.exerciseSets.filter(entry => entry.sets.some(row => this.isChanged(row)));
    if (changedEntries.some(entry => entry.loading && this.saveRecoveryReads.get(entry)?.conflict !== false)) return;
    const changed = this.changedRows;
    if (changed.length === 0) {
      after?.();
      return;
    }
    if (changed.some(row => row.conflicts?.length)) {
      this.effects.showMessage('coachWorkspace.client.setConflict', 'error');
      return;
    }
    if (changed.some((row) => this.isInvalid(row))) {
      this.effects.showMessage('coachWorkspace.client.invalidSetValues', 'error');
      return;
    }
    // Snapshot the payload: edits made while the request is pending must remain dirty.
    const saves = changed.map((row) => ({ row, values: this.values(row)!, expected: { ...row.original } }));
    // A manual retry keeps its original expected values and supersedes an older recovery read.
    for (const entry of changedEntries) this.saveRecoveryReads.get(entry)?.cancel.next();
    this.saving = true;
    concat(...saves.map(({ row, values, expected }) => this.workspace.saveClientSet(row.id, values, expected).pipe(
      // Each request commits independently. Preserve edits made while it was pending;
      // a later failure must not cause an already confirmed row to be sent again.
      tap(() => {
        row.original = { ...values };
        const entry = this.exerciseSets.find(entry => entry.sets.includes(row));
        if (entry) this.updateExerciseProgress(entry);
        this.refreshWorkoutTotals();
      }),
    )))
      .pipe(toArray(), takeUntil(this.effects.cancelled$), takeUntilDestroyed(this.effects.destroyRef))
      .subscribe({
        next: () => {
          this.saving = false;
          this.effects.showMessage('coachWorkspace.client.saved', 'success');
          if (!this.dirty) after?.();
        },
        error: (error) => {
          this.saving = false;
          this.effects.showError(error, 'coachWorkspace.client.saveError');
          for (const entry of changedEntries) {
            const recovery = new Subject<void>();
            this.saveRecoveryReads.set(entry, { cancel: recovery, conflict: error?.status === 409 });
            this.loadSets(entry, true, recovery);
          }
        },
      });
  }

  discardChanges(): void {
    for (const entry of this.exerciseSets) entry.sets.forEach(restoreSet);
  }

  private updateExerciseProgress(
    entry: ExerciseSets,
    confirmed: readonly { completed: boolean }[] = entry.sets.map(row => row.original),
  ): void {
    entry.exercise.setsTotal = confirmed.length;
    entry.exercise.setsCompleted = confirmed.filter(set => set.completed).length;
    entry.exercise.completed = confirmed.length > 0 && entry.exercise.setsCompleted === confirmed.length;
  }

  private refreshWorkoutTotals(): void {
    const workout = this.selectedWorkout();
    if (!workout) return;
    workout.setsTotal = workout.exercises.reduce((sum, e) => sum + e.setsTotal, 0);
    workout.setsCompleted = workout.exercises.reduce((sum, e) => sum + e.setsCompleted, 0);
    workout.completed = workout.exercises.length > 0 && workout.exercises.every(exercise => exercise.completed);
  }

  /** A sor értékei mentésre kész formában; érvénytelen értéknél null. */
  values(row: EditableSet): ClientSetValues | null {
    return setValues(row);
  }
}
