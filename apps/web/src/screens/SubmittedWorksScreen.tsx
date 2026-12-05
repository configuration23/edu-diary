import { useState } from 'react';

import { useAssignments, useGroups, useReviewSubmission, useSubmittedWorks } from '../lib/queries';
import { Badge, Button, Field, Select, TextInput } from '../components/ui';
import {
  Page,
  PageHeader,
  PersonList,
  PersonRow,
  QueryState,
  Section,
  Toolbar,
} from '../components/layout';
import type { SessionResponseDto } from '@edu-diary/contracts';

/**
 * «Сданные работы»: таблица класса по заданиям.
 *
 * Учителю нужен не список сдавших, а **таблица**: напротив каждого ученика его ответ или
 * пометка «не сдал». Так видно, кого ещё ждать, — а список сдавших этого не показывает.
 *
 * **Первый экран, собранный по новому каркасу** (Этап 6, шаг 0). Здесь видно, что даёт каркас:
 * страница, шапка с действиями, панель фильтров и строка «кто × значение» берутся готовыми, и в
 * экране не остаётся ни одного случайного отступа.
 *
 * Группа выбирается явно: у преподавателя группы дают его назначения, у администратора —
 * справочник. Без выбора группу взять неоткуда — у преподавателя нет «своих» групп в смысле
 * ученика, и запрос без группы возвращал пусто.
 *
 * Состав группы сервер берёт **на дату урока-срока**: работу проверяют у тех, кто был в группе
 * тогда, а не у тех, кто в ней сейчас.
 */

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Календарная дата, сдвинутая на дни: окно проверки считается от сегодняшнего дня. */
function shiftIso(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function SubmittedWorksScreen({ session }: { session: SessionResponseDto }) {
  /** Администратор выбирает группу из справочника, преподаватель — из своих назначений. */
  const canChooseAnyGroup = session.permissions.some(
    (grant) => grant.permission === 'homework:review' && grant.scope === 'all',
  );
  const isTeacher = !canChooseAnyGroup;

  const groups = useGroups({}, { enabled: canChooseAnyGroup });
  /** Преподавателю свои назначения дают группы — как в «Оценках и посещении». */
  const assignments = useAssignments({}, { enabled: isTeacher });

  const teacherGroups = [
    ...new Map((assignments.data?.items ?? []).map((item) => [item.studyGroupId, item.groupName])),
  ];

  /**
   * «Проверить» — это очередь, а не поиск по дате.
   *
   * Раньше экран требовал **точно знать дату урока-срока**: преподаватель приходил проверять
   * работы и видел пустоту. Теперь по умолчанию показаны все сданные за месяц вокруг
   * сегодняшнего дня, а «Просроченные» — отдельный режим. Группа по умолчанию — все доступные.
   */
  const [groupId, setGroupId] = useState('');
  const [mode, setMode] = useState<'all' | 'overdue'>('all');

  const range =
    mode === 'overdue'
      ? { from: shiftIso(todayIso(), -90), to: shiftIso(todayIso(), -1) }
      : { from: shiftIso(todayIso(), -30), to: shiftIso(todayIso(), 30) };

  const works = useSubmittedWorks({
    ...(groupId === '' ? {} : { studyGroupId: groupId }),
    ...range,
  });

  /**
   * Очередь — только то, что уже сдали.
   *
   * Задания без единой сдачи в проверке не нужны: раньше они занимали весь экран (десятки строк
   * «не сдал»), и добраться до настоящей работы было нельзя.
   */
  const items = (works.data?.items ?? []).filter((item) => item.submittedCount > 0);
  const groupOptions = canChooseAnyGroup
    ? (groups.data?.items ?? []).map((group) => [group.id, group.name] as const)
    : teacherGroups;

  return (
    <Page>
      <PageHeader
        title="Проверить работы"
        description="Очередь на проверку: работы, которые уже сдали. Сначала срочные, срок задания — урок."
      />

      <Toolbar>
        <Field label="Показать">
          <span className="flex gap-2">
            <Button
              tone={mode === 'all' ? 'primary' : 'secondary'}
              type="button"
              id="review-all"
              onClick={() => setMode('all')}
            >
              Все сданные
            </Button>
            <Button
              tone={mode === 'overdue' ? 'primary' : 'secondary'}
              type="button"
              id="review-overdue"
              onClick={() => setMode('overdue')}
            >
              Просроченные
            </Button>
          </span>
        </Field>

        <Field label="Группа">
          <Select
            className="w-full min-w-56 rounded-md border border-border px-3 py-2 text-sm"
            value={groupId}
            onChange={(event) => setGroupId(event.target.value)}
          >
            <option value="">Все группы</option>
            {groupOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      </Toolbar>

      <QueryState
        isLoading={works.isLoading}
        error={works.error}
        isEmpty={items.length === 0}
        emptyText="Пока нечего проверять: за выбранный период сданных работ нет."
        onRetry={() => void works.refetch()}
      >
        {items.map((assignment) => (
          <Section
            key={assignment.assignmentId}
            title={assignment.subjectName}
            description={`${assignment.groupName} · сдать к ${assignment.dueLessonDate} · задано ${assignment.lessonDate}`}
            actions={
              <Badge tone={assignment.submittedCount === 0 ? 'neutral' : 'success'}>
                сдали {assignment.submittedCount} из {assignment.studentCount}
              </Badge>
            }
          >
            <p className="whitespace-pre-wrap text-sm text-foreground">{assignment.text}</p>

            {/*
              Вертикальный список учеников: напротив каждого — его ответ или пометка «не сдал».
              Строка берётся готовая: тот же вид, что в журнале и «Оценках».
            */}
            <PersonList>
              {assignment.rows.map((row) => (
                <PersonRow key={row.studentId} name={row.studentName}>
                  {row.submission === null ? (
                    <Badge tone="neutral">не сдал</Badge>
                  ) : (
                    <>
                      {row.submission.isLate ? (
                        <Badge tone="danger">сдано позже срока</Badge>
                      ) : (
                        <Badge tone="success">сдано</Badge>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {new Date(row.submission.submittedAt).toLocaleDateString('ru-RU')}
                      </span>
                      <ReviewControls submission={row.submission} />
                      {row.submission.files.map((file) => (
                        <a
                          key={file.id}
                          className="text-primary underline"
                          href={`/api/homework/files/${file.id}`}
                          download
                        >
                          {file.originalName}
                        </a>
                      ))}
                    </>
                  )}
                </PersonRow>
              ))}
            </PersonList>

            {/*
              Текст ответа показываем **под** строками: иначе длинный ответ растягивает строку и
              таблица перестаёт читаться построчно.
            */}
            {assignment.rows.some((row) => (row.submission?.text ?? '') !== '') && (
              <div className="flex flex-col gap-1 rounded-md bg-muted p-3">
                {assignment.rows.map((row) =>
                  row.submission === null || row.submission.text === '' ? null : (
                    <p key={row.studentId} className="text-sm">
                      <span className="font-medium text-foreground">{row.studentName}: </span>
                      <span className="whitespace-pre-wrap text-foreground">
                        {row.submission.text}
                      </span>
                    </p>
                  ),
                )}
              </div>
            )}
          </Section>
        ))}
      </QueryState>
    </Page>
  );
}

/**
 * Проверка одной сдачи.
 *
 * Преподаватель отмечает работу проверенной и может оставить комментарий ученику; повторное
 * нажатие снимает отметку. Оценка по-прежнему ставится в журнале — здесь закрывается очередь.
 */
function ReviewControls({
  submission,
}: {
  submission: {
    id: string;
    reviewedAt: string | null;
    reviewedByName: string | null;
    reviewComment: string | null;
  };
}) {
  const review = useReviewSubmission();
  const [comment, setComment] = useState(submission.reviewComment ?? '');
  const [open, setOpen] = useState(false);

  if (submission.reviewedAt !== null) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge tone="success">проверено</Badge>
        {submission.reviewedByName !== null && <span>{submission.reviewedByName}</span>}
        {submission.reviewComment !== null && (
          <span className="whitespace-pre-wrap">{submission.reviewComment}</span>
        )}
        <Button
          tone="secondary"
          type="button"
          disabled={review.isPending}
          onClick={() =>
            void review.mutateAsync({ submissionId: submission.id, reviewed: false, comment: '' })
          }
        >
          Снять
        </Button>
      </span>
    );
  }

  if (!open) {
    return (
      <Button tone="secondary" type="button" onClick={() => setOpen(true)}>
        Проверить
      </Button>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <TextInput
        className="w-64 rounded-md border border-border px-2 py-1 text-sm"
        placeholder="Комментарий ученику"
        value={comment}
        onChange={(event) => setComment(event.target.value)}
      />
      <Button
        type="button"
        disabled={review.isPending}
        onClick={() =>
          void review.mutateAsync({ submissionId: submission.id, reviewed: true, comment })
        }
      >
        Проверено
      </Button>
      <Button tone="secondary" type="button" onClick={() => setOpen(false)}>
        Отмена
      </Button>
    </span>
  );
}
