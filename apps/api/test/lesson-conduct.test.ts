import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN_PASSWORD, completeSetup, createTestApp, type TestApp } from './helpers/api';
import { createTestDatabase, hasTestDatabase, type TestDatabase } from './helpers/database';
import { createLessonContext, factories, injectClient } from './helpers/factories';

const describeWithDatabase = describe.skipIf(!hasTestDatabase);

/** Сдвиг даты на дни: уроки создаём вокруг сегодняшнего дня. */
function shiftDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

interface Json {
  [key: string]: unknown;
}

/**
 * Урок становится «проведённым» сам, по факту заполнения журнала или выдачи ДЗ.
 *
 * Владелец: отдельная кнопка «Провести урок» не нужна — журнал и задание уже означают, что
 * занятие состоялось. Без этой проверки статус мог остаться «по плану» навсегда.
 */
describeWithDatabase('урок проведён автоматически', () => {
  let database: TestDatabase;
  let testApp: TestApp;
  let adminCookie: string;
  let teacherCookie: string;
  let lessonId: string;
  let secondLessonId: string;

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
      run: 'УРОК',
      yearStartsOn: shiftDays(-200),
      yearEndsOn: shiftDays(200),
      withStudent: true,
      lessonDate: shiftDays(-1),
    });

    teacherCookie = created.teacher.cookie;
    lessonId = created.lesson?.id ?? '';

    const second = await testApp.app.inject({
      method: 'POST',
      url: '/api/lessons',
      headers: { cookie: adminCookie },
      payload: {
        studyGroupId: created.group.id,
        subjectId: created.subject.id,
        teacherUserId: created.teacher.id,
        lessonDate: shiftDays(-2),
        pairNumber: 2,
        timeStart: '10:00',
        timeEnd: '11:30',
      },
    });
    expect(second.statusCode, second.body).toBe(201);
    secondLessonId = (second.json() as Json).id as string;
  });

  afterAll(async () => {
    await testApp.close();
    await database.dispose();
  });

  const lessonStatus = async (id: string): Promise<string> => {
    const response = await testApp.app.inject({
      method: 'GET',
      url: `/api/lessons/${id}`,
      headers: { cookie: teacherCookie },
    });
    expect(response.statusCode, response.body).toBe(200);

    return (response.json() as { status: string }).status;
  };

  it('отметка посещаемости переводит урок в «проведён»', async () => {
    expect(await lessonStatus(lessonId)).toBe('planned');

    const response = await testApp.app.inject({
      method: 'POST',
      url: `/api/lessons/${lessonId}/attendance/all-present`,
      headers: { cookie: teacherCookie },
      payload: {},
    });
    expect(response.statusCode, response.body).toBe(200);

    expect(await lessonStatus(lessonId)).toBe('done');
  });

  it('выдача домашнего задания тоже переводит урок в «проведён»', async () => {
    expect(await lessonStatus(secondLessonId)).toBe('planned');

    const response = await testApp.app.inject({
      method: 'POST',
      url: '/api/homework',
      headers: { cookie: teacherCookie },
      payload: { lessonId: secondLessonId, text: 'Прочитать главу и ответить на вопросы' },
    });
    expect(response.statusCode, response.body).toBe(201);

    expect(await lessonStatus(secondLessonId)).toBe('done');
  });
});
