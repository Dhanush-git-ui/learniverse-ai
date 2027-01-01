import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { PageViewLogger } from "@/utils/activityLog";
import React, { Suspense } from "react";
import { PageLoading } from "@/components/app/PageLoading";
import { ErrorBoundary } from "@/components/app/ErrorBoundary";
import { AdminRoute } from "@/components/app/AdminRoute";
import { AuthGate } from "@/components/app/AuthGate";
import { Analytics } from "@vercel/analytics/react";

// Resilient lazy load helper that handles stale deployment hashes automatically
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    const hasReloaded = window.sessionStorage.getItem('chunk_force_reloaded');
    try {
      const component = await factory();
      window.sessionStorage.removeItem('chunk_force_reloaded');
      return component;
    } catch (error) {
      if (!hasReloaded) {
        window.sessionStorage.setItem('chunk_force_reloaded', 'true');
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
      window.sessionStorage.removeItem('chunk_force_reloaded');
      throw error;
    }
  });
}

const Index = lazyWithRetry(() => import("./pages/Index"));
const TopicsPage = lazyWithRetry(() => import("./pages/TopicsPage"));
const AboutPage = lazyWithRetry(() => import("./pages/AboutPage"));
const HowItWorksPage = lazyWithRetry(() => import("./pages/HowItWorksPage"));
const PlacementAssessment = lazyWithRetry(() => import("./pages/PlacementAssessment"));
const JoinTest = lazyWithRetry(() => import("./pages/JoinTest"));
const TopicDetailPage = lazyWithRetry(() => import("./pages/TopicDetailPage"));
const Top100Codes = lazyWithRetry(() => import("./pages/Top100Codes"));
const StudentDashboard = lazyWithRetry(() => import("./pages/StudentDashboard"));
const AdminAssessmentHub = lazyWithRetry(() => import("./pages/AdminAssessmentHub"));
const NotFound = lazyWithRetry(() => import("./pages/NotFound"));
const InterviewPage = lazyWithRetry(() => import("./pages/InterviewPage"));
const AdminInterviews = lazyWithRetry(() => import("./pages/AdminInterviews"));
const AdminStudents = lazyWithRetry(() => import("./pages/AdminStudents"));
const StartPage = lazyWithRetry(() => import("./pages/StartPage"));
const ReadinessPage = lazyWithRetry(() => import("./pages/ReadinessPage"));
const AdminReadiness = lazyWithRetry(() => import("./pages/AdminReadiness"));
const PrivacyPage = lazyWithRetry(() => import("./pages/PrivacyPage"));


const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <Analytics />
      <BrowserRouter>
        <PageViewLogger />
        <ErrorBoundary>
        <AuthGate>
        <Routes>
          <Route path="/" element={<Suspense fallback={<PageLoading label="Loading..." />}><Index /></Suspense>} />
          <Route path="/topics" element={<Suspense fallback={<PageLoading label="Loading topics..." />}><TopicsPage /></Suspense>} />
          <Route path="/start" element={<Suspense fallback={<PageLoading label="Loading..." />}><StartPage /></Suspense>} />
          <Route path="/privacy" element={<Suspense fallback={<PageLoading label="Loading..." />}><PrivacyPage /></Suspense>} />
          <Route path="/about" element={<Suspense fallback={<PageLoading label="Loading..." />}><AboutPage /></Suspense>} />
          <Route path="/how-it-works" element={<Suspense fallback={<PageLoading label="Loading..." />}><HowItWorksPage /></Suspense>} />
          <Route path="/dashboard" element={<Suspense fallback={<PageLoading label="Loading Dashboard..." />}>
                                             <StudentDashboard />
                                             </Suspense>
                                            } />


          <Route path="/top-100-codes" element={
            <Suspense fallback={<PageLoading label="Loading Coding practice..." />}>
              <Top100Codes />
            </Suspense>
          } />
          
          {/* Lazy loaded routes wrapped in Suspense */}
          <Route path="/topics/:slug" element={
            <Suspense fallback={<PageLoading label="Loading..." />}>
              <TopicDetailPage />
            </Suspense>
          } />
          
          <Route path="/assessment" element={
            <Suspense fallback={<PageLoading label="Loading Assessment..." />}>
              <ErrorBoundary area="assessment">
                <PlacementAssessment />
              </ErrorBoundary>
            </Suspense>
          } />
          
          <Route path="/join/:testId" element={
            <Suspense fallback={<PageLoading label="Loading..." />}>
              <ErrorBoundary area="assessment">
                <JoinTest />
              </ErrorBoundary>
            </Suspense>
          } />

          <Route path="/admin" element={
            <Suspense fallback={<PageLoading label="Loading Admin Suite..." />}>
              <AdminRoute>
                <AdminAssessmentHub />
              </AdminRoute>
            </Suspense>
          } />
          <Route path="/admin/assessments" element={
            <Suspense fallback={<PageLoading label="Loading Admin Suite..." />}>
              <AdminRoute>
                <AdminAssessmentHub />
              </AdminRoute>
            </Suspense>
          } />
          <Route path="/interview" element={
            <Suspense fallback={<PageLoading label="Loading..." />}>
              <ErrorBoundary area="interview"><InterviewPage /></ErrorBoundary>
            </Suspense>
          } />
          <Route path="/interview/round/:roundId" element={
            <Suspense fallback={<PageLoading label="Loading..." />}>
              <ErrorBoundary area="interview"><InterviewPage /></ErrorBoundary>
            </Suspense>
          } />
          <Route path="/readiness/*" element={
            <Suspense fallback={<PageLoading label="Loading your readiness..." />}><ReadinessPage /></Suspense>
          } />
          <Route path="/admin/readiness/*" element={
            <Suspense fallback={<PageLoading label="Loading placement readiness..." />}>
              <AdminRoute><AdminReadiness /></AdminRoute>
            </Suspense>
          } />
          <Route path="/admin/students/*" element={
            <Suspense fallback={<PageLoading label="Loading student analytics..." />}>
              <AdminRoute><AdminStudents /></AdminRoute>
            </Suspense>
          } />
          <Route path="/admin/interviews" element={
            <Suspense fallback={<PageLoading label="Loading..." />}>
              <AdminRoute><AdminInterviews /></AdminRoute>
            </Suspense>
          } />
          {/* Redirect all unmatched or non-existent routes to topics page */}
          <Route path="*" element={<Suspense fallback={<PageLoading />}><NotFound /></Suspense>} />
        </Routes>
        </AuthGate>
        </ErrorBoundary>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
