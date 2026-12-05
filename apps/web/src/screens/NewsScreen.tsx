import { Card } from '../components/ui';
import { Page, PageHeader, QueryState } from '../components/layout';
import { useAbout, useNews } from '../lib/queries';
import { NewsArticle, NewsCollapsedItem } from '../components/NewsList';

/**
 * «Новости» — объявления заведения.
 *
 * Решения владельца: последняя новость показывается **полностью**, предыдущие **сворачиваются до
 * одной строки**. Блок «О заведении» показывается по явной настройке и только если заполнен.
 *
 * Раньше этот экран был запасным содержимым «Обзора» и после домов ролей стал недостижим: ни одна
 * роль его больше не видела. Теперь это отдельный раздел с адресом `/news`, доступный всем, у кого
 * есть право `news:read`.
 */
export function NewsScreen() {
  const news = useNews();
  const about = useAbout();

  const aboutTitle = about.data?.title ?? null;
  const aboutText = about.data?.text ?? null;
  const aboutVisible = about.data?.visible ?? false;
  const hasAbout = (aboutTitle ?? '') !== '' || (aboutText ?? '') !== '';
  const showAbout = aboutVisible && hasAbout;

  const items = news.data?.items ?? [];
  const [latest, ...previous] = items;

  return (
    <Page>
      <PageHeader title="Новости" description="Объявления заведения и сведения о нём." />

      {showAbout && (
        <Card title={aboutTitle ?? 'Об учебном заведении'}>
          {aboutText !== null && <p className="whitespace-pre-wrap text-foreground">{aboutText}</p>}
        </Card>
      )}

      <QueryState
        isLoading={news.isLoading}
        error={news.error}
        isEmpty={items.length === 0}
        emptyText="Новостей пока нет."
        onRetry={() => void news.refetch()}
      >
        {latest !== undefined && <NewsArticle item={latest} />}

        {previous.length > 0 && (
          <Card title="Предыдущие новости">
            <ul className="flex flex-col">
              {previous.map((item) => (
                <NewsCollapsedItem key={item.id} item={item} />
              ))}
            </ul>
          </Card>
        )}
      </QueryState>
    </Page>
  );
}
