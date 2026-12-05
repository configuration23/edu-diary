import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN_PASSWORD, completeSetup, createTestApp, type TestApp } from './helpers/api';
import { createTestDatabase, hasTestDatabase, type TestDatabase } from './helpers/database';
import { createLessonContext, factories, injectClient } from './helpers/factories';

const describeWithDatabase = describe.skipIf(!hasTestDatabase);

/**
 * Проверка сдачи: отметка «проверено», комментарий ученику и снятие отметки.
 *
 * Раньше «проверить работу» означало только прочитать ответ: очередь на проверку не закрывалась,
 * а ученик не узнавал, что работу посмотрели. Оценка по-прежнему ставится в журнале.
 */
interface Json {
  [key: string]: unknown;
}

function shiftDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

describeWithDatabase('проверка сданной работы', () => {
  let database: TestDatabase;
  let testApp: TestApp;
  let adminCookie: string;
  let teacherCookie: string;
  let studentCookie: string;
  let lessonId: string;
  let assignmentId: string;
  let submissionId: string;

  const auth = (cookie: string) => ({ cookie });

  beforeAll(async () => {
    database = await createTestDatabase();
    testApp = await createTestApp(database.db);

    ({ cookie: adminCookie } = await completeSetup(testApp.app, {
      institution: { title: 'Тестовый колледж', shortName: 'ТК', signature: 'Дневник' },
      academicYear: { title: 'Год', startsOn: shiftDays(-200), endsOn: shiftDays(200) },
      period: {
        title: 'Семестр',
        kind: 'semester',
        startsOn: shiftDays(-100),
        endsOn: shiftDays(100),
      },
      admin: { username: 'admin', fullName: 'Администратор', password: ADMIN_PASSWORD },
    }));

    const created = await createLessonContext(factories(injectClient(testApp.app), adminCookie), {
      run: 'СДАЧА',
      yearStartsOn: shiftDays(-200),
      yearEndsOn: shiftDays(200),
      withStudent: true,
      lessonDate: shiftDays(-7),
    });

    lessonId = created.lesson?.id ?? '';
    teacherCookie = created.teacher.cookie;

    const login = await testApp.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        username: created.student?.username ?? '',
        password: created.student?.password ?? '',
      },
    });
    const cookie = login.cookies.find((item) => item.name === 'edu_diary_session');
    studentCookie = cookie === undefined ? '' : `${cookie.name}=${cookie.value}`;

    const assignment = await testApp.app.inject({
      method: 'POST',
      url: '/api/homework',
      headers: auth(teacherCookie),
      payload: { lessonId, text: 'Прочитать главу и ответить на вопросы' },
    });
    expect(assignment.statusCode, assignment.body).toBe(201);
    assignmentId = (assignment.json() as Json).id as string;

    const submitted = await testApp.app.inject({
      method: 'POST',
      url: `/api/homework/${assignmentId}/submission`,
      headers: auth(studentCookie),
      payload: { text: 'Работа сдана, конспект приложен' },
    });
    expect(submitted.statusCode, submitted.body).toBe(201);

    const table = await testApp.app.inject({
      method: 'GET',
      url: `/api/homework/submissions?from=${shiftDays(-14)}&to=${shiftDays(7)}`,
      headers: auth(teacherCookie),
    });
    expect(table.statusCode, table.body).toBe(200);
    const items = (table.json() as { items: Array<{ rows: Array<{ submission: Json | null }> }> })
      .items;
    const row = items.flatMap((item) => item.rows).find((item) => item.submission !== null);
    submissionId = (row?.submission as Json).id as string;
    expect(submissionId).toBeTruthy();
  });

  afterAll(async () => {
    await testApp.close();
    await database.dispose();
  });

  it('преподаватель отмечает работу проверенной и оставляет комментарий', async () => {
    const review = await testApp.app.inject({
      method: 'PATCH',
      url: `/api/homework/submissions/${submissionId}/review`,
      headers: auth(teacherCookie),
      payload: { reviewed: true, comment: 'Хорошо, но добавь пример' },
    });
    expect(review.statusCode, review.body).toBe(200);

    const table = await testApp.app.inject({
      method: 'GET',
      url: `/api/homework/submissions?from=${shiftDays(-14)}&to=${shiftDays(7)}`,
      headers: auth(teacherCookie),
    });
    const items = (
      table.json() as {
        items: Array<{
          rows: Array<{
            submission: {
              id: string;
              reviewedAt: string | null;
              reviewedByName: string | null;
              reviewComment: string | null;
            } | null;
          }>;
        }>;
      }
    ).items;
    const row = items
      .flatMap((item) => item.rows)
      .find((item) => item.submission?.id === submissionId);

    expect(row?.submission?.reviewedAt).not.toBeNull();
    expect(row?.submission?.reviewedByName).toContain('Преподаватель');
    expect(row?.submission?.reviewComment).toBe('Хорошо, но добавь пример');
  });

  it('ученик видит комментарий и отметку в своём задании', async () => {
    const state = await testApp.app.inject({
      method: 'GET',
      url: `/api/homework/${assignmentId}/submission`,
      headers: auth(studentCookie),
    });

    expect(state.statusCode, state.body).toBe(200);
    const own = (state.json() as { own: Json | null }).own;
    expect(own?.reviewedAt).not.toBeNull();
    expect(own?.reviewComment).toBe('Хорошо, но добавь пример');
  });

  it('снятие отметки очищает проверку и комментарий', async () => {
    const review = await testApp.app.inject({
      method: 'PATCH',
      url: `/api/homework/submissions/${submissionId}/review`,
      headers: auth(teacherCookie),
      payload: { reviewed: false, comment: '' },
    });
    expect(review.statusCode, review.body).toBe(200);

    const state = await testApp.app.inject({
      method: 'GET',
      url: `/api/homework/${assignmentId}/submission`,
      headers: auth(studentCookie),
    });
    const own = (state.json() as { own: Json | null }).own;
    expect(own?.reviewedAt).toBeNull();
    expect(own?.reviewComment).toBeNull();
  });

  it('ученик не может проверять работы', async () => {
    const review = await testApp.app.inject({
      method: 'PATCH',
      url: `/api/homework/submissions/${submissionId}/review`,
      headers: auth(studentCookie),
      payload: { reviewed: true, comment: 'сам себя проверил' },
    });

    expect(review.statusCode).toBe(403);
  });
});
