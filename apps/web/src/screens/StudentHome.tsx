import type { HomeworkAssignmentSummaryDto, SessionResponseDto } from '@edu-diary/contracts';
import { useState } from 'react';

import { Alert, Badge, Button, Card, Table, formatDate } from '../components/ui';
import { NewsTeaser } from '../components/NewsTeaser';
import { Page, PageHeader } from '../components/layout';
import { useGradesBySubject } from '../lib/journal-queries';
import { useMyChildren, useMyHomework, useSubmissionState } from '../lib/queries';

/**
 * Дом ученика и законного представителя (согласованный макет, вариант A).
 *
 * Смысл: стартовый экран отвечает на вопрос «что мне делать», а не «вот новости».
 * Три карточки — сегодня, оценки, ближайшие сроки — и таблица «что задано».
 *
 * Родитель видит то же самое; переключатель ребёнка появится, когда у него будет
 * несколько детей (решение отложено до шага «родитель»).
 */

function isoDate(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);

  return date.toISOString().slice(0, 10);
}

function longToday(): string {
  return new Date().toLocaleDateString('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export function StudentHome({ session }: { session: SessionResponseDto }) {
  const today = isoDate();
  const horizon = isoDate(13);

  /**
   * Задания берём на две недели вперёд: «сегодня» — из этой же выборки, а «ближайшие сроки» —
   * то, что позже. Отдельный запрос на каждую карточку дал бы мигание по частям.
   */
  const homework = useMyHomework({ from: today, to: horizon });

  const isStudent = session.user.roles.some((role) => role.code === 'student');
  const isParent = session.user.roles.some((role) => role.code === 'parent');

  /**
   * Переключатель ребёнка: у представителя может быть несколько детей.
   *
   * Активный ребёнок выбирается явно, иначе — первый из списка. Без `studentId` отчёт по оценкам
   * не запрашивается: сервер ответил бы `400` (у представителя нет «своих» оценок).
   */
  const children = useMyChildren(isParent);
  const [childId, setChildId] = useState<string | null>(null);
  const activeChildId = childId ?? children.data?.items[0]?.studentId ?? null;

  const grades = useGradesBySubject(isStudent ? null : activeChildId, {
    enabled: isStudent || activeChildId !== null,
  });

  const items = [...(homework.data?.items ?? [])].sort((left, right) =>
    left.dueLessonDate.localeCompare(right.dueLessonDate),
  );

  const dueToday = items.filter((item) => item.dueLessonDate === today);
  const upcoming = items.filter((item) => item.dueLessonDate > today).slice(0, 3);

  const averages = (grades.data?.subjects ?? [])
    .map((subject) => subject.average)
    .filter((value): value is number => value !== null);
  const average =
    averages.length === 0
      ? null
      : averages.reduce((sum, value) => sum + value, 0) / averages.length;

  return (
    <Page>
      <PageHeader
        title="Здравствуйте"
        description={`${longToday()} · заданий на две недели: ${String(items.length)}`}
      />

      {isParent && children.data !== undefined && children.data.items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Ребёнок:</span>
          {children.data.items.map((child) => (
            <Button
              key={child.studentId}
              type="button"
              tone={activeChildId === child.studentId ? 'primary' : 'secondary'}
              onClick={() => setChildId(child.studentId)}
            >
              {child.fullName}
            </Button>
          ))}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="На сегодня">
          <p className="text-3xl font-semibold tracking-tight">{dueToday.length}</p>
          <p className="text-sm text-muted-foreground">заданий сдать сегодня</p>
          {dueToday.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">На сегодня заданий нет.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {dueToday.slice(0, 3).map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2">
                  <span>{item.subjectName}</span>
                  <Badge tone="warning">сдать</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Оценки">
          {isStudent || activeChildId !== null ? (
            <>
              <p className="text-3xl font-semibold tracking-tight">
                {average === null ? '—' : average.toFixed(1)}
              </p>
              <p className="text-sm text-muted-foreground">средний балл за период</p>
              {average === null && (
                <p className="mt-3 text-sm text-muted-foreground">Оценок пока нет.</p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Оценки ребёнка — в разделе «Оценки и посещение».
            </p>
          )}
        </Card>

        <Card title="Ближайшие сроки">
          <p className="text-3xl font-semibold tracking-tight">{upcoming.length}</p>
          <p className="text-sm text-muted-foreground">заданий на две недели</p>
          {upcoming.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Новых заданий нет.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {upcoming.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">{item.subjectName}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatDate(item.dueLessonDate)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <NewsTeaser />

      {homework.isLoading && (
        <p className="py-6 text-center text-sm text-muted-foreground" role="status">
          Загружаем…
        </p>
      )}
      {homework.isError && <Alert tone="error">Не удалось получить задания.</Alert>}

      {items.length > 0 && (
        <Table head={['Предмет', 'Задание', 'Срок', 'Статус']}>
          {items.map((item) => (
            <HomeworkRow key={item.id} item={item} today={today} />
          ))}
        </Table>
      )}
    </Page>
  );
}

/**
 * Строка задания: статус берётся из сдачи, а не только из даты.
 *
 * Иначе сданная работа продолжала висеть как «есть время» — ученик видел её в списке и
 * не понимал, надо ли что-то делать.
 */
function HomeworkRow({ item, today }: { item: HomeworkAssignmentSummaryDto; today: string }) {
  const state = useSubmissionState(item.id);
  const submitted = (state.data?.own ?? null) !== null;
  const isToday = item.dueLessonDate === today;
  const isLate = item.dueLessonDate < today;

  return (
    <tr>
      <td className="px-3 py-2 align-top font-medium">{item.subjectName}</td>
      <td className="px-3 py-2 align-top">
        <span className="line-clamp-2">{item.text}</span>
      </td>
      <td className="px-3 py-2 align-top text-muted-foreground">
        {isToday ? 'сегодня' : formatDate(item.dueLessonDate)}
      </td>
      <td className="px-3 py-2 align-top">
        {submitted ? (
          <Badge tone="success">сдано</Badge>
        ) : isLate ? (
          <Badge tone="danger">просрочено</Badge>
        ) : isToday ? (
          <Badge tone="warning">сдать</Badge>
        ) : (
          <Badge tone="success">есть время</Badge>
        )}
      </td>
    </tr>
  );
}
