import { WORKOUT_PRESCRIPTION_LIMITS } from '../../../../../models/workout-prescription-limits';
import { actualSetValueError } from '../../../../../models/workout-set-validation';
import { createInputValidationGuard } from '../../../../shared/components/form-controls/app-input.directive';
import { errorMessage, responseMessage } from '../../../../../models/backend-dto/common/api-response-message';
import type { ApiResponse } from '../../../../../models/backend-dto/common/api-response';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import { EMPTY, Subject, catchError, combineLatest, distinctUntilChanged, map, switchMap, takeUntil } from 'rxjs';

import { UserExerciseDetailService } from '../../../../../services/user/user-exercises-detail/user-exercises-detail.service';
import { AuthService } from '../../../../../services/auth/auth.service';
import { SidePaginationComponent } from '../../../../../components/shared/components/side-pagination/side-pagination.component';
import { LanguageService } from '../../../../../services/shared/language.service';

import {
  UserWorkoutDetailDto,
  UserWorkoutExerciseSetDto,
} from '../../../../../models/user-workout-exercise-detail.dto';

import { ExerciseSetSaves, ExerciseSetSaveStore } from './exercise-set-saves';
import { PreviousExercisePerformanceComponent } from './previous-exercise-performance.component';
import { SetRestTimerComponent } from './set-rest-timer.component';

import { AppInputDirective } from '../../../../shared/components/form-controls/app-input.directive';
import { AppTextareaDirective } from '../../../../shared/components/form-controls/app-textarea.directive';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { MessageComponent } from '../../../../shared/components/message/message.component';
import { AppButtonComponent } from '../../../../shared/components/app-button/app-button.component';
import { AppCardComponent } from '../../../../shared/components/app-card/app-card.component';
import { FormFieldComponent } from '../../../../shared/components/form-field/form-field.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { exerciseImageSources, markExerciseImageBroken } from '../../../../../constants/exercise-images';

@Component({
  selector: 'app-user-exercise-detail',
  standalone: true,
  imports: [
    AppInputDirective,
    AppTextareaDirective,
    CommonModule,
    FormsModule,
    TranslatePipe,
    MessageComponent,
    AppButtonComponent,
    AppCardComponent,
    FormFieldComponent,
    AppIconComponent,
    SidePaginationComponent,
    SetRestTimerComponent,
    PreviousExercisePerformanceComponent,
  ],
  templateUrl: './user-exercises-detail.component.html',
})
export class UserExerciseDetailComponent implements OnInit, OnDestroy {
  readonly limits = WORKOUT_PRESCRIPTION_LIMITS;
  private readonly validateInputs = createInputValidationGuard();

  private readonly destroy$ = new Subject<void>();
  private readonly router = inject(Router, { optional: true });
  private exercisePendingAdvance?: UserWorkoutDetailDto['exercises'][number];
  private destroyed = false;

  workout?: UserWorkoutDetailDto;

  workoutExercise?: UserWorkoutDetailDto['exercises'][number];

  workoutId!: number;
  programId!: number;
  userWorkoutId!: number;
  programWorkoutId?: number;
  private currentExerciseId!: number;
  currentSetIndex = 0;
  restTimerSetId: number | null = null;
  restTimerRevision = 0;
  message = '';
  messageType: 'success' | 'error' | 'info' | '' = '';
  messageParams: Record<string, unknown> = {};

  private readonly setSaves: ExerciseSetSaves;

