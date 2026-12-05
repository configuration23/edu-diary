import { describe, expect, it } from 'vitest';

import { schemaMismatchMessage } from '../src/shared/db/migrations-state';

/**
 * Проверка «схема совпадает с кодом» до старта API.
 *
 * Дефект стенда: образ API остался старым, миграции применились, и приложение падало `500`
 * на входе. Теперь такое состояние ловится при старте, а не в браузере у человека.
 */
describe('соответствие схемы базы и кода', () => {
  it('совпадение — расхождения нет', () => {
    expect(schemaMismatchMessage(22, 22)).toBeNull();
  });

  it('база новее кода — просит пересобрать образы', () => {
    const message = schemaMismatchMessage(23, 22);

    expect(message).toContain('база новее кода');
    expect(message).toContain('build --no-cache');
  });

  it('код новее базы — просит применить миграции', () => {
    const message = schemaMismatchMessage(20, 22);

    expect(message).toContain('миграции не применены');
    expect(message).toContain('npm run migrate');
  });

  it('пустая база — не расхождение: мастер настройки должен запуститься', () => {
    expect(schemaMismatchMessage(0, 22)).toBeNull();
  });

  it('журнал недоступен — проверку не проводим', () => {
    expect(schemaMismatchMessage(22, null)).toBeNull();
  });
});
