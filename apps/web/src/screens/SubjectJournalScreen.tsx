import type { SessionResponseDto } from '@edu-diary/contracts';
import { useState } from 'react';

import { Page, PageHeader, QueryState } from '../components/layout';
import { Alert, Field, Select } from '../components/ui';
import { useSetFinalGrade, useSubjectJournal } from '../lib/journal-queries';
import { useAssignments, useGroups, useSubjects } from '../lib/queries';

/**
 * «Сводный журнал»: предмет × ученики × даты.
 *
 * Журнал урока показывает одно занятие. Здесь преподаватель и завуч видят весь предмет за
 * период: уроки по датам, отметки учеников и итог за семестр, который можно выставить прямо в
 * таблице.
 */

function isoToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function shiftIso(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

/** Подпись отметки: оценка, знак или пусто. */
function markLabel(value: string | null, sign: string | null): string {
  if (value !== null) return value;
  if (sign === 'plus') return '+';
  if (sign === 'dot') return '·';
  return '';
}

export function SubjectJournalScreen({ session }: { session: SessionResponseDto }) {
  const canChooseAny = session.permissions.some(
    (grant) => grant.permission === 'academics:read' && grant.scope === 'all',
  );
  const canWrite = session.permissions.some((grant) => grant.permission === 'grades:write');

  const assignments = useAssignments({}, { enabled: !canChooseAny });
  const groups = useGroups({}, { enabled: canChooseAny });
  const subjects = useSubjects();

  /** У преподавателя пары «группа + предмет» дают назначения; у администратора — справочники. */
  const teacherPairs = [
    ...new Map(
      (assignments.data?.items ?? []).map((item) => [
        `${item.studyGroupId}:${item.subjectId}`,
        {
          groupId: item.studyGroupId,
          groupName: item.groupName,
          subjectId: item.subjectId,
          subjectName: item.subjectName,
        },
      ]),
    ).values(),
  ];

  const groupOptions = canChooseAny
    ? (groups.data?.items ?? []).map((group) => ({ id: group.id, name: group.name }))
    : [...new Map(teacherPairs.map((pair) => [pair.groupId, pair])).values()].map((pair) => ({
        id: pair.groupId,
        name: pair.groupName,
      }));

  const subjectOptions = canChooseAny
    ? (subjects.data?.items ?? []).map((subject) => ({ id: subject.id, name: subject.name }))
    : teacherPairs.map((pair) => ({ id: pair.subjectId, name: pair.subjectName }));

  const [groupId, setGroupId] = useState('');
  const [subjectId, setSubjectId] = useState('');

  const activeGroupId = groupId === '' ? (groupOptions[0]?.id ?? '') : groupId;
  const allowedSubjects = canChooseAny
    ? subjectOptions
    : teacherPairs
        .filter((pair) => pair.groupId === activeGroupId)
        .map((pair) => ({ id: pair.subjectId, name: pair.subjectName }));
  const activeSubjectId =
    subjectId === '' || !allowedSubjects.some((item) => item.id === subjectId)
      ? (allowedSubjects[0]?.id ?? '')
      : subjectId;

  const from = shiftIso(isoToday(), -180);
  const to = shiftIso(isoToday(), 180);

  const journal = useSubjectJournal(
    { studyGroupId: activeGroupId, subjectId: activeSubjectId, from, to },
    { enabled: activeGroupId !== '' && activeSubjectId !== '' },
  );

  const setFinal = useSetFinalGrade();
  const data = journal.data;
  const finals = new Map((data?.finals ?? []).map((final) => [final.studentId, final.value]));

  const errorText = journal.isError
    ? String(
        (journal.error as { message?: string } | null)?.message ?? 'Не удалось получить журнал',
      )
    : null;
  const periodMissing = errorText?.includes('период') ?? false;

  return (
    <Page>
      <PageHeader
        title="Сводный журнал"
        description={
          data === undefined
            ? 'Предмет за период: уроки, отметки и итог.'
            : `${data.subject.name} · ${data.group.name} · ${data.period.title}`
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Группа">
          <Select value={activeGroupId} onChange={(event) => setGroupId(event.target.value)}>
            {groupOptions.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Предмет">
          <Select value={activeSubjectId} onChange={(event) => setSubjectId(event.target.value)}>
            {allowedSubjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {periodMissing && (
        <Alert tone="warning">Учебный период не задан — журнал строится по периоду.</Alert>
      )}
      {errorText !== null && !periodMissing && <Alert tone="error">{errorText}</Alert>}
      {setFinal.isError && <Alert tone="error">Не удалось сохранить итог.</Alert>}

      <QueryState
        isLoading={journal.isLoading}
        error={periodMissing ? undefined : journal.error}
        isEmpty={data !== undefined && data.students.length === 0}
        emptyText="В группе нет учеников."
        onRetry={() => void journal.refetch()}
      >
        {data !== undefined && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="sticky left-0 bg-card px-3 py-2 font-medium">Ученик</th>
                  {data.lessons.map((lesson) => (
                    <th
                      key={lesson.lessonId}
                      className="px-2 py-2 text-center font-medium whitespace-nowrap"
                      title={`${lesson.timeStart}–${lesson.timeEnd}`}
                    >
                      {lesson.lessonDate.slice(5)}
                      <span className="block text-xs text-subtle-foreground">
                        {lesson.pairNumber}-я
                      </span>
                    </th>
                  ))}
                  <th className="sticky right-0 bg-card px-3 py-2 text-center font-medium">Итог</th>
                </tr>
              </thead>
              <tbody>
                {data.students.map((student) => (
                  <tr key={student.studentId} className="border-b border-border">
                    <td className="sticky left-0 bg-card px-3 py-2 font-medium whitespace-nowrap">
                      {student.fullName}
                    </td>
                    {data.lessons.map((lesson) => {
                      const mark = data.marks.find(
                        (item) =>
                          item.studentId === student.studentId && item.lessonId === lesson.lessonId,
                      );

                      return (
                        <td
                          key={lesson.lessonId}
                          className="px-2 py-2 text-center"
                          title={mark?.categoryTitle ?? undefined}
                        >
                          {mark === undefined ? '' : markLabel(mark.value, mark.sign)}
                        </td>
                      );
                    })}
                    <td className="sticky right-0 bg-card px-3 py-2 text-center">
                      {canWrite ? (
                        <Select
                          className="w-20 rounded-md border border-border px-2 py-1 text-sm"
                          value={finals.get(student.studentId) ?? ''}
                          disabled={setFinal.isPending}
                          onChange={(event) =>
                            void setFinal.mutateAsync({
                              studyGroupId: data.group.id,
                              studentId: student.studentId,
                              subjectId: data.subject.id,
                              periodId: data.period.id,
                              value: event.target.value === '' ? null : event.target.value,
                            })
                          }
                        >
                          <option value="">—</option>
                          <option value="5">5</option>
                          <option value="4">4</option>
                          <option value="3">3</option>
                          <option value="2">2</option>
                        </Select>
                      ) : (
                        (finals.get(student.studentId) ?? '—')
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </Page>
  );
}
