-- Итоговые оценки за период.
--
-- Текущие отметки есть в журнале урока, а итог за семестр выставлялся только «в голове»: не было
-- ни хранения, ни экрана. Таблица хранит один итог на «ученик × предмет × период»; значение
-- `null` в строке не хранится — снятие итога удаляет строку.
create table if not exists period_grade (
  id uuid primary key,
  student_id uuid not null references student (id) on delete cascade,
  subject_id uuid not null references subject (id) on delete cascade,
  period_id uuid not null references period (id) on delete cascade,
  value text not null check (value in ('2', '3', '4', '5')),
  comment text,
  updated_by_user_id uuid references app_user (id) on delete set null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

create unique index if not exists period_grade_slot_key
  on period_grade (student_id, subject_id, period_id);
