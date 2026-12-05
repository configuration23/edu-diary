-- Проверка решения преподавателем.
--
-- Раньше «проверить работу» означало только прочитать ответ: факт проверки нигде не фиксировался,
-- и очередь на проверку не закрывалась. Теперь у сдачи есть отметка о проверке, кто проверил и
-- комментарий ученику. Оценка по-прежнему ставится в журнале — проверка лишь подтверждает, что
-- работу посмотрели.
alter table homework_submission
  add column if not exists reviewed_at timestamp with time zone,
  add column if not exists reviewed_by_user_id uuid references app_user (id) on delete set null,
  add column if not exists review_comment text;
