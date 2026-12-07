import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crosshair,
  FileText,
  History,
  Loader2,
  PlusCircle,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { analyzeResumeApi, extractResumeFile, type StreamProgressUpdate } from '../lib/api';
import { ROLE_REQUIREMENTS, SAMPLE_RESUME_TEXT, TARGET_ROLES } from '../data/curatedData';
import type { ResumeAnalysisRecord } from '../types';

const MAX_RESUME_BYTES = 5 * 1024 * 1024;

export function ResumeAnalyzerView() {
  const { profile, dataLoading, resumeAnalyses, saveResumeAndAnalysis, saveProfile, notify } = useApp();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const roleManuallyChanged = useRef(false);

  const [targetRole, setTargetRole] = useState(profile?.targetRole || 'Full Stack Developer');
  const [jobDescription, setJobDescription] = useState('');
  const [showJdInput, setShowJdInput] = useState(false);
  const [fileName, setFileName] = useState('');
  const [fileSizeBytes, setFileSizeBytes] = useState(0);
  const [resumeText, setResumeText] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [syncingSkills, setSyncingSkills] = useState(false);
  const [streamProgress, setStreamProgress] = useState<StreamProgressUpdate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<ResumeAnalysisRecord | null>(
    resumeAnalyses[0] ?? null
  );

  useEffect(() => {
    if (!roleManuallyChanged.current && profile?.targetRole) {
      setTargetRole(profile.targetRole);
    }
  }, [profile?.targetRole]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);

    const lowerName = file.name.toLowerCase();
    const validType =
      file.type === 'application/pdf' ||
      file.type === 'text/plain' ||
      lowerName.endsWith('.pdf') ||
      lowerName.endsWith('.txt');
    if (!validType) {
      const msg = 'Unsupported file format. Please select a PDF (.pdf) or plain text (.txt) resume.';
      setError(msg);
      notify('error', msg);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (file.size > MAX_RESUME_BYTES) {
      const msg = 'File exceeds the 5 MB limit. Please upload a smaller PDF or TXT file.';
      setError(msg);
      notify('error', msg);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setExtracting(true);
    try {
      const extracted = await extractResumeFile(file);
      setFileName(extracted.fileName);
      setFileSizeBytes(extracted.fileSizeBytes);
      setResumeText(extracted.extractedText);
      notify('success', `Extracted text from ${extracted.fileName}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to extract resume text.';
      setError(msg);
      notify('error', msg);
    } finally {
      setExtracting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleLoadSample() {
    setFileName('Sample_Student_Resume.txt');
    setFileSizeBytes(SAMPLE_RESUME_TEXT.length);
    setResumeText(SAMPLE_RESUME_TEXT);
    setError(null);
  }

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (resumeText.trim().length < 40) {
      setError('Please upload a PDF/TXT resume or paste at least 40 characters of resume text.');
      return;
    }
    if (!targetRole.trim()) {
      setError('Please specify a target job role.');
      return;
    }

    setAnalyzing(true);
    setStreamProgress({ stage: 'Auditing resume sections and ATS keywords...', progress: 10, previewText: '' });
    try {
      const result = await analyzeResumeApi(
        resumeText.trim(),
        targetRole.trim(),
        (update) => {
          setStreamProgress(update);
        },
        jobDescription
      );
      const saved = await saveResumeAndAnalysis({
        fileName: fileName || `${targetRole.replace(/\s+/g, '_')}_Resume.txt`,
        fileSizeBytes: fileSizeBytes || resumeText.length,
        targetRole: targetRole.trim(),
        extractedText: resumeText.trim(),
        analysis: result,
      });
      setSelectedReport(saved);
      notify('success', `Resume analysis complete — Overall Score: ${saved.overallScore}/100.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Resume analysis failed.';
      setError(msg);
      notify('error', msg);
    } finally {
      setAnalyzing(false);
      setStreamProgress(null);
    }
  }

  const activeReport = selectedReport ?? resumeAnalyses[0] ?? null;

  const roleComparison = useMemo(() => {
    if (!activeReport) return null;
    const blueprint =
      ROLE_REQUIREMENTS.find((r) => r.role === activeReport.targetRole) ?? ROLE_REQUIREMENTS[0];
    const identifiedLower = activeReport.identifiedSkills.map((s) => s.toLowerCase());
    const matched: string[] = [];
    const missing: string[] = [];
    for (const reqSkill of blueprint.requiredSkills) {
      const norm = reqSkill.toLowerCase();
      const found = identifiedLower.some(
        (owned) => owned === norm || owned.includes(norm) || norm.includes(owned)
      );
      if (found) matched.push(reqSkill);
      else missing.push(reqSkill);
    }
    const matchPercent =
      blueprint.requiredSkills.length > 0
        ? Math.round((matched.length / blueprint.requiredSkills.length) * 100)
        : 0;
    const profileSkillsLower = new Set((profile?.skills ?? []).map((s) => s.toLowerCase()));
    const newSkillsForProfile = activeReport.identifiedSkills.filter(
      (s) => !profileSkillsLower.has(s.toLowerCase())
    );
    return {
      role: blueprint.role,
      matched,
      missing,
      matchPercent,
      newSkillsForProfile,
    };
  }, [activeReport, profile?.skills]);

  async function handleSyncSkillsToProfile() {
    if (!profile || !roleComparison || roleComparison.newSkillsForProfile.length === 0) return;
    setSyncingSkills(true);
    try {
      const merged = Array.from(new Set([...profile.skills, ...roleComparison.newSkillsForProfile])).slice(0, 40);
      await saveProfile({ skills: merged });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to sync skills to profile.');
    } finally {
      setSyncingSkills(false);
    }
  }

  return (
    <div className="space-y-8">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Resume Analyzer
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Upload your PDF resume for text extraction, ATS keyword audit, and role-tailored Gemini feedback.
          </p>
        </div>
        <button
          type="button"
          onClick={handleLoadSample}
          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          Load Sample Resume Text
        </button>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Upload & Input Form */}
        <form
          onSubmit={handleAnalyze}
          className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5"
        >
          <div>
            <label
              htmlFor="resume-target-role"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Target Job Role
            </label>
            <select
              id="resume-target-role"
              value={targetRole}
              onChange={(e) => {
                roleManuallyChanged.current = true;
                setTargetRole(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            >
              {TARGET_ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowJdInput((v) => !v)}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              {showJdInput ? '− Hide optional Job Description' : '+ Compare against a specific Job Description (optional)'}
            </button>
            {showJdInput && (
              <textarea
                rows={4}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                placeholder="Paste a company job description or required skills list to tailor ATS keyword matching..."
                className="mt-2 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
              />
            )}
          </div>

          {/* File Upload Dropzone */}
          <div>
            <span className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Upload Resume (PDF or TXT, max 5 MB)
            </span>
            <input
              ref={fileInputRef}
              id="resume-file-upload"
              type="file"
              accept=".pdf,.txt,application/pdf,text/plain"
              onChange={handleFileChange}
              className="sr-only"
            />
            <label
              htmlFor="resume-file-upload"
              className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B1120]/60 px-4 py-6 text-center cursor-pointer hover:border-indigo-500 transition-colors"
            >
              {extracting ? (
                <Loader2 className="h-6 w-6 text-indigo-600 animate-spin mb-2" />
              ) : (
                <Upload className="h-6 w-6 text-indigo-600 dark:text-indigo-400 mb-2" />
              )}
              <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {extracting ? 'Extracting text from PDF...' : 'Click to upload PDF or TXT'}
              </span>
              <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {fileName ? `Loaded: ${fileName}` : 'Parsed securely on the backend'}
              </span>
            </label>
          </div>

          {/* Extracted / Editable Resume Text */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="resume-extracted-text"
                className="text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Extracted Resume Text
              </label>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {resumeText.length} chars
              </span>
            </div>
            <textarea
              id="resume-extracted-text"
              rows={9}
              value={resumeText}
              onChange={(e) => setResumeText(e.target.value)}
              placeholder="Upload a PDF above or paste your resume content here..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] px-3.5 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={analyzing || extracting}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors disabled:opacity-60"
          >
            {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {analyzing ? 'Analyzing with Gemini...' : 'Analyze Resume with AI'}
          </button>

          {/* Previous Analyses History */}
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
              <History className="h-3.5 w-3.5 text-slate-400" />
              <span>Previous Analyses ({resumeAnalyses.length})</span>
            </div>
            {dataLoading && resumeAnalyses.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                <span>Loading saved resume analyses...</span>
              </div>
            ) : resumeAnalyses.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your saved resume audits will appear here.
              </p>
            ) : (
              <ul className="space-y-1.5 max-h-52 overflow-y-auto">
                {resumeAnalyses.map((item) => {
                  const isCurrent = activeReport?.id === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedReport(item)}
                        className={`w-full text-left rounded-lg px-3 py-2 text-xs transition-colors flex items-center justify-between gap-2 ${
                          isCurrent
                            ? 'bg-indigo-600/10 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-medium truncate">{item.fileName}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.targetRole} · {new Date(item.createdAtIso).toLocaleDateString()}
                          </p>
                        </div>
                        <span className="font-mono font-semibold tabular-nums shrink-0">
                          {item.overallScore}/100
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </form>

        {/* Detailed AI Report Panel */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6">
          {analyzing && streamProgress && (
            <div className="mb-6 rounded-lg border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-indigo-700 dark:text-indigo-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {streamProgress.stage}
                </span>
                <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                  {streamProgress.progress}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950">
                <div
                  className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${streamProgress.progress}%` }}
                />
              </div>
              {streamProgress.previewText && (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {streamProgress.previewText}
                </p>
              )}
            </div>
          )}
          {!activeReport ? (
            <div className="py-16 text-center">
              <FileText className="h-10 w-10 text-slate-400 mx-auto mb-3" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                No resume report selected
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Upload a PDF or load the sample resume on the left to generate a full ATS score, section audit, and skill gap plan.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Top Score Strip */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {activeReport.targetRole} · {new Date(activeReport.createdAtIso).toLocaleDateString()}
                  </p>
                  <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                    {activeReport.fileName}
                  </h2>
                </div>
                <div className="flex items-center gap-6 shrink-0">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Overall Score</p>
                    <p className="text-3xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                      {activeReport.overallScore}
                      <span className="text-sm font-normal text-slate-400">/100</span>
                    </p>
                  </div>
                  <div className="h-10 w-px bg-slate-200 dark:bg-slate-800" />
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">ATS Match</p>
                    <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {activeReport.atsScore}
                      <span className="text-sm font-normal text-slate-400">/100</span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Section Evaluations */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Education Audit</h3>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {activeReport.educationAnalysis || 'No education details extracted.'}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Experience Audit</h3>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {activeReport.experienceAnalysis || 'No prior experience listed.'}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Project Audit</h3>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {activeReport.projectAnalysis || 'No projects analyzed.'}
                  </p>
                </div>
              </div>

              {/* Role Alignment & Profile Sync */}
              {roleComparison && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B1120]/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Crosshair className="h-4 w-4 text-indigo-500" />
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                        Role Benchmark Comparison ({roleComparison.role})
                      </h3>
                    </div>
                    <span className="font-mono text-xs font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                      {roleComparison.matchPercent}% core skill match
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <p className="font-medium text-emerald-700 dark:text-emerald-400">
                        Matched Role Skills ({roleComparison.matched.length})
                      </p>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">
                        {roleComparison.matched.length > 0 ? roleComparison.matched.join(' · ') : 'None detected yet'}
                      </p>
                    </div>
                    <div>
                      <p className="font-medium text-amber-700 dark:text-amber-400">
                        Missing Role Skills ({roleComparison.missing.length})
                      </p>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">
                        {roleComparison.missing.length > 0 ? roleComparison.missing.join(' · ') : 'All core role skills covered'}
                      </p>
                    </div>
                  </div>
                  {profile && roleComparison.newSkillsForProfile.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Found {roleComparison.newSkillsForProfile.length} skill(s) not yet in your profile
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleSyncSkillsToProfile()}
                        disabled={syncingSkills}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-indigo-950/40 px-3 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:opacity-60"
                      >
                        {syncingSkills ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlusCircle className="h-3.5 w-3.5" />}
                        Sync Skills to Profile
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Identified Skills & Missing Keywords (Zero-pill clean inline typography) */}
              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Identified Skills
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {activeReport.identifiedSkills.length > 0
                      ? activeReport.identifiedSkills.join(' · ')
                      : 'None identified'}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                    Missing ATS Keywords for {activeReport.targetRole}
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {activeReport.missingKeywords.length > 0
                      ? activeReport.missingKeywords.join(' · ')
                      : 'No major keyword gaps found'}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                    Recommended Skills to Build
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {activeReport.recommendedSkills.length > 0
                      ? activeReport.recommendedSkills.join(' · ')
                      : 'Keep deepening current stack'}
                  </p>
                </div>
              </div>

              {/* Strengths & Weaknesses */}
              <div className="pt-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 mb-2.5">
                    Key Strengths
                  </h3>
                  {activeReport.strengths.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No strengths recorded for this audit.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {activeReport.strengths.map((s, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-400 mb-2.5">
                    Gaps & Weaknesses
                  </h3>
                  {activeReport.weaknesses.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No major resume gaps flagged.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {activeReport.weaknesses.map((w, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Actionable Improvements */}
              <div className="pt-5 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2.5">
                  Actionable Improvement Plan
                </h3>
                {activeReport.improvementSuggestions.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No improvement actions listed for this audit.
                  </p>
                ) : (
                  <ol className="space-y-2 list-decimal list-inside text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {activeReport.improvementSuggestions.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
