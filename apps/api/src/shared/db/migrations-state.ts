import { readFileSync } from 'node:fs';
import path from 'node:path';

import { migrationsDirectory } from '../paths';
import type { Database } from './client';

/**
 * Состояние миграций для `/api/health` (ROADMAP.md, Этап 0).
 *
 * Применённые миграции считаются по служебной таблице Drizzle, ожидаемое число
 * берётся из журнала `drizzle/meta/_journal.json`. Если журнал недоступен,
 * состояние честно помечается как `unknown`, а не «всё хорошо».
 */

export interface MigrationsState {
  status: 'ok' | 'pending' | 'unknown';
  applied: number;
  pending: number;
}

interface JournalEntry {
  tag?: unknown;
}

interface Journal {
  entries?: unknown;
}

/** Сколько миграций записано в журнале Drizzle. null — журнал недоступен. */
export function readMigrationJournalSize(directory = migrationsDirectory()): number | null {
  try {
    const raw = readFileSync(path.join(directory, 'meta', '_journal.json'), 'utf8');
    const journal = JSON.parse(raw) as Journal;
    if (!Array.isArray(journal.entries)) return null;
    return (journal.entries as JournalEntry[]).length;
  } catch {
    return null;
  }
}

/** Сколько миграций применено к базе. Таблица может отсутствовать — это 0. */
export async function countAppliedMigrations(db: Database): Promise<number> {
  try {
    const rows = await db.sql<{ count: number }[]>`
      select count(*)::int as count from drizzle.__drizzle_migrations
    `;
    return rows[0]?.count ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Насколько схема базы расходится с кодом — или `null`, если всё в порядке.
 *
 * Зачем: однажды на стенде образ API остался старым, а миграции уже применились. Приложение
 * стартовало и падало `500` на входе, потому что вставляло сессию без новой колонки. Сообщение
 * об этом должно появляться **при старте**, а не в браузере у человека.
 *
 * Свежая база (`applied === 0`) — не расхождение: мастер настройки штатно работает на пустой
 * схеме? Нет — мастер ждёт применённых миграций, но и падать до них он не должен. Поэтому ноль
 * не считается ошибкой, о нём лишь предупреждает health.
 */
export function schemaMismatchMessage(applied: number, expected: number | null): string | null {
  if (expected === null) return null;
  if (applied === 0 || applied === expected) return null;

  const direction =
    applied > expected
      ? 'база новее кода: образ приложения устарел'
      : 'код новее базы: миграции не применены';

  return (
    `Схема базы не совпадает с кодом — ${direction}. ` +
    `Применено миграций: ${String(applied)}, в коде: ${String(expected)}. ` +
    'Пересоберите образы (docker compose build --no-cache api migrate web) ' +
    'или примените миграции (npm run migrate).'
  );
}

export async function readMigrationsState(
  db: Database,
  directory = migrationsDirectory(),
): Promise<MigrationsState> {
  const applied = await countAppliedMigrations(db);
  const expected = readMigrationJournalSize(directory);

  if (expected === null) {
    return { status: 'unknown', applied, pending: 0 };
  }

  const pending = Math.max(0, expected - applied);
  return { status: pending === 0 ? 'ok' : 'pending', applied, pending };
}
