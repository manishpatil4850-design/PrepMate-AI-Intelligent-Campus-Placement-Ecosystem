import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  EyeOff,
  GraduationCap,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  UploadCloud,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { SAMPLE_TPO_COHORT } from '../data/curatedData';
import { aggregateTpoMetrics } from '../utils/improvement';
import type { StudentCohortMetricRecord } from '../types';

const DEPARTMENT_ABBREVIATIONS: Record<string, string> = {
  'Computer Science & Engineering': 'CSE',
  'Computer Science': 'CS',
  'Information Technology': 'IT',
  'AI & Data Science': 'AI & DS',
  'Artificial Intelligence & Data Science': 'AI & DS',
  'Electronics & Telecommunication': 'ECE',
  'Electronics & Communication': 'ECE',
  'Electrical Engineering': 'EE',
  'Mechanical Engineering': 'Mech',
  'Civil Engineering': 'Civil',
};

function abbreviateDepartment(dept: string): string {
  if (DEPARTMENT_ABBREVIATIONS[dept]) return DEPARTMENT_ABBREVIATIONS[dept];
  if (dept.length <= 10) return dept;
  return `${dept.slice(0, 9)}…`;
}

function recommendIntervention(student: StudentCohortMetricRecord): string {
  if (student.completedCategories < 3) {
    return 'Complete baseline Resume, Aptitude & Mock Interview diagnostics';
  }
  const scores: Array<{ label: string; val: number }> = [
    { label: 'DSA Bootcamp & Daily Coding', val: student.dsaScore ?? 0 },
    { label: 'Timed Aptitude Workshop', val: student.aptitudeScore ?? 0 },
    { label: 'Technical Mock Interview Clinic', val: student.technicalScore ?? 0 },
    { label: 'HR & Communication Coaching', val: student.interviewScore ?? 0 },
    { label: 'ATS Resume Review Session', val: student.resumeScore ?? 0 },
  ];
  scores.sort((a, b) => a.val - b.val);
  return scores[0].label;
}

