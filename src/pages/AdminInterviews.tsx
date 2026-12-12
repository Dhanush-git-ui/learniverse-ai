/** Placement cell: schedule AI interview rounds, share the link, and review results and reports. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Copy, Download, Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InterviewReport } from '@/components/interview/InterviewReport';
import { interviewApi } from '@/utils/interviewApi';
import {
  COMPANIES, INTERVIEW_TYPES, TYPE_LABEL,
  type Difficulty, type InterviewRound, type InterviewSession, type InterviewType, type RoundResult,
} from '@/types/interview';

function localInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function when(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

const STATE_STYLE = { open: 'bg-emerald-50 text-emerald-700', upcoming: 'bg-amber-50 text-amber-800', closed: 'bg-slate-100 text-slate-600' };

function RoundForm({ onCreated }: { onCreated: (round: InterviewRound) => void }) {
  const start = new Date(Date.now() + 10 * 60 * 1000);
  const [form, setForm] = useState({
    title: '', type: 'technical' as InterviewType, company: '', role: 'Software Engineer', difficulty: 'medium' as Difficulty,
    question_count: 6, minutes: 30, starts_at: localInput(start), ends_at: localInput(new Date(start.getTime() + 3 * 3600 * 1000)),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof form>) => setForm(f => ({ ...f, ...patch }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onCreated(await interviewApi.admin.createRound({
        ...form, starts_at: new Date(form.starts_at).toISOString(), ends_at: new Date(form.ends_at).toISOString(),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the round.');
    } finally {
      setSaving(false);
    }
  }

  const field = 'w-full rounded-xl border border-slate-300 px-3 py-2 bg-white';
  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-5 grid gap-4 sm:grid-cols-2">
      <label className="space-y-1 text-sm sm:col-span-2">
        <span className="font-medium">Title</span>
        <input required minLength={3} maxLength={120} value={form.title} onChange={e => set({ title: e.target.value })}
               placeholder="GEC technical interview, 3rd year CSE" className={field} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Type</span>
        <select value={form.type} onChange={e => set({ type: e.target.value as InterviewType })} className={field}>
          {INTERVIEW_TYPES.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Company pattern {form.type === 'company' ? '' : '(optional)'}</span>
        <select value={form.company} onChange={e => set({ company: e.target.value })} className={field} required={form.type === 'company'}>
          <option value="">{form.type === 'company' ? 'Choose a company' : 'None'}</option>
          {COMPANIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Role</span>
        <input maxLength={80} value={form.role} onChange={e => set({ role: e.target.value })} className={field} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Difficulty</span>
        <select value={form.difficulty} onChange={e => set({ difficulty: e.target.value as Difficulty })} className={field}>
          <option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Main questions</span>
        <input type="number" min={3} max={12} value={form.question_count} onChange={e => set({ question_count: Number(e.target.value) })} className={field} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Minutes per student</span>
        <input type="number" min={10} max={90} value={form.minutes} onChange={e => set({ minutes: Number(e.target.value) })} className={field} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Opens</span>
        <input type="datetime-local" required value={form.starts_at} onChange={e => set({ starts_at: e.target.value })} className={field} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Closes</span>
        <input type="datetime-local" required value={form.ends_at} onChange={e => set({ ends_at: e.target.value })} className={field} />
      </label>
      {form.type === 'resume' && (
        <p className="text-sm text-slate-600 sm:col-span-2">Each student uploads their own resume before starting.</p>
      )}
      {error && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{error}</p>}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={saving} className="bg-slate-900 hover:bg-slate-800 text-white">
          {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Create round and get link
        </Button>
      </div>
    </form>
  );
}

export default function AdminInterviews() {
  const [rounds, setRounds] = useState<InterviewRound[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<InterviewRound | null>(null);
  const [results, setResults] = useState<RoundResult[]>([]);
  const [viewing, setViewing] = useState<InterviewSession | null>(null);
  const [copied, setCopied] = useState('');
  const [working, setWorking] = useState('');

  const load = useCallback(async () => {
    try {
      setRounds((await interviewApi.admin.rounds()).rounds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load rounds.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function openRound(round: InterviewRound) {
    setSelected(round);
    setResults([]);
    try {
      setResults((await interviewApi.admin.results(round.round_id)).results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load results.');
    }
  }

  async function openSession(id: string, makeReport = false) {
    setWorking(id);
    try {
      setViewing(makeReport ? await interviewApi.admin.makeReport(id) : await interviewApi.admin.session(id));
      if (makeReport && selected) await openRound(selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this interview.');
    } finally {
      setWorking('');
    }
  }

  function link(round: InterviewRound) {
    return `${window.location.origin}/interview/round/${round.round_id}`;
  }

  async function copy(round: InterviewRound) {
    await navigator.clipboard.writeText(link(round));
    setCopied(round.round_id);
    window.setTimeout(() => setCopied(''), 2000);
  }

  if (viewing) {
    return (
      <div className="min-h-screen bg-slate-50">
        <div className="mx-auto max-w-4xl px-5 pt-6">
          <Button variant="outline" size="sm" onClick={() => setViewing(null)}><ArrowLeft className="w-4 h-4 mr-1" />Back to results</Button>
        </div>
        {viewing.report ? <InterviewReport session={viewing} staffView /> : (
          <div className="mx-auto max-w-4xl px-5 py-8 space-y-3">
            <p className="text-slate-700">No report yet. {viewing.candidate_name} answered {viewing.transcript.filter(t => t.role === 'candidate').length} questions.</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-6xl px-5 sm:px-8 pt-10 pb-20 space-y-8">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-ink-900 pb-6">
          <div>
            <Link to="/assessment?admin=true" className="press group inline-flex items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-ink-950">
              <ArrowLeft className="w-4 h-4 transition-transform duration-200 ease-out group-hover:-translate-x-0.5" />Admin console
            </Link>
            <p className="mt-6 label-mono">Placement cell · AI interviews</p>
            <h1 className="mt-2 text-4xl sm:text-5xl font-semibold tracking-[-0.025em] text-ink-950">Interview rounds</h1>
            <p className="mt-3 text-ink-600 max-w-xl">Each signed-in student gets one attempt. Reports arrive here as students finish.</p>
          </div>
          <Button onClick={() => setCreating(v => !v)} className="bg-slate-900 hover:bg-slate-800 text-white">
            <Plus className="w-4 h-4 mr-1" />{creating ? 'Close form' : 'New round'}
          </Button>
        </header>

        {creating && <RoundForm onCreated={round => { setCreating(false); void load(); void openRound(round); }} />}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}

        {loading ? <Loader2 className="w-5 h-5 animate-spin text-slate-500" /> : rounds.length === 0 ? (
          <p className="text-slate-600">No rounds yet. Create one to get a link to share with students.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-600">
                <tr><th className="px-4 py-3">Round</th><th className="px-4 py-3">Window</th><th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Taken</th><th className="px-4 py-3">Average</th><th className="px-4 py-3"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rounds.map(r => (
                  <tr key={r.round_id} className={selected?.round_id === r.round_id ? 'bg-slate-50' : ''}>
                    <td className="px-4 py-3">
                      <button type="button" className="font-medium text-slate-900 hover:underline text-left" onClick={() => void openRound(r)}>{r.title}</button>
                      <span className="block text-xs text-slate-500">{TYPE_LABEL[r.type]}{r.company ? ` · ${r.company}` : ''} · {r.minutes} min</span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{when(r.starts_at)} to {when(r.ends_at)}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_STYLE[r.state]}`}>{r.state}</span></td>
                    <td className="px-4 py-3">{r.taken ?? 0}</td>
                    <td className="px-4 py-3">{r.average_score ?? '-'}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right space-x-2">
                      <Button size="sm" variant="outline" onClick={() => void copy(r)}><Copy className="w-3.5 h-3.5 mr-1" />{copied === r.round_id ? 'Copied' : 'Copy link'}</Button>
                      {r.state !== 'closed' && (
                        <Button size="sm" variant="ghost" onClick={async () => { await interviewApi.admin.closeRound(r.round_id); void load(); }}>Close</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {selected && (
          <section aria-labelledby="results-title" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="results-title" className="text-xl font-semibold text-slate-900">{selected.title}</h2>
                <p className="text-sm text-slate-600 break-all">Student link: {link(selected)}</p>
              </div>
              <Button variant="outline" onClick={() => void interviewApi.admin.downloadCsv(selected.round_id, `${selected.title}-results.csv`)}>
                <Download className="w-4 h-4 mr-1" />Download results (CSV)
              </Button>
            </div>
            {results.length === 0 ? <p className="text-slate-600">Nobody has taken this round yet.</p> : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-slate-600">
                    <tr><th className="px-4 py-3">#</th><th className="px-4 py-3">Student</th><th className="px-4 py-3">Score</th>
                      <th className="px-4 py-3">Verdict</th><th className="px-4 py-3">Answers</th><th className="px-4 py-3">Left page</th><th className="px-4 py-3"><span className="sr-only">Report</span></th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {results.map((r, i) => (
                      <tr key={r.session_id}>
                        <td className="px-4 py-3 text-slate-500">{i + 1}</td>
                        <td className="px-4 py-3"><span className="font-medium text-slate-900">{r.candidate_name || 'Unnamed'}</span>
                          <span className="block text-xs text-slate-500">{r.roll_number} {r.candidate_email}</span></td>
                        <td className="px-4 py-3 font-semibold">{r.overall_score ?? '-'}</td>
                        <td className="px-4 py-3">{r.verdict || (r.status === 'active' ? 'In progress' : 'No report')}</td>
                        <td className="px-4 py-3">{r.questions_answered}</td>
                        <td className={`px-4 py-3 ${r.focus_losses > 2 ? 'text-rose-700 font-semibold' : ''}`}>{r.focus_losses}</td>
                        <td className="px-4 py-3 text-right">
                          {r.status === 'reported' ? (
                            <Button size="sm" variant="outline" onClick={() => void openSession(r.session_id)} disabled={working === r.session_id}>View report</Button>
                          ) : r.status === 'ended' ? (
                            <Button size="sm" variant="outline" onClick={() => void openSession(r.session_id, true)} disabled={working === r.session_id}>
                              {working === r.session_id ? 'Making...' : 'Make report'}
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
