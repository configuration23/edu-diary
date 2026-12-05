import {
  dayOfWeekOf,
  defaultPairTime,
  isDayOfWeek,
  isPairNumber,
  isValidPairTime,
  weekdayName,
} from '@edu-diary/domain';

import type { Database, Executor } from '../../shared/db/client';
import { withTransaction } from '../../shared/db/transaction';
import { AppError } from '../../shared/errors';
import { withDatabaseErrors } from '../../shared/db/errors';
import type { MutationOptions } from '../academics';
import type { AuditService } from '../audit';
import type {
  LessonRecord,
  ScheduleEntryInput,
  ScheduleEntryRecord,
  ScheduleExceptionRecord,
  ScheduleRepository,
  SubstitutionRecord,
} from './schedule.repository';

/**
 * Расписание и уроки.
 *
 * Правила этапа:
 *  • шаблон ссылается на назначение — предмет, группа и преподаватель берутся из
 *    него, поэтому «чужой» предмет или группа в шаблоне невозможны;
 *  • в группе на одну пару одного дня недели — один шаблон (уникальность в базе);
 *  • преподаватель не может вести две группы в одну пару, аудитория не может быть
 *    занята дважды — проверяется по существующим шаблонам (`ADR-030` закрыт здесь);
 *  • урок порождается из шаблона на дату; повторная генерация не перезаписывает
 *    урок, который правили вручную;
 *  • замена — отдельная сущность (`ADR-009`): на один урок или на диапазон дат.
 */

export interface AssignmentLookup {
  id: string;
  teacherUserId: string;
  subjectId: string;
  studyGroupId: string;
  startsOn: string;
  endsOn: string | null;
  subjectName: string;
  groupName: string;
}

export interface UserLookupPort {
  /** Существование активного пользователя: замена и преподаватель. */
  findActiveUser(userId: string): Promise<{ id: string; fullName: string } | null>;
  /** Пользователь с ролью преподавателя: только он может вести занятие. */
  findActiveTeacher(userId: string): Promise<{ id: string; fullName: string } | null>;
  /** Все активные преподаватели: подбор заменяющего. */
  listActiveTeachers(): Promise<{ id: string; fullName: string }[]>;
  /** Имена для выдачи: в уроке видно и фактического преподавателя, и заменённого. */
  findUsers(userIds: readonly string[]): Promise<Map<string, string>>;
}

export interface CatalogLookupPort {
  /**
   * Название активного учебного года.
   *
   * Нужно подписи расписания: год показывается всем ролям, а справочник годов закрыт правом
   * cademics:read — ученику и представителю он недоступен.
   */
  activeYearTitle(): Promise<string | null>;

  findAssignment(id: string): Promise<AssignmentLookup | null>;
  /**
   * Действующее назначение «преподаватель ↔ предмет ↔ группа» на дату.
   *
   * Нужно уроку, поставленному вручную: занятие всегда опирается на назначение —
   * предмет в группе кто-то ведёт, — поэтому урок без назначения создавать нельзя.
   */
  findAssignmentForGroupSubject(
    studyGroupId: string,
    subjectId: string,
    date: string,
  ): Promise<AssignmentLookup | null>;
  findRoom(id: string): Promise<{ id: string; name: string } | null>;
  findGroup(id: string): Promise<{ id: string; name: string } | null>;
  /**
   * Группы по идентификаторам; пустой список — «все группы»: так порт
   * используется, когда смотрящий видит всё.
   */
  findGroups(ids: readonly string[]): Promise<{ id: string; name: string }[]>;
  /**
   * Группы, доступные смотрящему: ученику — где он учится, родителю — где
   * учатся его подопечные. Связь «представитель ↔ ученик» живёт в `iam`, поэтому
   * её разрешает порт, а не модуль расписания.
   */
  groupsOfViewer(userId: string): Promise<{ id: string; name: string }[]>;
}

export interface ScheduleService {
  /** Звонки: сетка времени по номеру пары (справочник заведения). */
  listBells(): Promise<
    {
      id: string;
      pairNumber: number;
      timeStart: string;
      timeEnd: string;
      breakMinutes: number | null;
    }[]
  >;
  saveBell(
    input: { pairNumber: number; timeStart: string; timeEnd: string; breakMinutes?: number | null },
    options: MutationOptions,
  ): Promise<{
    id: string;
    pairNumber: number;
    timeStart: string;
    timeEnd: string;
    breakMinutes: number | null;
  }>;
  deleteBell(pairNumber: number, options: MutationOptions): Promise<void>;
  /**
   * Группы, расписание которых доступно смотрящему: администратору и
   * преподавателю — все, ученику и родителю — только свои. Нужно интерфейсу:
   * иначе у роли без права `academics:read@all` список групп пуст, и выбрать
   * расписание нечем.
   */
  listVisibleGroups(viewer: {
    userId: string;
    seesAll: boolean;
  }): Promise<{ id: string; name: string }[]>;

  listEntries(filter: {
    studyGroupId?: string | undefined;
    teacherUserId?: string | undefined;
    studyGroupIds?: readonly string[] | undefined;
  }): Promise<ScheduleEntryRecord[]>;
  getEntry(id: string): Promise<ScheduleEntryRecord>;
  createEntry(
    input: {
      assignmentId: string;
      roomId?: string | null | undefined;
      dayOfWeek: number;
      pairNumber: number;
      /** Если не указано — берётся из звонков по номеру пары. */
      timeStart?: string | undefined;
      timeEnd?: string | undefined;
      validFrom: string;
      validTo?: string | null | undefined;
    },
    options: MutationOptions,
  ): Promise<ScheduleEntryRecord>;
  updateEntry(
    id: string,
    input: {
      roomId?: string | null | undefined;
      dayOfWeek?: number | undefined;
      pairNumber?: number | undefined;
      timeStart?: string | undefined;
      timeEnd?: string | undefined;
      validFrom?: string | undefined;
      validTo?: string | null | undefined;
    },
    options: MutationOptions,
  ): Promise<ScheduleEntryRecord>;
  deleteEntry(id: string, options: MutationOptions): Promise<void>;

  listExceptions(filter: {
    studyGroupId?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
  }): Promise<ScheduleExceptionRecord[]>;
  createException(
    input: {
      scheduleEntryId: string;
      exceptionDate: string;
      action: 'cancel' | 'move' | 'replace';
      payload: Record<string, unknown>;
      reason?: string | undefined;
    },
    options: MutationOptions,
  ): Promise<ScheduleExceptionRecord>;
  deleteException(id: string, options: MutationOptions): Promise<void>;

