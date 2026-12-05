import { Alert, Card, Table, formatDateTime } from '../components/ui';
import { NewsTeaser } from '../components/NewsTeaser';
import { Page, PageHeader } from '../components/layout';
import { useHealth, useSecurityEvents, useUsers } from '../lib/queries';

/**
 * Дом администратора (согласованный макет, вариант A).
 *
 * Отвечает на вопрос «всё ли в порядке»: состояние системы, доступы, события безопасности.
 * Технические подробности (`/api/health`) видны только вошедшему администратору — снаружи
 * сервер отдаёт лишь `status`.
 */

const SEVERITY_LABELS: Record<string, string> = {
  info: 'информация',
  warning: 'предупреждение',
  critical: 'критично',
};

export function AdminHome() {
  const health = useHealth();
  const users = useUsers({ limit: 200 });
  const events = useSecurityEvents({ acknowledged: false, limit: 10 });

  const checks = health.data?.checks;
  const migrations = checks?.migrations;
  const database = checks?.database;

  const accounts = users.data?.items ?? [];
  const pendingPassword = accounts.filter((user) => user.mustChangePassword).length;
  const inactive = accounts.filter((user) => !user.isActive).length;

  const openEvents = events.data?.items ?? [];

  return (
    <Page>
      <PageHeader
        title="Состояние системы"
        description="Сервер, база, доступы и события безопасности — на одном экране."
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Card title="Система">
          <ul className="flex flex-col gap-1 text-sm">
            <li className="flex items-center justify-between gap-2">
              <span>Сервер</span>
              <span className={health.isError ? 'text-danger' : 'text-success-foreground'}>
                {health.isError ? 'недоступен' : 'работает'}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>База данных</span>
              <span className="text-muted-foreground">
                {database === undefined
                  ? '—'
                  : database.status === 'ok'
                    ? `${String(database.latencyMs ?? 0)} мс`
                    : 'нет связи'}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>Миграции</span>
              <span className="text-muted-foreground">
                {migrations === undefined
                  ? '—'
                  : `${String(migrations.applied)} из ${String(migrations.applied + migrations.pending)}`}
              </span>
            </li>
          </ul>
        </Card>

        <Card title="Доступы">
          <p className="text-3xl font-semibold tracking-tight">{accounts.length}</p>
          <p className="text-sm text-muted-foreground">учётных записей</p>
          <ul className="mt-3 flex flex-col gap-1 text-sm">
            <li className="flex items-center justify-between gap-2">
              <span>Временный пароль</span>
              <span className={pendingPassword > 0 ? 'text-warning-foreground' : 'text-muted'}>
                {pendingPassword}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>Отключены</span>
              <span className="text-muted-foreground">{inactive}</span>
            </li>
          </ul>
        </Card>

        <Card title="События безопасности">
          <p className="text-3xl font-semibold tracking-tight">{openEvents.length}</p>
          <p className="text-sm text-muted-foreground">не разобрано</p>
          {openEvents.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Новых событий нет.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-1 text-sm">
              {openEvents.slice(0, 3).map((event) => (
                <li key={event.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">{event.kind}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {SEVERITY_LABELS[event.severity] ?? event.severity}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <NewsTeaser />

      {events.isLoading && (
        <p className="py-6 text-center text-sm text-muted-foreground" role="status">
          Загружаем…
        </p>
      )}
      {events.isError && <Alert tone="error">Не удалось получить события безопасности.</Alert>}

      {openEvents.length > 0 && (
        <Table head={['Когда', 'Событие', 'Кто', 'Важность']}>
          {openEvents.map((event) => (
            <tr key={event.id}>
              <td className="px-3 py-2 align-top text-muted-foreground">
                {formatDateTime(event.detectedAt)}
              </td>
              <td className="px-3 py-2 align-top">{event.kind}</td>
              <td className="px-3 py-2 align-top">{event.actorName ?? '—'}</td>
              <td className="px-3 py-2 align-top">
                {SEVERITY_LABELS[event.severity] ?? event.severity}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Page>
  );
}