  constructor(
    private route: ActivatedRoute,
    private exercisesService: UserExerciseDetailService,
    private languageService: LanguageService,
  ) {
    const auth = inject(AuthService);
    const sessionVersion = auth.getSessionVersion();
    const session = inject(ExerciseSetSaveStore).forSession(sessionVersion);
    this.setSaves = new ExerciseSetSaves(this.exercisesService, {
      context: () => ({ userWorkoutId: this.userWorkoutId, programId: this.programId,
        workoutId: this.workoutId, workoutExercise: this.workoutExercise }),
      validateInputs: selector => this.validateInputs(selector),
      clearMessage: () => { this.message = ''; this.messageParams = {}; this.messageType = ''; },
      showSuccess: (message, params) => { this.message = message; this.messageParams = params; this.messageType = 'success'; },
      showError: message => { this.message = message; this.messageType = 'error'; },
      selectLastCompletedTimer: setId => this.selectLastCompletedTimer(setId),
      updateExerciseDone: () => this.updateExerciseDone(),
      isDestroyed: () => this.destroyed,
      onSettled: () => this.advanceToNextExercise(),
    }, session, () => auth.getSessionVersion() === sessionVersion);
  }

  ngOnInit(): void {
    combineLatest([this.route.paramMap, this.route.queryParamMap, this.languageService.language$])
      .pipe(
        map(([params, query, language]) => ({
          workoutId: Number(params.get('workoutId')),
          exerciseId: Number(params.get('exerciseId')),
          programId: Number(query.get('programId')),
          userWorkoutId: Number(query.get('userWorkoutId')),
          programWorkoutId: Number(query.get('programWorkoutId')),
          language,
        })),
        distinctUntilChanged((previous, current) => JSON.stringify(previous) === JSON.stringify(current)),
        switchMap(context => {
          this.workoutId = context.workoutId;
          this.programId = context.programId;
          this.userWorkoutId = context.userWorkoutId;
          this.programWorkoutId = Number.isInteger(context.programWorkoutId) && context.programWorkoutId > 0
            ? context.programWorkoutId : undefined;
          this.currentExerciseId = context.exerciseId;
          this.currentSetIndex = 0;
          this.restTimerSetId = null;
          this.restTimerRevision++;
          this.workout = undefined;
          this.workoutExercise = undefined;
          this.exercisePendingAdvance = undefined;
          this.message = '';
          this.messageParams = {};
          this.messageType = '';
          if (![context.workoutId, context.exerciseId, context.programId, context.userWorkoutId]
              .every(id => Number.isInteger(id) && id > 0)) {
            this.message = 'userExerciseDetail.loadError';
            this.messageType = 'error';
            return EMPTY;
          }
          return this.setSaves.waitForOccurrence(context.userWorkoutId).pipe(
            switchMap(() => this.exercisesService.getWorkoutExercises(context.userWorkoutId, context.language)),
            map(response => ({ response, exerciseId: context.exerciseId })),
            catchError(error => {
              this.message = errorMessage(error, 'userExerciseDetail.loadError');
              this.messageType = 'error';
              return EMPTY;
            }),
          );
        }),
        takeUntil(this.destroy$),
      ).subscribe(({ response, exerciseId }) => this.applyExerciseDetailResponse(response, exerciseId));
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.destroy$.next();
    this.destroy$.complete();
  }

  get currentSet(): UserWorkoutExerciseSetDto | undefined {
    return this.workoutExercise?.userWorkoutExerciseSets?.[this.currentSetIndex];
  }

  get prescribedSetCount(): number {
    return this.workoutExercise?.userWorkoutExerciseSets?.length ?? 0;
  }

  get prescribedTotalRepetitions(): number | null {
    const sets = this.workoutExercise?.userWorkoutExerciseSets ?? [];
    if (!sets.length || sets.some(set => set.targetRepetitions == null)) return null;
    return sets.reduce((total, set) => total + Number(set.targetRepetitions), 0);
  }

  get prescribedRepetitions(): string {
    const repetitions = this.workoutExercise?.userWorkoutExerciseSets
      ?.map(set => set.targetRepetitions ?? '-');
    if (!repetitions?.length) return '-';
    return repetitions.every(value => value === repetitions[0])
      ? String(repetitions[0])
      : repetitions.join(' / ');
  }

  get hasNextSet(): boolean {
    return (
      !!this.workoutExercise?.userWorkoutExerciseSets?.length &&
      this.currentSetIndex < this.workoutExercise.userWorkoutExerciseSets.length - 1
    );
  }

