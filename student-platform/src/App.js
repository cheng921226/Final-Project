import React, { lazy, Suspense, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Layout from './Layout';

const Home = lazy(() => import('./Home'));
const CourseDetail = lazy(() => import('./CourseDetail'));
const LectureDetail = lazy(() => import('./LectureDetail'));
const Login = lazy(() => import('./Login'));
const Register = lazy(() => import('./Register'));
const Profile = lazy(() => import('./Profile'));
const ReviewMode = lazy(() => import('./ReviewMode'));
const TeacherDashboard = lazy(() => import('./TeacherDashboard'));
const QuestionReview = lazy(() => import('./QuestionReview'));
const Achievements = lazy(() => import('./Achievements'));
const CourseUpload = lazy(() => import('./CourseUpload'));
const CreditSettings = lazy(() => import('./CreditSettings'));
const FinalAssessment = lazy(() => import('./FinalAssessment'));
const TeacherFinalAssessment = lazy(() => import('./TeacherFinalAssessment'));
const Certificate = lazy(() => import('./Certificate'));
const CourseManagement = lazy(() => import('./CourseManagement'));
const PersonnelManagement = lazy(() => import('./PersonnelManagement'));
const ResetPassword = lazy(() => import('./ResetPassword'));
const EnrollmentManagement = lazy(() => import('./EnrollmentManagement'));

function RouteLoading() {
  return (
    <div className="teacher-state" role="status" aria-live="polite">
      <div className="teacher-loader" />
      <p>載入頁面中…</p>
    </div>
  );
}

function LazyPage({ component: Component, ...props }) {
  return <Suspense fallback={<RouteLoading />}><Component {...props} /></Suspense>;
}

function RequireAuth({ children }) {
  const location = useLocation();
  const token = localStorage.getItem('access_token');

  if (!token) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return children;
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem("access_token"));

  return (
    <Router>
      <Routes>
        <Route path="/" element={<Layout token={token} setToken={setToken} />}>
          <Route index element={<LazyPage component={Home} token={token} />} />
          <Route path="course/:id" element={<RequireAuth><LazyPage component={CourseDetail} /></RequireAuth>} />
          <Route path="course/:id/lecture/:lectureId" element={<RequireAuth><LazyPage component={LectureDetail} /></RequireAuth>} />
          <Route path="course/:id/final-assessment" element={<RequireAuth><LazyPage component={FinalAssessment} /></RequireAuth>} />
          <Route path="login" element={<LazyPage component={Login} setToken={setToken} />} />
          <Route path="register" element={<LazyPage component={Register} />} />
          <Route path="reset-password" element={<LazyPage component={ResetPassword} />} />
          <Route path="profile" element={<LazyPage component={Profile} />} />
          <Route path="review" element={<LazyPage component={ReviewMode} />} />
          <Route path="achievements" element={<LazyPage component={Achievements} />} />
          <Route path="certificate/:courseId" element={<LazyPage component={Certificate} />} />
          <Route path="teacher" element={<LazyPage component={TeacherDashboard} />} />
          <Route path="teacher/upload" element={<LazyPage component={CourseUpload} />} />
          <Route path="teacher/questions" element={<LazyPage component={QuestionReview} />} />
          <Route path="teacher/final-assessment" element={<LazyPage component={TeacherFinalAssessment} />} />
          <Route path="teacher/credits" element={<LazyPage component={CreditSettings} />} />
          <Route path="teacher/courses" element={<LazyPage component={CourseManagement} />} />
          <Route path="campus/personnel" element={<RequireAuth><LazyPage component={PersonnelManagement} /></RequireAuth>} />
          <Route path="campus/enrollments" element={<RequireAuth><LazyPage component={EnrollmentManagement} /></RequireAuth>} />
        </Route>
      </Routes>
    </Router>
  );
}
