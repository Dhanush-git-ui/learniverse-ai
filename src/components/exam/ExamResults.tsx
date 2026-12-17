/** The score screen after submission: confirmation cards, feedback banner and the feedback form. */
import { CheckCircle2, FileText, Star, X, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { LinkCandidate } from '@/utils/linkCandidate';
import type { AssessmentResult, Question } from '@/types/assessmentExam';
import { WeeklyResultPanel } from '@/components/dashboard/WeeklyTests';
import type { WeeklyResult } from '@/utils/weeklyTests';

export interface ExamResultsProps {
  assessmentStatus: AssessmentResult['assessment_status'] | null;
  resultsData: any;
  answers: Record<string, string>;
  questions: Question[];
  isUploadedAssessment: boolean;
  /** Weekly and practice tests show the score, marks per week and topics to revise. */
  isWeeklyTest: boolean;
  weeklyResult: WeeklyResult | null;
  guest: LinkCandidate | null;
  rollNumber: string;
  studentName: string;
  assignedRole: string | null;
  feedbackSubmitted: boolean;
  showFeedbackModal: boolean;
  setShowFeedbackModal: (open: boolean) => void;
  feedbackRating: number;
  setFeedbackRating: (rating: number) => void;
  feedbackHoverRating: number;
  setFeedbackHoverRating: (rating: number) => void;
  feedbackComments: string;
  setFeedbackComments: (comments: string) => void;
  isSubmittingFeedback: boolean;
  handleFeedbackSubmit: () => void | Promise<void>;
  /** Clears the finished attempt and shows the landing page again. */ onReturnToLanding: () => void;
}

export function ExamResults(props: ExamResultsProps) {
  const { assessmentStatus, resultsData, answers, questions, isUploadedAssessment, isWeeklyTest, weeklyResult, guest, rollNumber, studentName, assignedRole, feedbackSubmitted, showFeedbackModal, setShowFeedbackModal, feedbackRating, setFeedbackRating, feedbackHoverRating, setFeedbackHoverRating, feedbackComments, setFeedbackComments, isSubmittingFeedback, handleFeedbackSubmit, onReturnToLanding } = props;
  return (
    <div className="max-w-3xl w-full bg-white border border-ink-200 p-8 sm:p-10 rounded-lg space-y-7 animate-fade-in text-ink-900 my-8 text-center">
      {assessmentStatus === 'disqualified' ? (
        <div className="bg-redpen-50 border border-redpen-200 p-6 rounded-md text-center space-y-2">
          <XCircle className="w-14 h-14 text-redpen-700 mx-auto" />
          <h2 className="font-display text-2xl font-semibold tracking-tight text-redpen-800">Assessment Disqualified</h2>
          <p className="text-sm text-ink-700">The server kept your saved answers and recorded the proctoring outcome.</p>
        </div>
      ) : (
        <div className="text-center space-y-3">
          <div className="w-14 h-14 bg-tick-50 border border-tick-200 rounded-lg flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8 text-tick-700" />
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-tight text-ink-950">
            {assessmentStatus === 'auto_submitted' ? 'Time Expired · Saved Answers Submitted' : 'Assessment Submitted'}
          </h2>
          <p className="text-sm text-ink-600 max-w-md mx-auto leading-relaxed">
            {isWeeklyTest
              ? 'Your answers are saved. Your marks for each week are below.'
              : isUploadedAssessment
              ? 'Your responses have been recorded for your instructor.'
              : 'Thank you for completing the Fixly Technical Assessment. Your responses and security telemetry have been recorded securely.'}
          </p>
        </div>
      )}

      {weeklyResult && (
        <section aria-labelledby="weekly-result-heading" className="rounded-md border border-blue-200 bg-blue-50/40 p-5 text-left">
          <h3 id="weekly-result-heading" className="mb-3 font-heading text-base font-semibold text-ink-950">Your result</h3>
          <WeeklyResultPanel result={weeklyResult} />
        </section>
      )}

      {isUploadedAssessment && !isWeeklyTest && typeof resultsData?.total === 'number' && (
        <p className="rounded-md border border-blue-200 bg-blue-50/40 p-4 text-center text-base font-semibold text-ink-950">
          Your marks: {resultsData.total} / {resultsData.max_marks}
          {typeof resultsData.percentage === 'number' && <span className="font-normal text-ink-600"> ({resultsData.percentage}%)</span>}
        </p>
      )}

      {/* Candidate Submission Confirmation Cards (No Marks / Scores Shown) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-left font-mono">
        <div className="bg-paper-card p-4 rounded-md border border-ink-200">
          <span className="text-xs text-ink-600 block font-medium mb-1">Candidate</span>
          <span className="text-sm font-semibold text-ink-950 block truncate">{studentName || 'Candidate'}</span>
        </div>
        <div className="bg-paper-card p-4 rounded-md border border-ink-200">
          <span className="text-xs text-ink-600 block font-medium mb-1">Roll Number</span>
          <span className="text-sm font-semibold text-blue-700 block break-all">{guest?.display_roll || rollNumber || '-'}</span>
        </div>
        <div className="bg-paper-card p-4 rounded-md border border-ink-200">
          <span className="text-xs text-ink-600 block font-medium mb-1">Assigned Track</span>
          <span className="text-xs font-semibold text-ink-950 block truncate">{assignedRole || 'Mobile App Developer Intern'}</span>
        </div>
        <div className="bg-tick-50 p-4 rounded-md border border-tick-200">
          <span className="text-xs text-tick-800 block font-medium mb-1">Attempted</span>
          <span className="text-sm font-semibold text-tick-800 tabular">
            {isUploadedAssessment ? resultsData?.attempted ?? 0 : Object.values(answers).filter(Boolean).length}{' '}
            <span className="text-xs text-tick-700 font-normal">/ {isUploadedAssessment ? resultsData?.question_count ?? 0 : questions.length}</span>
          </span>
        </div>
      </div>

      <div className="bg-white border border-ink-200 rounded-md p-5 text-xs text-left space-y-2 text-ink-700">
        <div className="flex items-center gap-2 text-ink-950 font-heading font-semibold text-sm">
          <FileText className="w-4 h-4 text-blue-700" aria-hidden="true" />
          <span>Next Steps & Evaluation</span>
        </div>
        <p className="text-ink-700 leading-relaxed">
          {isWeeklyTest
            ? 'Revise the topics listed above, then build a practice test on those weeks from My assessments.'
            : isUploadedAssessment
            ? 'Contact your instructor if you have questions about this assessment.'
            : 'Your test responses and code submissions are securely stored in the evaluation database. The Fixly recruitment team and college placement coordinators will assess results and contact shortlisted candidates directly.'}
        </p>
      </div>

      {/* ── Candidate Feedback Status / Action Banner ───────────────────────────── */}
      {feedbackSubmitted ? (
        <div className="bg-tick-50 border border-tick-200 rounded-md p-4 flex items-center justify-between text-xs text-tick-900 animate-fade-in my-4">
          <div className="flex items-center gap-2.5 text-left">
            <div className="w-8 h-8 rounded-md bg-white border border-tick-200 flex items-center justify-center text-tick-700 flex-shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <span className="font-semibold text-ink-950 block text-sm">Feedback Recorded ({feedbackRating} / 5 Stars)</span>
              <span className="text-ink-700">Thank you! Your assessment feedback was submitted successfully.</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowFeedbackModal(true)}
            className="text-tick-800 hover:text-tick-900 font-semibold px-3 py-1.5 rounded-md bg-white border border-tick-200 transition-colors cursor-pointer"
          >
            View Feedback
          </button>
        </div>
      ) : (
        <div className="bg-paper-card border border-ink-200 rounded-md p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-ink-900 animate-fade-in my-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-md bg-white border border-ink-200 flex items-center justify-center text-blue-700 flex-shrink-0">
              <Star className="w-5 h-5 fill-blue-700 text-blue-700" />
            </div>
            <div className="text-left">
              <span className="font-heading font-semibold text-ink-950 block text-sm">How was your assessment experience?</span>
              <span className="text-ink-600">Rate your test flow (1 to 5 stars) and share your comments with the team.</span>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => setShowFeedbackModal(true)}
          >
            Rate Experience
          </Button>
        </div>
      )}

      {/* ── Candidate Feedback Pop-Up Modal ───────────────────────────── */}
      {showFeedbackModal && (
        <div className="fixed inset-0 bg-ink-950/40 backdrop-blur-xs z-[80] flex items-center justify-center p-4">
          <div className="bg-white border border-ink-200 rounded-lg max-w-lg w-full p-6 sm:p-8 animate-scale-in text-ink-900 relative text-left">
            {/* Close 'X' button */}
            <button
              type="button"
              onClick={() => setShowFeedbackModal(false)}
              className="absolute top-5 right-5 w-8 h-8 rounded-md bg-paper-card hover:bg-blue-50 text-ink-600 hover:text-blue-700 flex items-center justify-center transition-colors cursor-pointer"
              aria-label="Close Feedback Popup"
            >
              <X className="w-4 h-4" />
            </button>

            {feedbackSubmitted ? (
              /* Success confirmation state */
              <div className="py-6 text-center space-y-4 animate-scale-in">
                <div className="w-14 h-14 bg-tick-50 border border-tick-200 rounded-lg flex items-center justify-center mx-auto text-tick-700">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-display text-2xl font-semibold text-ink-950 tracking-tight">
                    Thank You for Your Feedback
                  </h3>
                  <p className="text-sm text-ink-600 max-w-sm mx-auto leading-relaxed">
                    Your rating and thoughts have been recorded. We appreciate your valuable input.
                  </p>
                </div>

                <div className="inline-flex items-center gap-2 bg-paper-card border border-ink-200 px-4 py-2 rounded-md text-xs font-semibold text-ink-950">
                  <span className="text-ink-700">Your Rating:</span>
                  <div className="flex text-mark-500">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={`w-4 h-4 ${s <= feedbackRating ? 'fill-mark-400 text-mark-500' : 'text-ink-300'}`}
                      />
                    ))}
                  </div>
                  <span className="font-semibold text-ink-950">({feedbackRating} / 5 Stars)</span>
                </div>

                <div className="pt-3">
                  <Button
                    onClick={() => setShowFeedbackModal(false)}
                    className="w-full py-3 h-auto"
                  >
                    Close Feedback
                  </Button>
                </div>
              </div>
            ) : (
              /* Feedback interactive form in White & Blue */
              <div className="space-y-6">
                {/* Header */}
                <div className="flex items-center gap-3.5 pr-8">
                  <div className="w-11 h-11 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 flex-shrink-0">
                    <Star className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-xs font-mono font-medium text-blue-700 block">
                      Candidate Feedback
                    </span>
                    <h3 className="font-heading text-xl font-semibold text-ink-950 tracking-tight">
                      Rate Your Assessment Experience
                    </h3>
                  </div>
                </div>

                {/* 1 to 5 Star Rating Widget */}
                <div className="bg-paper-card border border-ink-200 rounded-md p-5 text-center space-y-3">
                  <div className="flex items-center justify-center gap-2">
                    {[1, 2, 3, 4, 5].map((star) => {
                      const isHighlighted = (feedbackHoverRating || feedbackRating) >= star;
                      return (
                        <button
                          key={star}
                          type="button"
                          onMouseEnter={() => setFeedbackHoverRating(star)}
                          onMouseLeave={() => setFeedbackHoverRating(0)}
                          onClick={() => setFeedbackRating(star)}
                          className="p-1.5 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/30 transition-transform hover:scale-110 active:scale-95 cursor-pointer"
                          aria-label={`Rate ${star} star`}
                        >
                          <Star
                            className={`w-9 h-9 transition-colors ${
                              isHighlighted
                                ? 'fill-mark-400 text-mark-500'
                                : 'text-ink-300 hover:text-mark-400'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    {feedbackRating === 0 && feedbackHoverRating === 0 ? (
                      <p className="text-xs font-medium text-ink-600">
                        Tap a star to rate from 1 to 5 stars
                      </p>
                    ) : (
                      <div className="animate-fade-in space-y-0.5">
                        <span className="font-semibold text-sm text-blue-900 block">
                          {(feedbackHoverRating || feedbackRating) === 5 && 'Outstanding Experience (5/5)'}
                          {(feedbackHoverRating || feedbackRating) === 4 && 'Very Good Experience (4/5)'}
                          {(feedbackHoverRating || feedbackRating) === 3 && 'Good Experience (3/5)'}
                          {(feedbackHoverRating || feedbackRating) === 2 && 'Fair Experience (2/5)'}
                          {(feedbackHoverRating || feedbackRating) === 1 && 'Needs Improvement (1/5)'}
                        </span>
                        <span className="text-xs text-ink-600">
                          {(feedbackHoverRating || feedbackRating) === 5 && 'Seamless platform, clear questions, and smooth exam flow'}
                          {(feedbackHoverRating || feedbackRating) === 4 && 'Solid test structure, clear interface, and responsive assessment'}
                          {(feedbackHoverRating || feedbackRating) === 3 && 'Standard assessment process with expected test quality'}
                          {(feedbackHoverRating || feedbackRating) === 2 && 'Found some areas challenging or encountered slight friction'}
                          {(feedbackHoverRating || feedbackRating) === 1 && 'Faced technical hurdles or unclear assessment experience'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Optional Comments Box */}
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label className="block text-xs font-semibold text-ink-800">
                      Comments & Suggestions <span className="text-ink-600 font-normal">(Optional)</span>
                    </label>
                    <span className="text-xs text-ink-600 font-mono tabular">
                      {feedbackComments.length} / 500
                    </span>
                  </div>
                  <textarea
                    value={feedbackComments}
                    onChange={(e) => setFeedbackComments(e.target.value.slice(0, 500))}
                    placeholder="Share any thoughts on question difficulty, platform smoothness, or suggestions for the recruitment team... (Optional)"
                    rows={3}
                    className="w-full bg-white border border-ink-300 focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20 rounded-md p-3.5 text-sm text-ink-950 placeholder:text-ink-500 outline-none transition-colors resize-none"
                  />
                </div>

                {/* Action Buttons */}
                <div className="flex items-center gap-3 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowFeedbackModal(false)}
                    className="flex-1 py-3 h-auto"
                  >
                    Skip
                  </Button>

                  <Button
                    type="button"
                    onClick={handleFeedbackSubmit}
                    disabled={isSubmittingFeedback || feedbackRating === 0}
                    className="flex-1 py-3 h-auto"
                  >
                    {isSubmittingFeedback ? (
                      <>
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      <span>Submit Feedback</span>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="pt-2">
        <Button variant="outline" onClick={onReturnToLanding} className="w-full py-3.5 h-auto">
          Return to Landing Portal
        </Button>
      </div>
    </div>
  );
}
