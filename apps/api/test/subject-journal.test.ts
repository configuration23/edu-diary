import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN_PASSWORD, completeSetup, createTestApp, type TestApp } from './helpers/api';
import { createTestDatabase, hasTestDatabase, type TestDatabase } from './helpers/database';
import { createLessonContext, factories, injectClient } from './helpers/factories';

const describeWithDatabase = describe.skipIf(!hasTestDatabase);

/**
 * Сводный журнал и итоговые оценки за период.
 *
 * Журнал урока показывает одно занятие; преподавателю и завучу нужна картина по предмету:
 * все уроки, все ученики и итог за семестр.
 */
function shiftDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

describeWithDatabase('сводный журнал и итоговые оценки', () => {
  let database: TestDatabase;
  let testApp: TestApp;
  let adminCookie: string;
  let teacherCookie: string;
  let studentCookie: string;
  let groupId: string;
  let subjectId: string;
  let studentId: string;
  let lessonId: string;
  let categoryId: string;
  let periodId: string;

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

    /** Период берём из базы: он создан мастером настройки вместе с годом. */
    const periods = (await database.db.orm.execute(
      sql`select id from period order by starts_on limit 1`,
    )) as unknown as { id: string }[];
    periodId = periods[0]?.id ?? '';

    const created = await createLessonContext(factories(injectClient(testApp.app), adminCookie), {
      run: 'СВОД',
      yearStartsOn: shiftDays(-200),
      yearEndsOn: shiftDays(200),
      withStudent: true,
      lessonDate: shiftDays(-1),
    });

    lessonId = created.lesson?.id ?? '';
    groupId = created.group.id;
    subjectId = created.subject.id;
    studentId = created.student?.id ?? '';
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

    const categories = await testApp.app.inject({
      method: 'GET',
      url: '/api/grade-categories',
      headers: auth(adminCookie),
    });
    categoryId =
      ((categories.json() as { items: Array<{ id: string }> }).items[0]?.id as
        string | undefined) ?? '';

    const grade = await testApp.app.inject({
      method: 'POST',
      url: `/api/lessons/${lessonId}/grades`,
      headers: auth(teacherCookie),
      payload: { studentId, value: '5', categoryId },
    });
    expect(grade.statusCode, grade.body).toBe(201);
  });

  afterAll(async () => {
    await testApp.close();
    await database.dispose();
  });

  const journalUrl = (): string =>
    `/api/journal/subject-journal?studyGroupId=${groupId}&subjectId=${subjectId}&from=${shiftDays(-7)}&to=${shiftDays(7)}`;

  it('преподаватель видит уроки, отметки и пустые итоги', async () => {
    const response = await testApp.app.inject({
      method: 'GET',
      url: journalUrl(),
      headers: auth(teacherCookie),
    });

    expect(response.statusCode, response.body).toBe(200);

    const body = response.json() as {
      period: { id: string };
      lessons: Array<{ lessonId: string }>;
      students: Array<{ studentId: string }>;
      marks: Array<{ studentId: string; value: string | null }>;
      finals: unknown[];
    };

    expect(body.lessons).toHaveLength(1);
    expect(body.students.some((student) => student.studentId === studentId)).toBe(true);
    expect(body.marks.some((mark) => mark.value === '5')).toBe(true);
    expect(body.finals).toEqual([]);
  });

  it('итог за период выставляется и снимается', async () => {
    const set = await testApp.app.inject({
      method: 'PUT',
      url: '/api/journal/final-grades',
      headers: auth(teacherCookie),
      payload: { studyGroupId: groupId, studentId, subjectId, periodId, value: '4' },
    });
    expect(set.statusCode, set.body).toBe(200);

    const withFinal = await testApp.app.inject({
      method: 'GET',
      url: journalUrl(),
      headers: auth(teacherCookie),
    });
    const finals = (
      withFinal.json() as { finals: Array<{ studentId: string; value: string | null }> }
    ).finals;
    expect(finals.find((final) => final.studentId === studentId)?.value).toBe('4');

    const clear = await testApp.app.inject({
      method: 'PUT',
      url: '/api/journal/final-grades',
      headers: auth(teacherCookie),
      payload: { studyGroupId: groupId, studentId, subjectId, periodId, value: null },
    });
    expect(clear.statusCode, clear.body).toBe(200);

    const after = await testApp.app.inject({
      method: 'GET',
      url: journalUrl(),
      headers: auth(teacherCookie),
    });
    expect((after.json() as { finals: unknown[] }).finals).toEqual([]);
  });

  it('ученик не открывает сводный журнал группы', async () => {
    const response = await testApp.app.inject({
      method: 'GET',
      url: journalUrl(),
      headers: auth(studentCookie),
    });

    expect(response.statusCode).toBe(403);
  });
});
