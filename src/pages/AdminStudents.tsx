/** Teacher view of the class: overview, roster, per-student reports, Top-100 and quiz/test results. */
import { Route, Routes } from 'react-router-dom';
import ClassOverview from '@/components/admin/teacher/ClassOverview';
import StudentRoster from '@/components/admin/teacher/StudentRoster';
import StudentReport from '@/components/admin/teacher/StudentReport';
import Top100Insights from '@/components/admin/teacher/Top100Insights';
import QuizzesAndTests from '@/components/admin/teacher/QuizzesAndTests';

export default function AdminStudents() {
  return (
    <Routes>
      <Route index element={<ClassOverview />} />
      <Route path="roster" element={<StudentRoster />} />
      <Route path="report/:roll" element={<StudentReport />} />
      <Route path="top100" element={<Top100Insights />} />
      <Route path="quizzes" element={<QuizzesAndTests />} />
      <Route path="*" element={<ClassOverview />} />
    </Routes>
  );
}
