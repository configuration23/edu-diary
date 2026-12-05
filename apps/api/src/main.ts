import { buildApp } from './app';
import { buildAuditService } from './modules/audit';
import { createRolesRepository, createRolesService } from './modules/iam';
import { loadApplicationEnv } from './shared/bootstrap';
import { createDatabase } from './shared/db/client';
import {
  countAppliedMigrations,
  readMigrationJournalSize,
  schemaMismatchMessage,
} from './shared/db/migrations-state';

/**
 * Точка входа API.
 *
 * Секреты проверяются до любых сетевых действий: без них процесс завершается с
 * кодом 1 и понятным сообщением (ROADMAP.md, Этап 0).
 */

async function main(): Promise<void> {
  const env = loadApplicationEnv();
  const db = createDatabase(env.databaseUrl);

  /**
   * Схема и код должны совпадать **до** приёма запросов.
   *
   * Иначе старая сборка API работает с новой базой и падает `500` на первом же изменении
   * колонки — так и случилось на стенде. Лучше не стартовать и сказать, что пересобрать.
   */
  const appliedMigrations = await countAppliedMigrations(db);
  const mismatch = schemaMismatchMessage(appliedMigrations, readMigrationJournalSize());
  if (mismatch !== null) {
    throw new Error(mismatch);
  }

  const app = await buildApp({ env, db });

  // Каталог прав и роли «из коробки» приводятся в соответствие с кодом.
  // Если миграции ещё не применены, приложение всё равно стартует: состояние
  // видно в /api/health, а мастер настройки сообщит о проблеме понятной ошибкой.
  try {
    const roles = createRolesService({
      db,
      roles: createRolesRepository(db),
      audit: buildAuditService(db),
    });
    const result = await roles.syncCatalog();
    app.log.info(result, 'каталог прав синхронизирован');
  } catch (error) {
    app.log.warn({ err: error }, 'каталог прав не синхронизирован: проверьте миграции');
  }

  /**
   * Каталог прав и роли «из коробки» приводятся в соответствие с кодом.
   * Причины оценок синхронизируются при сборке приложения: там уже собраны все
   * зависимости справочника.
   */

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;

    app.log.info({ signal }, 'остановка приложения');
    try {
      await app.close();
      await db.close();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.port, host: env.host });
}

main().catch((error: unknown) => {
  console.error('FATAL: приложение не запустилось');
  console.error(error);
  process.exit(1);
});
