import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ADMIN_PASSWORD,
  completeSetup,
  createTestApp,
  createUserAndLogin,
  type TestApp,
} from './helpers/api';
import { createTestDatabase, hasTestDatabase, type TestDatabase } from './helpers/database';

const describeWithDatabase = describe.skipIf(!hasTestDatabase);

function shiftDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

/**
 * Переключатель ребёнка: представитель должен получить **своих** детей.
 *
 * Без этого маршрута родителю пришлось бы открывать справочник учеников, закрытый правом
 * `students:read`, — то есть переключатель был бы невозможен без расширения прав.
 */
describeWithDatabase('дети текущего пользователя', () => {
  let database: TestDatabase;
  let testApp: TestApp;
  let adminCookie: string;
  let parentCookie: string;
  let childName: string;
  let strangerCookie: string;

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

    const student = await testApp.app.inject({
      method: 'POST',
      url: '/api/students',
      headers: { cookie: adminCookie },
      payload: { fullName: 'Ребёнок Переключаев' },
    });
    expect(student.statusCode, student.body).toBe(201);
    const studentId = (student.json() as { id: string }).id;
    childName = 'Ребёнок Переключаев';

    const parent = await createUserAndLogin(testApp.app, adminCookie, {
      username: 'roditel-perekl',
      fullName: 'Родитель Переключаев',
      password: 'semejnyj-dostup-2026',
      roles: ['parent'],
    });
    parentCookie = parent.cookie;

    const link = await testApp.app.inject({
      method: 'POST',
      url: `/api/students/${studentId}/guardians`,
      headers: { cookie: adminCookie },
      payload: { guardianUserId: parent.id, relation: 'father' },
    });
    expect(link.statusCode, link.body).toBe(201);

    const stranger = await createUserAndLogin(testApp.app, adminCookie, {
      username: 'roditel-bez-detey',
      fullName: 'Родитель Бездетный',
      password: 'bezdetnyj-dostup-2026',
      roles: ['parent'],
    });
    strangerCookie = stranger.cookie;
  });

  afterAll(async () => {
    await testApp.close();
    await database.dispose();
  });

  it('представитель видит своего ребёнка', async () => {
    const response = await testApp.app.inject({
      method: 'GET',
      url: '/api/my/children',
      headers: { cookie: parentCookie },
    });

    expect(response.statusCode, response.body).toBe(200);

    const body = response.json() as { items: { studentId: string; fullName: string }[] };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.fullName).toBe(childName);
  });

  it('представитель без привязок получает пустой список, а не чужих детей', async () => {
    const response = await testApp.app.inject({
      method: 'GET',
      url: '/api/my/children',
      headers: { cookie: strangerCookie },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect((response.json() as { items: unknown[] }).items).toHaveLength(0);
  });
});