  listLessons(filter: {
    studyGroupId?: string | undefined;
    teacherUserId?: string | undefined;
    studyGroupIds?: readonly string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
    status?: string | undefined;
    substitutedOnly?: boolean | undefined;
    limit: number;
    offset: number;
  }): Promise<{ items: LessonRecord[]; total: number }>;
  getLesson(id: string): Promise<LessonRecord>;
  updateLesson(
    id: string,
    input: {
      topic?: string | null | undefined;
      lessonType?: string | null | undefined;
      roomId?: string | null | undefined;
      lessonDate?: string | undefined;
      pairNumber?: number | undefined;
      timeStart?: string | undefined;
      timeEnd?: string | undefined;
      status?: string | undefined;
    },
    options: MutationOptions,
  ): Promise<LessonRecord>;
  deleteLesson(id: string, options: MutationOptions): Promise<void>;
  /**
   * Отметить урок проведённым **без действия человека**.
   *
   * Владелец: отдельная кнопка «Провести урок» не нужна — заполнение журнала или выдача ДЗ
   * сами означают, что занятие состоялось. Урок уже проведённый не трогаем.
   */
  markConducted(id: string, executor?: Executor): Promise<void>;
  /**
   * Урок вручную: внеплановое занятие или оперативная правка расписания на неделю.
   *
   * Создаётся без привязки к занятию шаблона — генерация такие уроки не трогает.
   */
  createLesson(
    input: {
      studyGroupId: string;
      subjectId: string;
      teacherUserId: string;
      roomId?: string | null | undefined;
      lessonDate: string;
      pairNumber: number;
      timeStart?: string | undefined;
      timeEnd?: string | undefined;
      topic?: string | null | undefined;
    },
    options: MutationOptions,
  ): Promise<LessonRecord>;
  generateLessons(
    input: {
      studyGroupId?: string | undefined;
      from: string;
      to: string;
      /** Стереть уроки периода и создать заново по шаблону. */
      recreate?: boolean | undefined;
    },
    options: MutationOptions,
  ): Promise<{
    created: number;
    updated: number;
    skippedManual: number;
    cancelled: number;
    deleted: number;
    deletedSubstitutions: number;
    from: string;
    to: string;
  }>;

  /**
   * Что попадёт под удаление при пересоздании: показывается до нажатия, чтобы
   * предупреждение содержало реальные числа.
   */
  previewLessonGeneration(input: {
    studyGroupId?: string | undefined;
    from: string;
    to: string;
  }): Promise<{ lessons: number; manualLessons: number; substitutions: number }>;

  listSubstitutions(filter: {
    lessonId?: string | undefined;
    assignmentId?: string | undefined;
    substituteUserId?: string | undefined;
  }): Promise<SubstitutionRecord[]>;

  /**
   * Кандидаты на замену для урока: активные преподаватели со статусом на слот.
   * Сначала свободные — администратор выбирает заменяющего за пару секунд.
   */
  listSubstituteCandidates(lessonId: string): Promise<SubstituteCandidate[]>;

  createSubstitution(
    input: {
      lessonId?: string | undefined;
      assignmentId?: string | undefined;
      substituteUserId: string;
      startsOn?: string | undefined;
      endsOn?: string | null | undefined;
      reason: string;
    },
    options: MutationOptions,
  ): Promise<SubstitutionRecord>;
  deleteSubstitution(id: string, options: MutationOptions): Promise<void>;
}

/** Кандидат на замену: преподаватель и его занятость на слоте урока. */
export interface SubstituteCandidate {
  userId: string;
  fullName: string;
  status: 'free' | 'busy' | 'assigned';
  busyGroupName: string | null;
  busySubjectName: string | null;
  busyPairNumber: number | null;
}

export interface ScheduleServiceDependencies {
  db: Database;
  schedule: ScheduleRepository;
  audit: AuditService;
  catalog: CatalogLookupPort;
  users: UserLookupPort;
  /** Сегодняшняя дата: вынесена, чтобы тесты были детерминированными. */
  today?: (() => string) | undefined;
}