export function TpoAnalyticsView() {
  const {
    user,
    isDemoMode,
    isTpoAuthorized,
    demoTpoAccess,
    setDemoTpoAccess,
    tpoCohortMetrics,
    tpoCohortLoading,
    syncOwnCohortMetric,
    refreshTpoCohortMetrics,
    notify,
    theme,
  } = useApp();

  const [includeSampleCohort, setIncludeSampleCohort] = useState<boolean>(
    tpoCohortMetrics.length < 3
  );
  const [selectedDept, setSelectedDept] = useState<string>('All Departments');
  const [riskFilter, setRiskFilter] = useState<'at_risk' | 'all'>('at_risk');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncingOwn, setSyncingOwn] = useState(false);

  const combinedRecords = useMemo<StudentCohortMetricRecord[]>(() => {
    const liveIds = new Set(tpoCohortMetrics.map((r) => r.userId));
    if (!includeSampleCohort) return tpoCohortMetrics;
    const sampleFiltered = SAMPLE_TPO_COHORT.filter((s) => !liveIds.has(s.userId));
    return [...tpoCohortMetrics, ...sampleFiltered];
  }, [tpoCohortMetrics, includeSampleCohort]);

  const analytics = useMemo(() => aggregateTpoMetrics(combinedRecords), [combinedRecords]);

  const departments = useMemo(() => {
    const set = new Set<string>(combinedRecords.map((r) => r.department));
    return ['All Departments', ...Array.from(set).sort()];
  }, [combinedRecords]);

  const filteredStudents = useMemo(() => {
    const base =
      riskFilter === 'at_risk' ? analytics.studentsNeedingTraining : combinedRecords;
    const q = searchQuery.trim().toLowerCase();
    return base.filter((s) => {
      if (selectedDept !== 'All Departments' && s.department !== selectedDept) return false;
      if (q) {
        const hay = `${s.studentCode} ${s.department} ${s.targetRole} ${s.missingSkills.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [analytics.studentsNeedingTraining, combinedRecords, riskFilter, selectedDept, searchQuery]);

  const handleSyncSelf = async () => {
    setSyncingOwn(true);
    try {
      await syncOwnCohortMetric();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Could not sync anonymized metrics.');
    } finally {
      setSyncingOwn(false);
    }
  };

  // RBAC Gate for unauthorized users
  if (!isTpoAuthorized) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-semibold text-slate-900 dark:text-white">
            Authorized Faculty & Placement Officer Access Required
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            The TPO Analytics Dashboard is restricted via Firestore Role-Based Access Control (RBAC). Only verified institutional accounts registered in{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">
              tpo_officers
            </code>{' '}
            or{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">
              admins
            </code>{' '}
            can query campus-wide anonymized metrics.
          </p>

          <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-left text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
            <p className="font-semibold text-slate-800 dark:text-slate-200">
              Student Privacy Guarantee
            </p>
            <p className="mt-1">
              Student names, email addresses, and raw PDF resumes remain strictly private inside owner-only collections. TPO analytics operate exclusively on anonymized student codes (e.g., CSE-27-1042) with opt-out controls in Profile Settings.
            </p>
          </div>

          {isDemoMode && (
            <div className="mt-6 flex justify-center">
              <button
                type="button"
                onClick={() => setDemoTpoAccess(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <ShieldCheck className="h-4 w-4" />
                Switch to Authorized TPO Officer Demo View
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              Authorized TPO / Faculty Role
            </span>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              <EyeOff className="h-3.5 w-3.5" />
              Zero-PII Anonymized Analytics
            </span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            TPO Campus Placement Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Aggregate campus readiness, department-wise benchmarks, common skill gaps, and anonymized identification of students needing additional training.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDemoMode && (
            <button
              type="button"
              onClick={() => setDemoTpoAccess(!demoTpoAccess)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#0e1529] dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Test Unauthorized Student View
            </button>
          )}
          <button
            type="button"
            onClick={handleSyncSelf}
            disabled={syncingOwn}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#0e1529] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <UploadCloud className="h-3.5 w-3.5 text-indigo-500" />
            {syncingOwn ? 'Syncing...' : 'Sync My Anonymized Metric'}
          </button>
          {user && (
            <button
              type="button"
              onClick={refreshTpoCohortMetrics}
              disabled={tpoCohortLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${tpoCohortLoading ? 'animate-spin' : ''}`} />
              Refresh Live Cohort
            </button>
          )}
        </div>
      </div>

      {/* Privacy & Data Source Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#0e1529]">
        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>
            Privacy protected: student names, emails, and resumes are excluded from{' '}
            <code className="font-mono text-[11px]">placement_cohort_metrics</code>. Showing{' '}
            <strong className="text-slate-900 dark:text-white">{tpoCohortMetrics.length} live</strong>
            {includeSampleCohort ? ` + ${combinedRecords.length - tpoCohortMetrics.length} clearly labeled sample cohort` : ''} records.
          </span>
        </div>

        <label className="flex shrink-0 items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={includeSampleCohort}
            onChange={(e) => setIncludeSampleCohort(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-indigo-600"
          />
          <span>Include Sample Campus Cohort</span>
        </label>
      </div>

      {/* 4 Aggregate KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Students Tracked</span>
            <Users className="h-4 w-4 text-indigo-500" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {analytics.totalStudents}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {analytics.assessedStudents} with active scores
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Avg Campus Readiness</span>
            <GraduationCap className="h-4 w-4 text-violet-500" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {analytics.averageReadiness === null ? '—' : `${analytics.averageReadiness}/100`}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Across {analytics.departmentBreakdown.length} departments
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Placement-Ready (≥ 75)</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {analytics.placementReadyCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {analytics.totalStudents > 0
              ? `${Math.round((analytics.placementReadyCount / analytics.totalStudents) * 100)}% of tracked cohort`
              : 'No records'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Needs Additional Training</span>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {analytics.needsTrainingCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Score &lt; 60 or &lt; 3 pillars done
          </p>
        </div>
      </div>

      {/* Charts: Department-Wise Readiness & Common Skill Gaps */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Department-Wise Readiness
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Average placement readiness score across academic branches.
              </p>
            </div>
            <Building2 className="h-4 w-4 text-slate-400" />
          </div>

          {analytics.departmentBreakdown.length === 0 ? (
            <div className="flex h-60 items-center justify-center text-xs text-slate-500">
              No cohort data available. Sync student metrics or enable sample cohort data.
            </div>
          ) : (
            <div className="mt-4 h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.departmentBreakdown.map((d) => ({
                    ...d,
                    shortDept: abbreviateDepartment(d.department),
                  }))}
                  margin={{ top: 10, right: 16, left: -16, bottom: 10 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={theme === 'dark' ? '#1e293b' : '#e2e8f0'}
                  />
                  <XAxis
                    dataKey="shortDept"
                    interval={0}
                    tick={{ fontSize: 11, fill: theme === 'dark' ? '#94a3b8' : '#64748b' }}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: theme === 'dark' ? '#94a3b8' : '#64748b' }}
                  />
                  <Tooltip
                    labelFormatter={(_label, payload) =>
                      payload?.[0]?.payload?.department ?? String(_label)
                    }
                    contentStyle={{
                      backgroundColor: theme === 'dark' ? '#0f172a' : '#ffffff',
                      borderColor: theme === 'dark' ? '#1e293b' : '#e2e8f0',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="averageReadiness"
                    name="Avg Readiness"
                    fill="#6366f1"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={44}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529] lg:col-span-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Most Common Campus Skill Gaps
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Highest-frequency missing role skills to guide campus workshops and bootcamps.
            </p>
          </div>

          {analytics.commonSkillGaps.length === 0 ? (
            <div className="flex h-60 items-center justify-center text-xs text-slate-500">
              No common skill gaps recorded yet.
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {analytics.commonSkillGaps.slice(0, 7).map((gap) => (
                <div key={gap.skill}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {gap.skill}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {gap.studentCount} students ({gap.percentOfCohort}%)
                    </span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-violet-500"
                      style={{ width: `${Math.min(100, gap.percentOfCohort)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Students Needing Additional Training Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0e1529]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Training Intervention Roster (Anonymized)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Identifies cohorts needing targeted mentorship using privacy-safe student codes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, role, skill..."
                className="rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <select
              aria-label="Filter by department"
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700">
              <button
                type="button"
                onClick={() => setRiskFilter('at_risk')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  riskFilter === 'at_risk'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Needs Training ({analytics.needsTrainingCount})
              </button>
              <button
                type="button"
                onClick={() => setRiskFilter('all')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  riskFilter === 'all'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All ({combinedRecords.length})
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="pb-2.5 font-medium">Anonymized ID</th>
                <th className="pb-2.5 font-medium">Department</th>
                <th className="pb-2.5 font-medium">Target Role</th>
                <th className="pb-2.5 font-medium">Readiness</th>
                <th className="pb-2.5 font-medium">Top Missing Skills</th>
                <th className="pb-2.5 font-medium">Suggested Training Track</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No students match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((student) => (
                  <tr key={student.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                    <td className="py-3 pr-3 font-mono font-semibold text-slate-900 dark:text-white">
                      <div>{student.studentCode}</div>
                      <span className="text-[10px] font-normal text-slate-400">
                        {student.isSample ? 'Sample Demo' : 'Live Synced'} · {student.graduationYear}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-slate-700 dark:text-slate-300">
                      {student.department}
                    </td>
                    <td className="py-3 pr-3 text-slate-700 dark:text-slate-300">
                      {student.targetRole}
                    </td>
                    <td className="py-3 pr-3 font-mono tabular-nums">
                      <span
                        className={`font-semibold ${
                          student.overallScore === null || student.overallScore < 60
                            ? 'text-rose-600 dark:text-rose-400'
                            : student.overallScore >= 75
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {student.overallScore === null ? 'Incomplete' : `${student.overallScore}/100`}
                      </span>
                      <div className="text-[10px] text-slate-400">
                        {student.completedCategories}/5 pillars
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-slate-600 dark:text-slate-400">
                      {student.missingSkills.length > 0
                        ? student.missingSkills.slice(0, 3).join(', ')
                        : 'None'}
                    </td>
                    <td className="py-3 font-medium text-indigo-700 dark:text-indigo-300">
                      {recommendIntervention(student)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
