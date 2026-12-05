import type { SessionResponseDto } from '@edu-diary/contracts';

import { isSystemAdmin } from '../lib/access';
import { AdminHome } from './AdminHome';
import { NewsScreen } from './NewsScreen';
import { StudentHome } from './StudentHome';
import { TeacherHome } from './TeacherHome';

/**
 * «Обзор» — дом роли.
 *
 * Решение по ролям: у ученика и представителя это задания, у преподавателя — пары и работы на
 * проверку, у администратора — состояние системы. Новости больше не «запасной дом»: они переехали
 * в отдельный раздел `/news`, иначе после домов ролей их не видел никто.
 *
 * Фолбэк на новости остаётся для роли, у которой нет своего дома (например, будущий директор):
 * лучше показать объявления, чем пустоту.
 */
export function DashboardScreen({ session }: { session: SessionResponseDto }) {
  const isLearner = session.user.roles.some(
    (role) => role.code === 'student' || role.code === 'parent',
  );
  const isTeacher = session.user.roles.some((role) => role.code === 'teacher');

  if (isLearner) return <StudentHome session={session} />;
  if (isTeacher) return <TeacherHome />;
  if (isSystemAdmin(session)) return <AdminHome />;

  return <NewsScreen />;
}