  /**
   * Workout és exercise adatainak betöltése.
   */
  private applyExerciseDetailResponse(
    response: ApiResponse<UserWorkoutDetailDto>,
    exerciseId: number,
  ): void {
    if (!response.success) {
      this.workout = undefined; this.workoutExercise = undefined;
      this.message = responseMessage([response], 'userExerciseDetail.loadError'); this.messageType = 'error'; return;
    }
    this.message = responseMessage([response], ''); this.messageType = 'info';
    this.workoutExercise = undefined;
    const workout = response.data;

    this.workout = workout ?? undefined;

    if (!workout?.exercises || workout.exercises.length === 0) {
      this.message = 'userExerciseDetail.noExercise';
      this.messageType = 'info';
      return;
    }

    const found = workout.exercises.find((we) => we.exercise.id === exerciseId);

    if (!found) {
      this.message = 'userExerciseDetail.noExercise';
      this.messageType = 'info';
      return;
    }

    this.workoutExercise = found;
    this.setSaves.restoreFailedEdits(this.userWorkoutId, found);
    const setCount = found.userWorkoutExerciseSets?.length || 0;
    this.currentSetIndex = setCount > 0 ? Math.min(this.currentSetIndex, setCount - 1) : 0;
    this.updateExerciseDone();
    this.selectLastCompletedTimer();
  }

  onRestFinished(setId: number): void {
    // Never override a manual navigation. Only advance if the user is still
    // viewing the completed set whose timer has just expired.
    if (this.restTimerSetId !== setId) return;
    const current = this.currentSet;
    if (!current || current.id !== setId || current.completed !== true) return;
    if (this.hasNextSet) this.goToSet(this.currentSetIndex + 1, false);
  }

  private selectLastCompletedTimer(preferredSetId?: number): void {
    const sets = this.workoutExercise?.userWorkoutExerciseSets ?? [];
    // Immediately after a successful save, the edited set is authoritative.
    // On page reload use the persisted completion timestamp, NOT set order.
    const preferred = preferredSetId == null ? undefined
      : sets.find(set => set.id === preferredSetId && set.completed === true);
    const completed = sets.filter(set => set.completed === true && set.id != null);
    const last = preferred ?? completed.reduce<UserWorkoutExerciseSetDto | undefined>((latest, set) => {
      const timestamp = set.completedAt ? Date.parse(set.completedAt) : NaN;
      const previous = latest?.completedAt ? Date.parse(latest.completedAt) : NaN;
      if (!Number.isFinite(timestamp)) return latest;
      return !Number.isFinite(previous) || timestamp > previous ? set : latest;
    }, undefined);
    this.restTimerSetId = last?.id ?? null;
    this.restTimerRevision++;
  }

  /**
   * Egy set completed állapotának módosítása.
   */
  onSetCompletedChange(set: UserWorkoutExerciseSetDto, event: Event): void {
    const input = event.target as HTMLInputElement;
    this.updateSetCompleted(set, input.checked);
  }

  /**
   * Egy konkrét set completed állapotának
   * és aktuális adatainak frissítése a backendben.
   */
  updateSetCompleted(set: UserWorkoutExerciseSetDto, completed: boolean): void {
    if (completed && set.completed !== true && this.workout?.completed !== true) {
      this.exercisePendingAdvance = this.workoutExercise;
    }
    this.setSaves.createRequest(set, true, completed).pipe(takeUntil(this.destroy$)).subscribe({
      error: () => { /* The shared save reports the failure. */ },
    });
  }

  /**
   * Az exercise akkor completed,
   * ha az összes saját set completed = true.
   */
  updateExerciseDone(): void {
    if (!this.workoutExercise) {
      return;
    }

    const sets: UserWorkoutExerciseSetDto[] = this.workoutExercise.userWorkoutExerciseSets;

    if (!sets || sets.length === 0) {
      this.workoutExercise.done = false;
      this.updateWorkoutDone();
      return;
    }

    this.workoutExercise.done = sets.every(
      (set: UserWorkoutExerciseSetDto) => set.completed === true,
    );

    this.updateWorkoutDone();
  }

