import AdminAssessmentConsole from './AdminAssessmentConsole';
import StudentAssessmentPage from './StudentAssessmentPage';

/**
 * Route `/placement-test`. `?admin=true` opens the admin console; every other URL
 * opens the student exam. The choice is made once per page load, as before.
 */
export default function PlacementAssessment() {
  const isAdmin = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('admin') === 'true';
  return isAdmin ? <AdminAssessmentConsole /> : <StudentAssessmentPage />;
}
