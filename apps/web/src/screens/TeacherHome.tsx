import { Link } from '@tanstack/react-router';

import { Card, Table, formatDate } from '../components/ui';
import { NewsTeaser } from '../components/NewsTeaser';
import { Page, PageHeader, QueryState } from '../components/layout';
import { useLessons, useSubmittedWorks } from '../lib/queries';

/**
 * Дом преподавателя (согласованный макет, вариант A).
 *
 * Отвечает на вопрос «что у меня сегодня»: пары с кнопкой журнала и работы, которые ждут
 * проверки. Это **дополнение** базы ученика, а не другой дизайн: те же карточки и таблица.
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

export function TeacherHome() {
  const today = isoDate();
  /**
   * Окно вокруг сегодняшнего дня: работы сдают и до срока, и после.
   * Шире недели, иначе «Проверить» показывает ноль, хотя работы есть.
   */
  const since = isoDate(-14);
  const horizon = isoDate(14);

  /**
   * «Свои пары» сервер отдаёт по правам: преподаватель видит занятия, где он ведёт или заменяет.
   * Поэтому параметры не передаём — подставлять `teacherUserId` значило бы доверять клиенту.
   */
  const lessons = useLessons({ from: today, to: today });
  const works = useSubmittedWorks({ from: since, to: horizon });

  const todayLessons = [...(lessons.data?.items ?? [])].sort(
    (left, right) => left.pairNumber - right.pairNumber,
  );
  const assignments = works.data?.items ?? [];
  const submitted = assignments.reduce((sum, item) => sum + item.submittedCount, 0);
  const waiting = assignments.filter((item) => item.submittedCount > 0);

  return (
    <Page>
      <PageHeader
        title="Здравствуйте"
        description={`${longToday()} · пар сегодня: ${String(todayLessons.length)} · сдано работ за неделю: ${String(submitted)}`}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="Сегодня">
          <p className="text-3xl font-semibold tracking-tight">{todayLessons.length}</p>
          <p className="text-sm text-muted-foreground">пар по расписанию</p>
          {todayLessons.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">На сегодня занятий нет.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {todayLessons.slice(0, 3).map((lesson) => (
                <li key={lesson.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {lesson.pairNumber}. {lesson.subjectName}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{lesson.groupName}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Проверить">
          <p className="text-3xl font-semibold tracking-tight">{waiting.length}</p>
          <p className="text-sm text-muted-foreground">заданий со сданными работами</p>
          {waiting.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Сданных работ нет.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {waiting.slice(0, 3).map((item) => (
                <li key={item.assignmentId} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">{item.subjectName}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {item.submittedCount} из {item.studentCount}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Сдано за неделю">
          <p className="text-3xl font-semibold tracking-tight">{submitted}</p>
          <p className="text-sm text-muted-foreground">работ за неделю</p>
          <p className="mt-3 text-sm">
            <Link to="/submitted" className="text-primary underline hover:no-underline">
              Открыть очередь проверки
            </Link>
          </p>
        </Card>
      </div>

      <NewsTeaser />

      <QueryState
        isLoading={lessons.isLoading}
        error={lessons.error}
        isEmpty={todayLessons.length === 0}
        emptyText={`На ${formatDate(today)} занятий нет — неделя видна в «Расписании».`}
        onRetry={() => void lessons.refetch()}
      >
        <Table head={['Пара', 'Время', 'Предмет', 'Группа', 'Кабинет', 'Журнал']}>
          {todayLessons.map((lesson) => (
            <tr key={lesson.id}>
              <td className="px-3 py-2 align-top text-muted-foreground">{lesson.pairNumber}</td>
              <td className="px-3 py-2 align-top text-muted-foreground">
                {lesson.timeStart}–{lesson.timeEnd}
              </td>
              <td className="px-3 py-2 align-top font-medium">{lesson.subjectName}</td>
              <td className="px-3 py-2 align-top">{lesson.groupName}</td>
              <td className="px-3 py-2 align-top text-muted-foreground">
                {lesson.roomName ?? '—'}
              </td>
              <td className="px-3 py-2 align-top">
                <Link
                  to="/lessons/$lessonId"
                  params={{ lessonId: lesson.id }}
                  className="text-primary underline hover:no-underline"
                >
                  Открыть журнал
                </Link>
              </td>
            </tr>
          ))}
        </Table>
      </QueryState>
    </Page>
  );
}
