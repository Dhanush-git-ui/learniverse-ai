/** The score screen after submission: confirmation cards, feedback banner and the feedback form. */
import { CheckCircle2, Sparkles, Star, X, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { LinkCandidate } from '@/utils/linkCandidate';
import type { AssessmentResult, Question } from '@/types/assessmentExam';

export interface ExamResultsProps {
  assessmentStatus: AssessmentResult['assessment_status'] | null;
  resultsData: any;
  answers: Record<string, string>;
  questions: Question[];
  isUploadedAssessment: boolean;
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
  const { assessmentStatus, resultsData, answers, questions, isUploadedAssessment, guest, rollNumber, studentName, assignedRole, feedbackSubmitted, showFeedbackModal, setShowFeedbackModal, feedbackRating, setFeedbackRating, feedbackHoverRating, setFeedbackHoverRating, feedbackComments, setFeedbackComments, isSubmittingFeedback, handleFeedbackSubmit, onReturnToLanding } = props;
  return (
    <div className="max-w-3xl w-full bg-white border border-slate-200 p-8 sm:p-10 rounded-3xl shadow-2xl shadow-blue-950/5 space-y-7 animate-fade-in text-slate-800 my-8 text-center">
      {assessmentStatus === 'disqualified' ? (
        <div className="bg-rose-50 border border-rose-200 p-6 rounded-2xl text-center space-y-2">
          <XCircle className="w-16 h-16 text-rose-600 mx-auto animate-pulse" />
          <h2 className="text-2xl font-extrabold tracking-tight text-rose-700">Assessment Disqualified</h2>
          <p className="text-sm text-slate-600">The server kept your saved answers and recorded the proctoring outcome.</p>
        </div>
      ) : (
        <div className="text-center space-y-3">
          <div className="w-16 h-16 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-center mx-auto shadow-sm">
            <CheckCircle2 className="w-9 h-9 text-emerald-600" />
          </div>
          <h2 className="text-3xl font-black tracking-tight text-slate-900">
            {assessmentStatus === 'auto_submitted' ? 'Time Expired · Saved Answers Submitted' : 'Assessment Submitted'}
          </h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
            {isUploadedAssessment
              ? 'Your responses have been recorded for your instructor.'
              : 'Thank you for completing the Fixly Technical Assessment. Your responses and security telemetry have been recorded securely.'}
          </p>
        </div>
      )}

      {/* Candidate Submission Confirmation Cards (No Marks / Scores Shown) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-left font-mono">
        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
          <span className="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-1">Candidate</span>
          <span className="text-sm font-extrabold text-slate-900 block truncate">{studentName || 'Candidate'}</span>
        </div>
        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
          <span className="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-1">Roll Number</span>
          <span className="text-sm font-extrabold text-blue-600 block break-all">{guest?.display_roll || rollNumber || '-'}</span>
        </div>
        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
          <span className="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-1">Assigned Track</span>
          <span className="text-xs font-extrabold text-slate-900 block truncate">{assignedRole || 'Mobile App Developer Intern'}</span>
        </div>
        <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-200">
          <span className="text-[10px] text-emerald-700 block uppercase font-bold tracking-wider mb-1">Attempted</span>
          <span className="text-sm font-extrabold text-emerald-800">
            {isUploadedAssessment ? resultsData?.attempted ?? 0 : Object.values(answers).filter(Boolean).length}{' '}
            <span className="text-xs text-emerald-600 font-normal">/ {isUploadedAssessment ? resultsData?.question_count ?? 0 : questions.length}</span>
          </span>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 text-xs text-left space-y-2 text-slate-700 shadow-xs">
        <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
          <span>📋</span>
          <span>Next Steps & Evaluation</span>
        </div>
        <p className="text-slate-600 leading-relaxed">
          {isUploadedAssessment
            ? 'Contact your instructor if you have questions about this assessment.'
            : 'Your test responses and code submissions are securely stored in the evaluation database. The Fixly recruitment team and college placement coordinators will assess results and contact shortlisted candidates directly.'}
        </p>
      </div>

      {/* ── Candidate Feedback Status / Action Banner (White & Blue Theme) ───────────────────────────── */}
      {feedbackSubmitted ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between text-xs text-emerald-900 shadow-sm animate-fade-in my-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-100 border border-emerald-300 flex items-center justify-center text-emerald-700 flex-shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-slate-900 block text-sm">Feedback Recorded ({feedbackRating} / 5 Stars)</span>
              <span className="text-slate-600">Thank you! Your assessment feedback was submitted successfully.</span>
            </div>
          </div>
          <button
            onClick={() => setShowFeedbackModal(true)}
            className="text-emerald-700 hover:text-emerald-900 font-bold px-3 py-1.5 rounded-lg bg-white border border-emerald-200 hover:bg-emerald-50 transition-all shadow-sm cursor-pointer"
          >
            View Feedback
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-4.5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-900 shadow-xs animate-fade-in my-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-blue-600 flex-shrink-0">
              <Star className="w-5 h-5 fill-blue-600 text-blue-600" />
            </div>
            <div className="text-left">
              <span className="font-extrabold text-slate-900 block text-sm">How was your assessment experience?</span>
              <span className="text-slate-500">Rate your test flow (1 to 5 stars) and share your comments with the team.</span>
            </div>
          </div>
          <button
            onClick={() => setShowFeedbackModal(true)}
            className="bg-black hover:bg-slate-800 text-white font-bold px-5 py-2.5 rounded-xl transition-all border border-black shadow-sm flex items-center gap-2 flex-shrink-0 cursor-pointer text-xs"
          >
            <span>Rate Experience</span>
            <Sparkles className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ── Candidate Feedback Pop-Up Modal (White & Blue Theme) ───────────────────────────── */}
      {showFeedbackModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl shadow-2xl max-w-lg w-full p-6 sm:p-8 animate-scale-in text-slate-800 relative text-left">
            {/* Close 'X' button */}
            <button
              onClick={() => setShowFeedbackModal(false)}
              className="absolute top-5 right-5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-all cursor-pointer"
              aria-label="Close Feedback Popup"
            >
              <X className="w-4 h-4" />
            </button>

            {feedbackSubmitted ? (
              /* Success confirmation state */
              <div className="py-6 text-center space-y-4 animate-scale-in">
                <div className="w-16 h-16 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-center mx-auto text-emerald-600 shadow-sm">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center justify-center gap-2">
                    <span>Thank You for Your Feedback!</span>
                    <Sparkles className="w-5 h-5 text-amber-500 animate-pulse" />
                  </h3>
                  <p className="text-sm text-slate-600 max-w-sm mx-auto leading-relaxed">
                    Your rating and thoughts have been recorded. We appreciate your valuable input!
                  </p>
                </div>

                <div className="inline-flex items-center gap-2 bg-white border border-slate-200 px-4 py-2 rounded-xl text-xs font-semibold text-slate-900 shadow-xs">
                  <span className="text-slate-600">Your Rating:</span>
                  <div className="flex text-amber-400">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={`w-4 h-4 ${s <= feedbackRating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`}
                      />
                    ))}
                  </div>
                  <span className="font-bold text-slate-900">({feedbackRating} / 5 Stars)</span>
                </div>

                <div className="pt-3">
                  <Button
                    onClick={() => setShowFeedbackModal(false)}
                    className="w-full bg-black hover:bg-slate-800 text-white font-bold py-3.5 rounded-xl border border-black shadow-sm text-sm transition-all cursor-pointer"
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
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-blue-600 shadow-sm flex-shrink-0">
                    <Sparkles className="w-6 h-6 animate-pulse" />
                  </div>
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block">
                      Candidate Feedback
                    </span>
                    <h3 className="text-xl font-extrabold text-slate-900 tracking-tight">
                      Rate Your Assessment Experience
                    </h3>
                  </div>
                </div>

                {/* 1 to 5 Star Rating Widget (Initially Empty) */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-center space-y-3">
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
                          className="p-1.5 rounded-xl focus:outline-none transition-all duration-200 transform hover:scale-125 active:scale-95 cursor-pointer"
                          aria-label={`Rate ${star} star`}
                        >
                          <Star
                            className={`w-10 h-10 transition-all duration-200 ${
                              isHighlighted
                                ? 'fill-amber-400 text-amber-400 drop-shadow-[0_0_10px_rgba(251,191,36,0.6)] animate-star-pop'
                                : 'text-slate-300 hover:text-amber-300'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    {feedbackRating === 0 && feedbackHoverRating === 0 ? (
                      <p className="text-xs font-semibold text-slate-500">
                        Tap a star to rate from 1 to 5 stars
                      </p>
                    ) : (
                      <div className="animate-fade-in space-y-0.5">
                        <span className="font-extrabold text-sm text-blue-900 block">
                          {(feedbackHoverRating || feedbackRating) === 5 && '🌟 Outstanding Experience (5/5)'}
                          {(feedbackHoverRating || feedbackRating) === 4 && '😊 Very Good Experience (4/5)'}
                          {(feedbackHoverRating || feedbackRating) === 3 && '🙂 Good Experience (3/5)'}
                          {(feedbackHoverRating || feedbackRating) === 2 && '😐 Fair Experience (2/5)'}
                          {(feedbackHoverRating || feedbackRating) === 1 && '🙁 Needs Improvement (1/5)'}
                        </span>
                        <span className="text-xs text-slate-500">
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
                    <label className="block text-xs font-bold text-slate-700">
                      Comments & Suggestions <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <span className="text-[11px] text-slate-400 font-mono">
                      {feedbackComments.length} / 500
                    </span>
                  </div>
                  <textarea
                    value={feedbackComments}
                    onChange={(e) => setFeedbackComments(e.target.value.slice(0, 500))}
                    placeholder="Share any thoughts on question difficulty, platform smoothness, or suggestions for the recruitment team... (Optional)"
                    rows={3}
                    className="w-full bg-slate-50 border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 rounded-2xl p-3.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all resize-none shadow-sm"
                  />
                </div>

                {/* Action Buttons */}
                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowFeedbackModal(false)}
                    className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-3 rounded-xl text-sm transition-all cursor-pointer border border-slate-200"
                  >
                    Skip
                  </button>

                  <button
                    type="button"
                    onClick={handleFeedbackSubmit}
                    disabled={isSubmittingFeedback || feedbackRating === 0}
                    className="flex-1 bg-black hover:bg-slate-800 disabled:opacity-40 text-white font-bold py-3 rounded-xl text-sm border border-black shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {isSubmittingFeedback ? (
                      <>
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      <>
                        <span>Submit Feedback</span>
                        <Sparkles className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="pt-2">
        <Button onClick={onReturnToLanding} className="w-full bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-3.5 px-6 rounded-xl border border-slate-300 text-sm transition-all">
          Return to Landing Portal
        </Button>
      </div>
    </div>
  );
}
