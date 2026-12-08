import React, { useEffect, useState } from 'react';
import { Loader2, Moon, Plus, Save, ShieldCheck, Sun, UploadCloud, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TARGET_ROLES } from '../data/curatedData';
import type { UserProfile } from '../types';

export function ProfileSettingsView() {
  const { profile, saveProfile, syncOwnCohortMetric, notify, theme, setTheme } = useApp();

  const [name, setName] = useState(profile?.name || '');
  const [email, setEmail] = useState(profile?.email || '');
  const [college, setCollege] = useState(profile?.college || '');
  const [degree, setDegree] = useState(profile?.degree || 'B.Tech');
  const [branch, setBranch] = useState(profile?.branch || '');
  const [graduationYear, setGraduationYear] = useState(profile?.graduationYear || 2027);
  const [targetRole, setTargetRole] = useState(profile?.targetRole || 'Software Developer');
  const [skills, setSkills] = useState<string[]>(profile?.skills || []);
  const [skillDraft, setSkillDraft] = useState('');
  const [resumeSummary, setResumeSummary] = useState(profile?.resumeSummary || '');
  const [dailyStudyHours, setDailyStudyHours] = useState(profile?.dailyStudyHours || 2);
  const [experienceLevel, setExperienceLevel] = useState<UserProfile['experienceLevel']>(
    profile?.experienceLevel || 'Intermediate'
  );
  const [shareAnonymizedTpoMetrics, setShareAnonymizedTpoMetrics] = useState<boolean>(
    profile?.shareAnonymizedTpoMetrics ?? true
  );
  const [saving, setSaving] = useState(false);
  const [syncingCohort, setSyncingCohort] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    setName(profile.name);
    setEmail(profile.email);
    setCollege(profile.college);
    setDegree(profile.degree);
    setBranch(profile.branch);
    setGraduationYear(profile.graduationYear);
    setTargetRole(profile.targetRole);
    setSkills(profile.skills);
    setResumeSummary(profile.resumeSummary);
    setDailyStudyHours(profile.dailyStudyHours);
    setExperienceLevel(profile.experienceLevel);
    setShareAnonymizedTpoMetrics(profile.shareAnonymizedTpoMetrics ?? true);
  }, [profile]);

  function addSkill() {
    const cleaned = skillDraft.trim().slice(0, 60);
    if (!cleaned) return;
    if (skills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkillDraft('');
      return;
    }
    if (skills.length >= 40) {
      setError('Maximum of 40 skills allowed.');
      return;
    }
    setSkills((prev) => [...prev, cleaned]);
    setSkillDraft('');
  }

  function removeSkill(target: string) {
    setSkills((prev) => prev.filter((s) => s !== target));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) {
      setError('Student name must be at least 2 characters.');
      return;
    }
    if (graduationYear < 2000 || graduationYear > 2040) {
      setError('Graduation year must be between 2000 and 2040.');
      return;
    }
    setSaving(true);
    try {
      await saveProfile({
        name: name.trim(),
        email: email.trim().slice(0, 254),
        college: college.trim(),
        degree: degree.trim(),
        branch: branch.trim(),
        graduationYear: Number(graduationYear),
        targetRole,
        skills,
        resumeSummary: resumeSummary.trim(),
        dailyStudyHours: Number(dailyStudyHours),
        experienceLevel,
        preferredMode: theme,
        shareAnonymizedTpoMetrics,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Profile & Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Manage your academic details, skill inventory, target role, and interface preferences.
        </p>
      </header>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 sm:p-8 space-y-6"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label
              htmlFor="profile-name"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Student Name
            </label>
            <input
              id="profile-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="profile-email"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Email Address <span className="text-xs font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="profile-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="student@college.edu"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="profile-college"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              College / University
            </label>
            <input
              id="profile-college"
              type="text"
              value={college}
              onChange={(e) => setCollege(e.target.value)}
              placeholder="e.g., National Institute of Technology"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="profile-degree"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Degree
              </label>
              <input
                id="profile-degree"
                type="text"
                value={degree}
                onChange={(e) => setDegree(e.target.value)}
                placeholder="B.Tech"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="profile-grad-year"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Graduation Year
              </label>
              <input
                id="profile-grad-year"
                type="number"
                min={2000}
                max={2040}
                value={graduationYear}
                onChange={(e) => setGraduationYear(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-branch"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Branch / Major
            </label>
            <input
              id="profile-branch"
              type="text"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="Computer Science & Engineering"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="profile-target-role"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Target Job Role
            </label>
            <select
              id="profile-target-role"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            >
              {TARGET_ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Skills Manager */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <label
            htmlFor="profile-skill-input"
            className="block text-sm font-medium text-slate-700 dark:text-slate-300"
          >
            Technical Skills ({skills.length}/40)
          </label>
          <div className="flex gap-2">
            <input
              id="profile-skill-input"
              type="text"
              value={skillDraft}
              onChange={(e) => setSkillDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addSkill();
                }
              }}
              placeholder="Add a skill (e.g., TypeScript, Docker, PyTorch)"
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={addSkill}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </div>

          {skills.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {skills.map((skill) => (
                <button
                  key={skill}
                  type="button"
                  onClick={() => removeSkill(skill)}
                  aria-label={`Remove skill ${skill}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1 text-xs text-slate-800 dark:text-slate-200 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                >
                  <span>{skill}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Learning Preferences & Resume Summary */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label
              htmlFor="profile-exp-level"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Preparation Experience Level
            </label>
            <select
              id="profile-exp-level"
              value={experienceLevel}
              onChange={(e) =>
                setExperienceLevel(e.target.value as UserProfile['experienceLevel'])
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="Beginner">Beginner</option>
              <option value="Intermediate">Intermediate</option>
              <option value="Advanced">Advanced</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="profile-hours"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Daily Study Target (hours)
            </label>
            <input
              id="profile-hours"
              type="number"
              min={0.5}
              max={16}
              step={0.5}
              value={dailyStudyHours}
              onChange={(e) => setDailyStudyHours(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="profile-resume-summary"
            className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Resume Bio / Career Summary
          </label>
          <textarea
            id="profile-resume-summary"
            rows={3}
            value={resumeSummary}
            onChange={(e) => setResumeSummary(e.target.value)}
            placeholder="Brief summary of your engineering focus, key projects, and placement goals..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100"
          />
        </div>

        {/* Appearance Preference */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">Interface Theme</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Switch between crisp light mode and dark navy mode
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              Light
            </button>
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                theme === 'dark'
                  ? 'bg-[#0F172A] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Moon className="h-3.5 w-3.5" />
              Dark
            </button>
          </div>
        </div>

        {/* Campus TPO Analytics Privacy Control */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
                Campus TPO Analytics Privacy
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl">
                Share only your anonymized student code, department, readiness score, and missing skills with authorized college placement officers. Your name, email, and resume text are never shared.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 shrink-0">
              <input
                type="checkbox"
                checked={shareAnonymizedTpoMetrics}
                onChange={(e) => setShareAnonymizedTpoMetrics(e.target.checked)}
                className="h-4 w-4 rounded accent-indigo-600"
              />
              <span>Share anonymized metrics</span>
            </label>
          </div>
          {shareAnonymizedTpoMetrics && (
            <button
              type="button"
              disabled={syncingCohort}
              onClick={async () => {
                setSyncingCohort(true);
                try {
                  await syncOwnCohortMetric();
                } catch (err) {
                  notify('error', err instanceof Error ? err.message : 'Could not sync anonymized metrics.');
                } finally {
                  setSyncingCohort(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <UploadCloud className="h-3.5 w-3.5 text-indigo-500" />
              {syncingCohort ? 'Syncing Anonymized Metrics...' : 'Sync My Anonymized Readiness to TPO Cohort'}
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? 'Saving Changes...' : 'Save Profile'}
          </button>
        </div>
      </form>
    </div>
  );
}
