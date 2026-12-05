import { Card } from './ui';
import { Link } from '@tanstack/react-router';

import { useNews } from '../lib/queries';

/**
 * Короткая карточка новостей для дома роли.
 *
 * Дом отвечает на свой вопрос (что делать), но объявления заведения человек должен замечать, не
 * заходя специально в раздел. Поэтому на доме — последняя новость одной карточкой и ссылка на все.
 */
export function NewsTeaser() {
  const news = useNews();
  const latest = news.data?.items[0];

  return (
    <Card
      title="Новости"
      actions={
        <Link to="/news" className="text-sm text-primary underline-offset-2 hover:underline">
          Все новости
        </Link>
      }
    >
      {latest === undefined ? (
        <p className="text-sm text-muted-foreground">
          {news.isLoading ? 'Загружаем…' : 'Новостей пока нет.'}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <p className="font-medium text-foreground">{latest.title}</p>
          <p className="line-clamp-2 text-sm text-muted-foreground">{latest.body}</p>
          <p className="text-xs text-subtle-foreground">{latest.publishedOn}</p>
        </div>
      )}
    </Card>
  );
}