export function createScheduleService(dependencies: ScheduleServiceDependencies): ScheduleService {
  const { db, schedule, audit, catalog, users } = dependencies;
  const today = dependencies.today ?? (() => new Date().toISOString().slice(0, 10));

  /**
   * Что удалит пересоздание: уроки группы за период, из них с ручными правками, и
   * сколько замен на них оформлено.
   *
   * Числа нужны, чтобы предупреждение показывало реальный масштаб до нажатия:
   * замена снимается каскадом вместе с уроком, и после удаления их уже не счесть.
   */
  const readGenerationPreview = async (
    studyGroupId: string,
    from: string,
    to: string,
  ): Promise<{ lessons: number; manualLessons: number; substitutions: number }> => {
    const [lessons, substitutionIds] = await Promise.all([
      schedule.listLessonsForGroup(studyGroupId, from, to),
      schedule.listSubstitutionIdsForGroup(studyGroupId, from, to),
    ]);

    return {
      lessons: lessons.length,
      manualLessons: lessons.filter((item) => item.isManual).length,
      substitutions: substitutionIds.length,
    };
  };

  const requireAssignment = async (id: string): Promise<AssignmentLookup> => {
    const assignment = await catalog.findAssignment(id);
    if (assignment === null) {
      throw new AppError('NOT_FOUND', 'Назначение не найдено');
    }
    return assignment;
  };

  const requireEntry = async (id: string): Promise<ScheduleEntryRecord> => {
    const entry = await schedule.findEntry(id);
    if (entry === null) {
      throw new AppError('NOT_FOUND', 'Занятие расписания не найдено');
    }
    return entry;
  };

  const requireLesson = async (id: string): Promise<LessonRecord> => {
    const lesson = await schedule.findLesson(id);
    if (lesson === null) {
      throw new AppError('NOT_FOUND', 'Урок не найден');
    }
    return lesson;
  };

  /**
   * Проверяет время, день, пару и отсутствие наложений.
   *
   * Наложение — реальная ситуация, а не теория: преподаватель не может вести две
   * группы в одну пару. Проверяется по существующим шаблонам, потому что уроки
   * ещё не порождены.
   */
  const assertSlotFree = async (
    candidate: {
      teacherUserId: string;
      studyGroupId: string;
      roomId: string | null;
      dayOfWeek: number;
      pairNumber: number;
      validFrom: string;
      validTo: string | null;
    },
    exceptEntryId?: string,
  ): Promise<void> => {
    if (!isDayOfWeek(candidate.dayOfWeek)) {
      throw new AppError('VALIDATION_FAILED', 'День недели указан неверно (1–7)');
    }
    if (!isPairNumber(candidate.pairNumber)) {
      throw new AppError('VALIDATION_FAILED', 'Номер пары указан неверно (1–8)');
    }

    const existing = await schedule.listEntries({});

    /**
     * Наложение ищем по существующим шаблонам: у каждого своё место в сетке
     * (день недели и пара) и свой период действия. Совпадение только тогда
     * проблема, когда пересекаются и место, и период.
     */
    const conflictsFor = (resourceId: string, kind: 'teacher' | 'room'): ScheduleEntryRecord[] =>
      existing
        .filter((entry) => entry.id !== exceptEntryId)
        .filter(
          (entry) =>
            entry.dayOfWeek === candidate.dayOfWeek &&
            entry.pairNumber === candidate.pairNumber &&
            (kind === 'teacher' ? entry.teacherUserId : entry.roomId) === resourceId &&
            entry.validFrom <= (candidate.validTo ?? '9999-12-31') &&
            (entry.validTo === null || entry.validTo >= candidate.validFrom),
        );

    const teacherConflict = conflictsFor(candidate.teacherUserId, 'teacher')[0];
    if (teacherConflict !== undefined) {
      throw new AppError(
        'CONFLICT',
        `Преподаватель уже ведёт занятие в это время: «${teacherConflict.groupName}», ${teacherConflict.subjectName} (${weekdayName(candidate.dayOfWeek)}, ${candidate.pairNumber}-я пара)`,
        {
          details: {
            reason: 'teacher_overlap',
            conflictId: teacherConflict.id,
            studyGroupId: teacherConflict.studyGroupId,
          },
        },
      );
    }

    if (candidate.roomId !== null) {
      const roomConflict = conflictsFor(candidate.roomId, 'room')[0];
      if (roomConflict !== undefined) {
        throw new AppError(
          'CONFLICT',
          `Аудитория уже занята в это время: «${roomConflict.groupName}», ${roomConflict.subjectName} (${weekdayName(candidate.dayOfWeek)}, ${candidate.pairNumber}-я пара)`,
          {
            details: {
              reason: 'room_overlap',
              conflictId: roomConflict.id,
              roomId: candidate.roomId,
            },
          },
        );
      }
    }
  };

  /**
   * Проверка, что заменяющий свободен на этом слоте.
   *
   * Проверяются реальные уроки: занятие заменяющего может быть в другой группе,
   * поэтому слот сверяется со всеми парами, которые он ведёт в этот день.
   * Отменённые уроки не в счёт — пара освобождена (тот же смысл, что у
   * частичного индекса `lesson_group_slot_key`).
   */
  const assertSubstituteFree = async (
    substituteUserId: string,
    scheduleEntryId: string | null,
    date: string,
    pairNumber: number,
  ): Promise<void> => {
    if (scheduleEntryId === null) return;

    // Ищем занятие заменяющего по всем группам сразу: он может вести пару в
    // любой из них, а не только в той, куда его ставят заменой.
    const lessons = await schedule.listLessonsForTeacherOnDate(substituteUserId, date);
    const conflict = lessons.find(
      (item) => item.pairNumber === pairNumber && item.status !== 'cancelled',
    );

    if (conflict !== undefined) {
      throw new AppError(
        'CONFLICT',
        `Заменяющий уже ведёт занятие в это время: «${conflict.groupName}», ${conflict.subjectName} (${date}, ${pairNumber}-я пара)`,
        {
          details: {
            reason: 'substitute_overlap',
            conflictId: conflict.id,
            studyGroupId: conflict.studyGroupId,
            lessonDate: date,
            pairNumber,
          },
        },
      );
    }
  };

  const assertTimesValid = (timeStart: string, timeEnd: string): void => {
    if (!isValidPairTime(timeStart, timeEnd)) {
      throw new AppError(
        'VALIDATION_FAILED',
        'Время пары указано неверно: нужно ЧЧ:ММ, начало раньше окончания',
      );
    }
  };

  return {
    listBells() {
      return schedule.listBells();
    },

    async listVisibleGroups(viewer) {
      // Преподаватель и администратор видят сетку целиком, поэтому получают все
      // группы; ученик и родитель — только свои.
      if (viewer.seesAll) {
        return catalog.findGroups([]);
      }

      return catalog.groupsOfViewer(viewer.userId);
    },

    async saveBell(input, options) {
      assertTimesValid(input.timeStart, input.timeEnd);

      return withTransaction(db, options.executor, async (tx) => {
        const saved = await schedule.upsertBell(
          {
            pairNumber: input.pairNumber,
            timeStart: input.timeStart,
            timeEnd: input.timeEnd,
            breakMinutes: input.breakMinutes ?? null,
          },
          tx,
        );

        await audit.record(
          {
            action: 'update',
            entityKind: 'bell_schedule',
            entityId: saved.id,
            after: {
              pairNumber: saved.pairNumber,
              timeStart: saved.timeStart,
              timeEnd: saved.timeEnd,
              breakMinutes: saved.breakMinutes,
            },
          },
          options.actor,
          tx,
        );

        return saved;
      });
    },

    async deleteBell(pairNumber, options) {
      return withTransaction(db, options.executor, async (tx) => {
        const removed = await schedule.deleteBell(pairNumber, tx);
        if (!removed) {
          throw new AppError('NOT_FOUND', `Звонок для ${pairNumber}-й пары не найден`);
        }

        await audit.record(
          {
            action: 'delete',
            entityKind: 'bell_schedule',
            entityId: null,
            before: { pairNumber },
          },
          options.actor,
          tx,
        );
      });
    },

    listEntries(filter) {
      return schedule.listEntries(filter);
    },

    async getEntry(id) {
      return requireEntry(id);
    },

    async createEntry(input, options) {
      const assignment = await requireAssignment(input.assignmentId);

      // Время берётся из звонков, если в форме его не задали: сетка заведения —
      // источник истины для «который час идёт пара».
      let { timeStart, timeEnd } = input;
      if (timeStart === undefined || timeEnd === undefined) {
        const bells = await schedule.listBells();
        const bell = bells.find((item) => item.pairNumber === input.pairNumber);

        if (bell === undefined) {
          throw new AppError(
            'VALIDATION_FAILED',
            `Для ${input.pairNumber}-й пары не заданы звонки — укажите время вручную или заполните справочник «Звонки»`,
            { details: { pairNumber: input.pairNumber } },
          );
        }

        timeStart = bell.timeStart;
        timeEnd = bell.timeEnd;
      }

      assertTimesValid(timeStart, timeEnd);

      if (input.validFrom < assignment.startsOn) {
        throw new AppError(
          'VALIDATION_FAILED',
          `Расписание начинается раньше назначения (назначение с ${assignment.startsOn})`,
          { details: { assignmentStartsOn: assignment.startsOn, validFrom: input.validFrom } },
        );
      }

      const validTo = input.validTo ?? null;

      if (assignment.endsOn !== null && validTo !== null && validTo > assignment.endsOn) {
        throw new AppError(
          'VALIDATION_FAILED',
          `Расписание заканчивается позже назначения (назначение до ${assignment.endsOn})`,
          { details: { assignmentEndsOn: assignment.endsOn, validTo } },
        );
      }

      if (input.roomId !== undefined && input.roomId !== null) {
        const room = await catalog.findRoom(input.roomId);
        if (room === null) throw new AppError('NOT_FOUND', 'Аудитория не найдена');
      }

      await assertSlotFree({
        teacherUserId: assignment.teacherUserId,
        studyGroupId: assignment.studyGroupId,
        roomId: input.roomId ?? null,
        dayOfWeek: input.dayOfWeek,
        pairNumber: input.pairNumber,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
      });

      const entryInput: ScheduleEntryInput = {
        assignmentId: assignment.id,
        studyGroupId: assignment.studyGroupId,
        roomId: input.roomId ?? null,
        dayOfWeek: input.dayOfWeek,
        pairNumber: input.pairNumber,
        // Время уже развёрнуто выше: либо из формы, либо из звонков.
        timeStart,
        timeEnd,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
      };

      return withTransaction(db, options.executor, async (tx) => {
        const created = await withDatabaseErrors(() => schedule.insertEntry(entryInput, tx), {
          unique: `В группе «${assignment.groupName}» на ${weekdayName(input.dayOfWeek)}, ${input.pairNumber}-ю пару уже есть занятие`,
        });

        await audit.record(
          {
            action: 'create',
            entityKind: 'schedule_entry',
            entityId: created.id,
            after: {
              assignmentId: created.assignmentId,
              groupName: created.groupName,
              subjectName: created.subjectName,
              dayOfWeek: created.dayOfWeek,
              pairNumber: created.pairNumber,
              timeStart: created.timeStart,
              timeEnd: created.timeEnd,
              validFrom: created.validFrom,
              validTo: created.validTo,
            },
          },
          options.actor,
          tx,
        );

        return created;
      });
    },

    async updateEntry(id, input, options) {
      const current = await requireEntry(id);

      const next = {
        dayOfWeek: input.dayOfWeek ?? current.dayOfWeek,
        pairNumber: input.pairNumber ?? current.pairNumber,
        timeStart: input.timeStart ?? current.timeStart,
        timeEnd: input.timeEnd ?? current.timeEnd,
        validFrom: input.validFrom ?? current.validFrom,
        validTo: input.validTo === undefined ? current.validTo : input.validTo,
        roomId: input.roomId === undefined ? current.roomId : input.roomId,
      };

      assertTimesValid(next.timeStart, next.timeEnd);

      if (next.validTo !== null && next.validFrom > next.validTo) {
        throw new AppError('VALIDATION_FAILED', 'Дата начала позже даты окончания');
      }

      const assignment = await requireAssignment(current.assignmentId);
      await assertSlotFree(
        {
          teacherUserId: assignment.teacherUserId,
          studyGroupId: current.studyGroupId,
          roomId: next.roomId,
          dayOfWeek: next.dayOfWeek,
          pairNumber: next.pairNumber,
          validFrom: next.validFrom,
          validTo: next.validTo,
        },
        id,
      );

      return withTransaction(db, options.executor, async (tx) => {
        const updated = await withDatabaseErrors(() => schedule.updateEntry(id, next, tx), {
          unique: `В группе на ${weekdayName(next.dayOfWeek)}, ${next.pairNumber}-ю пару уже есть занятие`,
        });

        if (updated === null) throw new AppError('NOT_FOUND', 'Занятие расписания не найдено');

        await audit.record(
          {
            action: 'update',
            entityKind: 'schedule_entry',
            entityId: id,
            before: {
              dayOfWeek: current.dayOfWeek,
              pairNumber: current.pairNumber,
              timeStart: current.timeStart,
              timeEnd: current.timeEnd,
              validFrom: current.validFrom,
              validTo: current.validTo,
              roomId: current.roomId,
            },
            after: next,
          },
          options.actor,
          tx,
        );

        return updated;
      });
    },

    async deleteEntry(id, options) {
      const current = await requireEntry(id);

      return withTransaction(db, options.executor, async (tx) => {
        const removed = await schedule.deleteEntry(id, tx);
        if (!removed) throw new AppError('NOT_FOUND', 'Занятие расписания не найдено');

        await audit.record(
          {
            action: 'delete',
            entityKind: 'schedule_entry',
            entityId: id,
            before: {
              assignmentId: current.assignmentId,
              groupName: current.groupName,
              dayOfWeek: current.dayOfWeek,
              pairNumber: current.pairNumber,
              validFrom: current.validFrom,
              validTo: current.validTo,
            },
          },
          options.actor,
          tx,
        );
      });
    },

    listExceptions(filter) {
      return schedule.listExceptions(filter);
    },

    async createException(input, options) {
      const entry = await requireEntry(input.scheduleEntryId);
      const weekday = dayOfWeekOf(input.exceptionDate);

      if (weekday === null) {
        throw new AppError('VALIDATION_FAILED', 'Дата исключения указана неверно');
      }
      if (weekday !== entry.dayOfWeek) {
        throw new AppError(
          'VALIDATION_FAILED',
          `Исключение можно поставить только на ${weekdayName(entry.dayOfWeek)}: занятие стоит на этот день недели`,
          { details: { entryDayOfWeek: entry.dayOfWeek, dateDayOfWeek: weekday } },
        );
      }
      if (
        input.exceptionDate < entry.validFrom ||
        (entry.validTo !== null && input.exceptionDate > entry.validTo)
      ) {
        throw new AppError(
          'VALIDATION_FAILED',
          `Дата вне периода действия расписания (${entry.validFrom} — ${entry.validTo ?? 'бессрочно'})`,
          { details: { validFrom: entry.validFrom, validTo: entry.validTo } },
        );
      }

      if (input.action === 'replace') {
        const substituteId = input.payload.substituteUserId;
        if (typeof substituteId !== 'string') {
          throw new AppError(
            'VALIDATION_FAILED',
            'Для замены нужно указать заменяющего преподавателя',
          );
        }
        const teacher = await users.findActiveTeacher(substituteId);
        if (teacher === null) {
          throw new AppError(
            'NOT_FOUND',
            'Заменяющий преподаватель не найден или не имеет роли преподавателя',
          );
        }
      }

      if (input.action === 'move') {
        const { timeStart, timeEnd } = input.payload;
        if (typeof timeStart !== 'string' || typeof timeEnd !== 'string') {
          throw new AppError(
            'VALIDATION_FAILED',
            'Для переноса нужно указать новое время начала и окончания',
          );
        }
        assertTimesValid(timeStart, timeEnd);
      }

      const existing = await schedule.findExceptionForSlot(
        input.scheduleEntryId,
        input.exceptionDate,
        entry.pairNumber,
        options.executor,
      );
      if (existing !== null) {
        throw new AppError('CONFLICT', 'На эту дату и пару уже есть исключение', {
          details: { exceptionId: existing.id, action: existing.action },
        });
      }

      return withTransaction(db, options.executor, async (tx) => {
        const created = await schedule.insertException(
          {
            scheduleEntryId: entry.id,
            studyGroupId: entry.studyGroupId,
            exceptionDate: input.exceptionDate,
            pairNumber: entry.pairNumber,
            action: input.action,
            payload: input.payload,
            reason: input.reason ?? null,
          },
          tx,
        );

        await audit.record(
          {
            action: 'create',
            entityKind: 'schedule_exception',
            entityId: created.id,
            after: {
              scheduleEntryId: created.scheduleEntryId,
              groupName: created.groupName,
              exceptionDate: created.exceptionDate,
              pairNumber: created.pairNumber,
              action: created.action,
              reason: created.reason,
            },
          },
          options.actor,
          tx,
        );

        // Если урок на эту дату уже порождён — исключение применяется сразу.
        await applyExceptionToLesson(created, tx);

        return created;
      });
    },

    async deleteException(id, options) {
      const current = await schedule.findException(id);
      if (current === null) {
        throw new AppError('NOT_FOUND', 'Исключение не найдено');
      }

      return withTransaction(db, options.executor, async (tx) => {
        await schedule.deleteException(id, tx);

        await audit.record(
          {
            action: 'delete',
            entityKind: 'schedule_exception',
            entityId: id,
            before: {
              scheduleEntryId: current.scheduleEntryId,
              groupName: current.groupName,
              exceptionDate: current.exceptionDate,
              action: current.action,
            },
          },
          options.actor,
          tx,
        );
      });
    },

    listLessons(filter) {
      return schedule.listLessons(filter);
    },

    async getLesson(id) {
      return requireLesson(id);
    },

    async updateLesson(id, input, options) {
      const current = await requireLesson(id);

      const lessonDate = input.lessonDate ?? current.lessonDate;
      const pairNumber = input.pairNumber ?? current.pairNumber;
      const timeStart = input.timeStart ?? current.timeStart;
      const timeEnd = input.timeEnd ?? current.timeEnd;

      if (input.timeStart !== undefined || input.timeEnd !== undefined) {
        assertTimesValid(timeStart, timeEnd);
      }

      // Перенос проверяет пару по дате: в группе на одну пару — один урок
      // (ADR-006). Берём состав группы на дату тем же чтением, что и списки
      // уроков, и ищем нужную пару: так проверка не зависит от отдельного
      // запроса по слоту.
      if (lessonDate !== current.lessonDate || pairNumber !== current.pairNumber) {
        const day = await schedule.listLessonsForGroup(
          current.studyGroupId,
          lessonDate,
          lessonDate,
          options.executor,
        );
        const busy = day.find(
          (item) => item.pairNumber === pairNumber && item.status !== 'cancelled',
        );

        if (busy !== undefined && busy.id !== id) {
          throw new AppError(
            'CONFLICT',
            `На ${lessonDate}, ${pairNumber}-ю пару в группе «${current.groupName}» уже стоит «${busy.subjectName}»`,
            { details: { reason: 'group_overlap', conflictId: busy.id } },
          );
        }
      }

      return withTransaction(db, options.executor, async (tx) => {
        const updated = await withDatabaseErrors(
          () =>
            schedule.updateLesson(
              id,
              {
                ...input,
                // Любая правка руками помечает урок: повторная генерация его не тронет.
                isManual: true,
              },
              tx,
            ),
          { unique: 'В группе на эту пару уже есть урок' },
        );

        if (updated === null) throw new AppError('NOT_FOUND', 'Урок не найден');

        await audit.record(
          {
            action: 'update',
            entityKind: 'lesson',
            entityId: id,
            before: {
              lessonDate: current.lessonDate,
              pairNumber: current.pairNumber,
              timeStart: current.timeStart,
              timeEnd: current.timeEnd,
              topic: current.topic,
              status: current.status,
              roomId: current.roomId,
            },
            after: {
              lessonDate: updated.lessonDate,
              pairNumber: updated.pairNumber,
              timeStart: updated.timeStart,
              timeEnd: updated.timeEnd,
              topic: updated.topic,
              status: updated.status,
              roomId: updated.roomId,
            },
          },
          options.actor,
          tx,
        );

        return updated;
      });
    },

    async markConducted(id, executor = db.orm) {
      const current = await schedule.findLesson(id, executor);
      if (current === null || current.status !== 'planned') return;

      await schedule.updateLesson(id, { status: 'done' }, executor);
    },

    async deleteLesson(id, options) {
      const current = await requireLesson(id);

      return withTransaction(db, options.executor, async (tx) => {
        await schedule.deleteLesson(id, tx);

        await audit.record(
          {
            action: 'delete',
            entityKind: 'lesson',
            entityId: id,
            before: {
              lessonDate: current.lessonDate,
              pairNumber: current.pairNumber,
              groupName: current.groupName,
              subjectName: current.subjectName,
            },
          },
          options.actor,
          tx,
        );
      });
    },

    /**
     * Урок вручную: внеплановое занятие или оперативная правка недели.
     *
     * Привязки к занятию шаблона нет (`scheduleEntryId = null`): генерация такой
     * урок не создаёт и не удаляет, а пересоздание за период затирает его вместе с
     * остальными — об этом предупреждает интерфейс.
     *
     * Опора — назначение: предмет в группе кто-то ведёт, иначе занятие не имеет
     * смысла. Преподавателя можно указать любого активного (например, заменяющего
     * на один урок), назначение при этом остаётся прежним.
     */
    async createLesson(input, options) {
      const group = await catalog.findGroup(input.studyGroupId);
      if (group === null) throw new AppError('NOT_FOUND', 'Группа не найдена');

      const teacher = await users.findActiveTeacher(input.teacherUserId);
      if (teacher === null) {
        throw new AppError('VALIDATION_FAILED', 'Преподаватель не найден или не активен');
      }

      /**
       * Урок опирается на назначение: предмет в группе кто-то ведёт по учебному
       * плану. Заодно из назначения берём название предмета — отдельная проверка
       * «предмет существует» была бы лишним запросом.
       */
      const assignment = await catalog.findAssignmentForGroupSubject(
        input.studyGroupId,
        input.subjectId,
        input.lessonDate,
      );

      if (assignment === null) {
        throw new AppError(
          'VALIDATION_FAILED',
          'На эту дату у группы нет назначения по предмету — сначала оформите назначение',
          { details: { reason: 'assignment_not_found' } },
        );
      }

      // Время берём из звонков, если в форме его не задали: сетка заведения —
      // источник истины для «который час идёт пара».
      let { timeStart, timeEnd } = input;
      if (timeStart === undefined || timeEnd === undefined) {
        const bells = await schedule.listBells();
        const bell = bells.find((item) => item.pairNumber === input.pairNumber);

        if (bell === undefined) {
          throw new AppError(
            'VALIDATION_FAILED',
            `Для ${input.pairNumber}-й пары не заданы звонки — укажите время вручную или заполните справочник «Звонки»`,
            { details: { pairNumber: input.pairNumber } },
          );
        }

        timeStart = bell.timeStart;
        timeEnd = bell.timeEnd;
      }

      assertTimesValid(timeStart, timeEnd);

      // Пара должна быть свободна: второе занятие у группы на ту же пару —
      // не расписание, а дубль.
      const sameDay = await schedule.listLessonsForGroup(
        input.studyGroupId,
        input.lessonDate,
        input.lessonDate,
      );
      const busy = sameDay.find(
        (item) => item.pairNumber === input.pairNumber && item.status !== 'cancelled',
      );

      if (busy !== undefined) {
        throw new AppError('CONFLICT', 'На эту пару у группы уже есть занятие', {
          details: { reason: 'group_overlap', lessonId: busy.id },
        });
      }

      return withTransaction(db, options.executor, async (tx) => {
        const created = await schedule.insertLesson(
          {
            scheduleEntryId: null,
            assignmentId: assignment.id,
            studyGroupId: input.studyGroupId,
            subjectId: input.subjectId,
            teacherUserId: input.teacherUserId,
            roomId: input.roomId ?? null,
            lessonDate: input.lessonDate,
            pairNumber: input.pairNumber,
            timeStart,
            timeEnd,
            status: 'planned',
            isManual: true,
          },
          tx,
        );

        await audit.record(
          {
            action: 'create',
            entityKind: 'lesson',
            entityId: created.id,
            after: {
              studyGroupId: created.studyGroupId,
              subjectId: created.subjectId,
              teacherUserId: created.teacherUserId,
              lessonDate: created.lessonDate,
              pairNumber: created.pairNumber,
              source: 'manual',
            },
          },
          options.actor,
          tx,
        );

        return created;
      });
    },

    async generateLessons(input, options) {
      if (input.from > input.to) {
        throw new AppError('VALIDATION_FAILED', 'Дата начала позже даты окончания');
      }

      if (input.studyGroupId !== undefined) {
        const group = await catalog.findGroup(input.studyGroupId);
        if (group === null) throw new AppError('NOT_FOUND', 'Группа не найдена');
      }

      /**
       * Пересоздание стирает всё за период, поэтому группа обязательна: без неё
       * одним нажатием можно обнулить расписание всего заведения.
       */
      if (input.recreate === true && input.studyGroupId === undefined) {
        throw new AppError('VALIDATION_FAILED', 'Для пересоздания нужно выбрать группу', {
          details: { reason: 'group_required' },
        });
      }

      const entries = await schedule.listEntries(
        input.studyGroupId === undefined ? {} : { studyGroupId: input.studyGroupId },
      );

      /**
       * Пересоздание: считаем, что удаляем, **до** транзакции и запоминаем число
       * снятых замен. Удаление уроков каскадом снимает оформленные на них замены,
       * поэтому после удаления узнать их количество уже нельзя.
       */
      const recreate =
        input.recreate === true && input.studyGroupId !== undefined
          ? {
              groupId: input.studyGroupId,
              preview: await readGenerationPreview(input.studyGroupId, input.from, input.to),
            }
          : null;

      const result = {
        created: 0,
        updated: 0,
        skippedManual: 0,
        cancelled: 0,
        deleted: 0,
        deletedSubstitutions: recreate?.preview.substitutions ?? 0,
      };

      /** Группы, которых коснулась генерация: по ним и убираем лишние уроки. */
      const generatedGroups = new Set(entries.map((entry) => entry.studyGroupId));

      return withTransaction(db, options.executor, async (tx) => {
        if (recreate !== null) {
          result.deleted = await schedule.deleteLessonsForGroup(
            recreate.groupId,
            input.from,
            input.to,
            tx,
          );
        }

        for (const entry of entries) {
          // Даты, когда занятие действительно должно состояться: день недели
          // совпадает, дата внутри периода действия шаблона и внутри диапазона.
          for (const date of datesForEntry(entry, input.from, input.to)) {
            const exception = await schedule.findExceptionForSlot(entry.id, date, entry.pairNumber);
            const substituted = await schedule.findActiveForAssignment(
              entry.assignmentId,
              date,
              tx,
            );

            const teacherUserId = substituted?.substituteUserId ?? entry.teacherUserId;
            const status = exception?.action === 'cancel' ? 'cancelled' : 'planned';

            const sameDay = await schedule.listLessonsForGroup(entry.studyGroupId, date, date, tx);

            /**
             * Урок ищем по **привязке к занятию шаблона**, а не по номеру пары.
             *
             * Иначе перенос пары в шаблоне (с 1-й на 3-ю) давал раздвоение: урок
             * создавался на новой паре, а на старой оставался висеть, и убрать его
             * можно было только руками. Привязка по паре остаётся запасным путём —
             * для уроков, созданных до появления привязки.
             */
            const byEntry = sameDay.find((item) => item.scheduleEntryId === entry.id) ?? null;
            const existing =
              byEntry ??
              sameDay.find(
                (item) => item.pairNumber === entry.pairNumber && item.scheduleEntryId === null,
              ) ??
              null;

            /** Поля, которые могли измениться в шаблоне: их и синхронизируем. */
            const geometry = {
              pairNumber: entry.pairNumber,
              timeStart: entry.timeStart,
              timeEnd: entry.timeEnd,
              roomId: entry.roomId,
            };

            if (existing !== null) {
              // Урок отменён исключением на дату: пока исключение действует,
              // статус не пересчитываем — иначе отмена терялась бы при каждом
              // повторном запуске генерации (ADR-006, ADR-009).
              if (exception?.action === 'cancel' && existing.status === 'cancelled') {
                continue;
              }

              // Исключение сняли — урок возвращается в план. Пустая тема отличает
              // отмену исключением от ручной отмены: её ставит администратор уже
              // с темой занятия.
              if (existing.status === 'cancelled' && existing.topic === null) {
                await schedule.updateLesson(
                  existing.id,
                  {
                    ...geometry,
                    scheduleEntryId: entry.id,
                    status,
                    teacherUserId,
                    plannedTeacherUserId: substituted === null ? null : entry.teacherUserId,
                    isManual: false,
                  },
                  tx,
                );
                result.updated += 1;
                continue;
              }

              /**
               * Ручную правку не перезаписываем (её берегут от генерации), но
               * перенос пары в шаблоне применяем: иначе урок останется на старой
               * паре, где его уже нет по расписанию.
               */
              if (existing.isManual) {
                if (existing.pairNumber !== entry.pairNumber) {
                  await schedule.updateLesson(existing.id, geometry, tx);
                  result.updated += 1;
                }
                result.skippedManual += 1;
                continue;
              }

              const needsUpdate =
                existing.status !== status ||
                existing.teacherUserId !== teacherUserId ||
                existing.pairNumber !== entry.pairNumber ||
                existing.timeStart !== entry.timeStart ||
                existing.timeEnd !== entry.timeEnd ||
                existing.roomId !== entry.roomId ||
                existing.scheduleEntryId !== entry.id;

              if (needsUpdate) {
                await schedule.updateLesson(
                  existing.id,
                  {
                    ...geometry,
                    scheduleEntryId: entry.id,
                    status,
                    teacherUserId,
                    plannedTeacherUserId: substituted === null ? null : entry.teacherUserId,
                  },
                  tx,
                );
                result.updated += 1;
              }
              continue;
            }

            await schedule.insertLesson(
              {
                scheduleEntryId: entry.id,
                assignmentId: entry.assignmentId,
                studyGroupId: entry.studyGroupId,
                subjectId: entry.subjectId,
                teacherUserId,
                roomId: entry.roomId,
                lessonDate: date,
                pairNumber: entry.pairNumber,
                timeStart: entry.timeStart,
                timeEnd: entry.timeEnd,
                status,
                isManual: false,
              },
              tx,
            );

            if (status === 'cancelled') result.cancelled += 1;
            else result.created += 1;
          }
        }

        /**
         * Уборка уроков, оставшихся от прежнего шаблона.
         *
         * Занятие могли удалить, перенести на другой день или убрать у него пару —
         * тогда созданные им уроки больше не должны существовать. Ручные правки и
         * разовые уроки (без привязки) не трогаем: их ставит администратор, и
         * генерации о них ничего не известно.
         */
        for (const groupId of generatedGroups) {
          const remaining = await schedule.listLessonsForGroup(groupId, input.from, input.to, tx);

          for (const item of remaining) {
            if (item.isManual || item.scheduleEntryId === null) continue;

            const entry = entries.find((candidate) => candidate.id === item.scheduleEntryId);
            const stillExpected =
              entry !== undefined &&
              datesForEntry(entry, input.from, input.to).includes(item.lessonDate) &&
              entry.pairNumber === item.pairNumber;

            if (stillExpected) continue;

            await schedule.deleteLesson(item.id, tx);
            result.deleted += 1;
          }
        }

        await audit.record(
          {
            action: 'create',
            entityKind: 'lesson_generation',
            entityId: null,
            after: {
              ...result,
              recreate: input.recreate === true,
              from: input.from,
              to: input.to,
              groupId: input.studyGroupId ?? null,
            },
          },
          options.actor,
          tx,
        );

        return { ...result, from: input.from, to: input.to };
      });
    },

    async previewLessonGeneration(input) {
      if (input.studyGroupId === undefined) {
        throw new AppError('VALIDATION_FAILED', 'Для пересоздания нужно выбрать группу', {
          details: { reason: 'group_required' },
        });
      }

      return readGenerationPreview(input.studyGroupId, input.from, input.to);
    },

    listSubstitutions(filter) {
      return schedule.listSubstitutions(filter);
    },

    async listSubstituteCandidates(lessonId) {
      const lesson = await requireLesson(lessonId);
      const teachers = await users.listActiveTeachers();

      /**
       * Занятость считаем по урокам этого дня: у преподавателя может быть пара в
       * любой группе. Один запрос на дату вместо запроса на каждого кандидата.
       */
      const busyBy = new Map<string, LessonRecord>();
      for (const teacher of teachers) {
        const lessons = await schedule.listLessonsForTeacherOnDate(teacher.id, lesson.lessonDate);
        const busy = lessons.find(
          (item) => item.pairNumber === lesson.pairNumber && item.status !== 'cancelled',
        );

        if (busy !== undefined) busyBy.set(teacher.id, busy);
      }

      const candidates: SubstituteCandidate[] = teachers.map((teacher) => {
        const busy = busyBy.get(teacher.id);

        if (busy === undefined) {
          return {
            userId: teacher.id,
            fullName: teacher.fullName,
            status: 'free',
            busyGroupName: null,
            busySubjectName: null,
            busyPairNumber: null,
          };
        }

        // Занят этим же уроком — значит уже назначен заменяющим или ведёт сам.
        const assigned = busy.id === lesson.id || teacher.id === lesson.teacherUserId;

        return {
          userId: teacher.id,
          fullName: teacher.fullName,
          status: assigned ? 'assigned' : 'busy',
          busyGroupName: assigned ? null : busy.groupName,
          busySubjectName: assigned ? null : busy.subjectName,
          busyPairNumber: assigned ? null : busy.pairNumber,
        };
      });

      const order: Record<SubstituteCandidate['status'], number> = {
        free: 0,
        assigned: 1,
        busy: 2,
      };

      return candidates.sort(
        (left, right) =>
          order[left.status] - order[right.status] || left.fullName.localeCompare(right.fullName),
      );
    },

    async createSubstitution(input, options) {
      const substitute = await users.findActiveTeacher(input.substituteUserId);
      if (substitute === null) {
        throw new AppError(
          'NOT_FOUND',
          'Заменяющий преподаватель не найден или не имеет роли преподавателя',
        );
      }

      if (input.lessonId !== undefined) {
        const target = await requireLesson(input.lessonId);
        const assignment = await requireAssignment(target.assignmentId);

        if (substitute.id === target.teacherUserId) {
          throw new AppError(
            'VALIDATION_FAILED',
            'Заменяющий совпадает с текущим преподавателем урока',
          );
        }

        // Заменяющий не может оказаться в двух местах в одно время: до этого
        // проверки не было, и одного человека можно было поставить на две пары.
        await assertSubstituteFree(
          substitute.id,
          target.scheduleEntryId,
          target.lessonDate,
          target.pairNumber,
        );

        return withTransaction(db, options.executor, async (tx) => {
          const created = await schedule.insertSubstitution(
            {
              assignmentId: target.assignmentId,
              lessonId: target.id,
              substituteUserId: substitute.id,
              replacedUserId: target.teacherUserId,
              startsOn: target.lessonDate,
              endsOn: target.lessonDate,
              reason: input.reason,
              createdBy: options.actor.userId,
            },
            tx,
          );

          // Урок сразу показывает фактического преподавателя и статус замены.
          await schedule.updateLesson(
            target.id,
            {
              teacherUserId: substitute.id,
              plannedTeacherUserId: target.teacherUserId,
              status: 'replaced',
              isManual: true,
            },
            tx,
          );

          await audit.record(
            {
              action: 'create',
              entityKind: 'substitution',
              entityId: created.id,
              after: {
                lessonId: target.id,
                assignmentId: assignment.id,
                substituteUserId: substitute.id,
                replacedUserId: target.teacherUserId,
                startsOn: created.startsOn,
                reason: created.reason,
              },
            },
            options.actor,
            tx,
          );

          return created;
        });
      }

      const assignment = await requireAssignment(input.assignmentId ?? '');
      const startsOn = input.startsOn ?? today();
      const endsOn = input.endsOn ?? null;

      if (endsOn !== null && startsOn > endsOn) {
        throw new AppError('VALIDATION_FAILED', 'Дата начала позже даты окончания');
      }
      if (startsOn < assignment.startsOn) {
        throw new AppError('VALIDATION_FAILED', 'Замена начинается раньше назначения');
      }
      if (substitute.id === assignment.teacherUserId) {
        throw new AppError('VALIDATION_FAILED', 'Заменяющий совпадает с преподавателем назначения');
      }

      /**
       * Диапазон замены: проверяем каждую дату, когда по шаблону назначения
       * занятие действительно проходит. Пары вне периода действия шаблона и не
       * в свой день недели замены не касаются.
       */
      const entries = await schedule.listEntries({ studyGroupId: assignment.studyGroupId });
      const affected = entries.filter((entry) => entry.assignmentId === assignment.id);

      for (const entry of affected) {
        const dates = datesForEntry(entry, startsOn, endsOn ?? startsOn);
        for (const date of dates) {
          await assertSubstituteFree(substitute.id, entry.id, date, entry.pairNumber);
        }
      }

      return withTransaction(db, options.executor, async (tx) => {
        const created = await schedule.insertSubstitution(
          {
            assignmentId: assignment.id,
            lessonId: null,
            substituteUserId: substitute.id,
            replacedUserId: assignment.teacherUserId,
            startsOn,
            endsOn,
            reason: input.reason,
            createdBy: options.actor.userId,
          },
          tx,
        );

        // Уже порождённые уроки в периоде замены обновляются: иначе заменяющий
        // не увидит занятие в своём расписании, и замена теряет смысл (ADR-032).
        const lessons = await schedule.listLessonsForGroup(
          assignment.studyGroupId,
          startsOn,
          endsOn ?? '9999-12-31',
          tx,
        );

        for (const lesson of lessons) {
          if (lesson.assignmentId !== assignment.id || lesson.status === 'cancelled') continue;

          await schedule.updateLesson(
            lesson.id,
            {
              teacherUserId: substitute.id,
              plannedTeacherUserId: lesson.plannedTeacherUserId ?? lesson.teacherUserId,
              status: 'replaced',
              isManual: true,
            },
            tx,
          );
        }

        await audit.record(
          {
            action: 'create',
            entityKind: 'substitution',
            entityId: created.id,
            after: {
              assignmentId: assignment.id,
              substituteUserId: substitute.id,
              replacedUserId: assignment.teacherUserId,
              startsOn,
              endsOn,
              reason: created.reason,
            },
          },
          options.actor,
          tx,
        );

        return created;
      });
    },

    async deleteSubstitution(id, options) {
      const current = await schedule.findSubstitution(id);
      if (current === null) {
        throw new AppError('NOT_FOUND', 'Замена не найдена');
      }

      return withTransaction(db, options.executor, async (tx) => {
        await schedule.deleteSubstitution(id, tx);

        /**
         * Снятая замена возвращает уроки исходному преподавателю: иначе в уроках
         * и расписании оставался бы заменяющий, а замены уже нет.
         *
         * Замена на урок — один урок; замена на диапазон — все уроки этого
         * назначения в периоде, где стоит заменяющий.
         */
        const affected =
          current.lessonId === null
            ? await schedule.listLessonsForAssignment(
                current.assignmentId,
                current.startsOn,
                current.endsOn ?? '9999-12-31',
                tx,
              )
            : [await schedule.findLesson(current.lessonId, tx)].filter(
                (lesson): lesson is LessonRecord => lesson !== null,
              );

        for (const lesson of affected) {
          if (lesson.teacherUserId !== current.substituteUserId) continue;

          await schedule.updateLesson(
            lesson.id,
            {
              teacherUserId: lesson.plannedTeacherUserId ?? current.replacedUserId,
              plannedTeacherUserId: null,
              status: 'planned',
              isManual: true,
            },
            tx,
          );
        }

        await audit.record(
          {
            action: 'delete',
            entityKind: 'substitution',
            entityId: id,
            before: {
              assignmentId: current.assignmentId,
              lessonId: current.lessonId,
              substituteUserId: current.substituteUserId,
              replacedUserId: current.replacedUserId,
              startsOn: current.startsOn,
              endsOn: current.endsOn,
              reason: current.reason,
              lessonsRestored: affected.length,
            },
          },
          options.actor,
          tx,
        );
      });
    },
  };

  /**
   * Применяет исключение к уже порождённому уроку.
   *
   * Генерация может пройти до появления исключения — тогда урок нужно привести в
   * соответствие: отменить, перенести или подменить преподавателя.
   *
   * Правки помечаются ручными (`isManual`): так повторная генерация не вернёт
   * статус «по плану» и не перезапишет перенос. Обратная сторона — снятое
   * исключение само урок не восстановит: восстановление делает генерация, если
   * исключения на дату уже нет (см. `generateLessons`).
   */
  async function applyExceptionToLesson(
    exception: ScheduleExceptionRecord,
    tx: Executor,
  ): Promise<void> {
    const found = await schedule.findLessonForSlot(
      exception.studyGroupId,
      exception.exceptionDate,
      exception.pairNumber,
      tx,
    );

    if (found === null) return;

    if (exception.action === 'cancel') {
      await schedule.updateLesson(found.id, { status: 'cancelled', isManual: true }, tx);
      return;
    }

    if (exception.action === 'move') {
      const { timeStart, timeEnd } = exception.payload;
      if (typeof timeStart === 'string' && typeof timeEnd === 'string') {
        await schedule.updateLesson(found.id, { timeStart, timeEnd, isManual: true }, tx);
      }
      return;
    }

    const substituteUserId = exception.payload.substituteUserId;
    if (typeof substituteUserId === 'string') {
      await schedule.updateLesson(
        found.id,
        {
          teacherUserId: substituteUserId,
          plannedTeacherUserId: found.plannedTeacherUserId ?? found.teacherUserId,
          status: 'replaced',
          isManual: true,
        },
        tx,
      );
    }
  }

  /**
   * Даты, когда занятие по шаблону действительно проходит.
   *
   * Учитываются день недели, период действия шаблона и запрошенный диапазон.
   */
  function datesForEntry(entry: ScheduleEntryRecord, from: string, to: string): string[] {
    const dates: string[] = [];
    const start = from > entry.validFrom ? from : entry.validFrom;
    const end = entry.validTo !== null && entry.validTo < to ? entry.validTo : to;

    if (start > end) return dates;

    const cursor = new Date(`${start}T00:00:00Z`);
    const last = new Date(`${end}T00:00:00Z`);

    while (cursor.getTime() <= last.getTime()) {
      const iso = cursor.toISOString().slice(0, 10);
      if (dayOfWeekOf(iso) === entry.dayOfWeek) dates.push(iso);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    return dates;
  }
}

/** Типовое время пары для подсказки в интерфейсе. */
export function pairTimeHint(pairNumber: number): { timeStart: string; timeEnd: string } | null {
  return defaultPairTime(pairNumber);
}
