/** Placement readiness for placement staff. */
import { Navigate, Route, Routes } from 'react-router-dom';
import Institution from '@/components/admin/readiness/Institution';
import Reviews from '@/components/admin/readiness/Reviews';
import SettingsPage from '@/components/admin/readiness/SettingsPage';
import Student from '@/components/admin/readiness/Student';
import Students from '@/components/admin/readiness/Students';

export default function AdminReadiness() {
  return (
    <Routes>
      <Route index element={<Institution />} />
      <Route path="students" element={<Students />} />
      <Route path="students/:key" element={<Student />} />
      <Route path="reviews" element={<Reviews />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<Navigate to="/admin/readiness" replace />} />
    </Routes>
  );
}