  /**
   * A workout akkor completed,
   * ha az összes exercise completed.
   *
   * A tényleges workout completed állapotot
   * a backend kezeli és a USER_WORKOUTS táblában
   * tárolja.
   *
   * Ez a metódus csak a jelenlegi frontend
   * állapotot számolja újra.
   */
  updateWorkoutDone(): void {
    if (!this.workout) {
      return;
    }

    if (!this.workout.exercises?.length) {
      this.workout.done = false;
      return;
    }

    this.workout.done = this.workout.exercises.every((exercise) => exercise.done === true);
  }

  /**
   * Egy konkrét set tényleges adatainak mentése.
   *
   * A backend ugyanazt a /set-completed endpointot
   * használja az összes set adat mentésére.
   */
  saveSetDetails(set: UserWorkoutExerciseSetDto, showSuccessMessage = true): void {
    this.setSaves.createRequest(set, showSuccessMessage).pipe(takeUntil(this.destroy$)).subscribe({
      error: () => { /* The shared request reports the failure through MessageComponent. */ },
    });
  }

  hasFailedSave(set: UserWorkoutExerciseSetDto): boolean {
    return this.setSaves.failedSave(set) !== undefined;
  }

  isSavingSet(set: UserWorkoutExerciseSetDto): boolean {
    return this.setSaves.isSaving(set);
  }

  retrySetSave(set: UserWorkoutExerciseSetDto): void {
    const failed = this.setSaves.failedSave(set);
    if (!failed || this.isSavingSet(set)) return;
    if (failed.retryCompletion === undefined) this.saveSetDetails(set);
    else this.updateSetCompleted(set, failed.retryCompletion);
  }

  private advanceToNextExercise(): void {
    if (this.workout?.completed === true) return;
    const exercise = this.workoutExercise;
    const sets = exercise?.userWorkoutExerciseSets;
    if (!exercise || !sets?.length || this.exercisePendingAdvance !== exercise) return;
    const ready = sets.every(set => {
      return set.completed === true
        && this.setSaves.isSettled(this.userWorkoutId, set.id)
        && set.actualRepetitions != null
        && set.actualWeightKg != null
        && actualSetValueError(set) === null;
    });
    if (!ready) return;
    const exercises = this.workout?.exercises ?? [];
    const index = exercises.indexOf(exercise);
    const next = index >= 0 ? exercises[index + 1] : undefined;
    if (!next || !this.router) return;
    this.exercisePendingAdvance = undefined;
    void this.router.navigate(['/user/workouts', this.workoutId, 'exercises', next.exercise.id], {
      queryParamsHandling: 'merge',
    });
  }

  goToSet(index: number, manual = true): void {
    const sets = this.workoutExercise?.userWorkoutExerciseSets;

    if (!sets?.length || index < 0 || index >= sets.length) {
      return;
    }

    if (index === this.currentSetIndex) {
      return;
    }

    if (manual) this.exercisePendingAdvance = undefined;

    const exercise = this.workoutExercise;
    const userWorkoutId = this.userWorkoutId;
    const currentSet = sets[this.currentSetIndex];

    if (!currentSet) {
      this.currentSetIndex = index;
      return;
    }

    // Lapozáskor megvárjuk az aktuális set mentését.
    // Ha blur már elindította, ugyanazt a folyamatban lévő requestet használjuk.
    this.setSaves.saveBeforeNavigation(currentSet)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          if (this.workoutExercise === exercise && this.userWorkoutId === userWorkoutId) this.currentSetIndex = index;
        },
      });
  }

  get exerciseImages(): string[] {
    return exerciseImageSources(this.workoutExercise?.exercise?.imageUrl);
  }

  onExerciseImageError(source: string): void {
    markExerciseImageBroken(source);
  }

}
