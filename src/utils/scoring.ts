import type {
  AptitudeQuestion,
  AptitudeResultRecord,
  CodingProgressRecord,
  MockInterviewRecord,
  ReadinessCategoryScore,
  ReadinessEvaluation,
  ReadinessWeights,
  ResumeAnalysisRecord,
} from '../types';

export const DEFAULT_READINESS_WEIGHTS: ReadinessWeights = {
  dsa: 25,
  aptitude: 15,
  technical: 20,
  interview: 20,
  resume: 20,
};

export interface StudentPerformanceInput {
  resumeAnalyses: ResumeAnalysisRecord[];
  interviews: MockInterviewRecord[];
  codingProgress: CodingProgressRecord[];
  totalDsaProblems: number;
  aptitudeResults: AptitudeResultRecord[];
  weights?: ReadinessWeights;
}

export function normalizeWeights(weights?: Partial<ReadinessWeights> | null): ReadinessWeights {
  const source = weights && typeof weights === 'object' ? weights : DEFAULT_READINESS_WEIGHTS;
  const safe = {
    dsa: Math.max(0, Math.min(100, Number(source.dsa) || 0)),
    aptitude: Math.max(0, Math.min(100, Number(source.aptitude) || 0)),
    technical: Math.max(0, Math.min(100, Number(source.technical) || 0)),
    interview: Math.max(0, Math.min(100, Number(source.interview) || 0)),
    resume: Math.max(0, Math.min(100, Number(source.resume) || 0)),
  };
  const sum = safe.dsa + safe.aptitude + safe.technical + safe.interview + safe.resume;
  if (sum <= 0) return { ...DEFAULT_READINESS_WEIGHTS };
  return safe;
}

export function calculatePlacementReadiness(input: StudentPerformanceInput): ReadinessEvaluation {
  const weights = normalizeWeights(input?.weights ?? DEFAULT_READINESS_WEIGHTS);
  const codingProgress = Array.isArray(input?.codingProgress) ? input.codingProgress : [];
  const aptitudeResults = Array.isArray(input?.aptitudeResults) ? input.aptitudeResults : [];
  const interviews = Array.isArray(input?.interviews) ? input.interviews : [];
  const resumeAnalyses = Array.isArray(input?.resumeAnalyses) ? input.resumeAnalyses : [];
  const totalDsaProblems = Number.isFinite(Number(input?.totalDsaProblems))
    ? Math.max(0, Number(input.totalDsaProblems))
    : 0;

  // 1. DSA Performance (only complete if at least 1 problem attempted or solved)
  const solvedCount = codingProgress.filter((p) => p?.status === 'solved').length;
  const attemptedCount = codingProgress.filter((p) => p?.status === 'attempted').length;
  const dsaEngaged = solvedCount + attemptedCount;
  const dsaScore =
    dsaEngaged > 0 && totalDsaProblems > 0
      ? Math.min(100, Math.round(((solvedCount + attemptedCount * 0.35) / totalDsaProblems) * 100))
      : null;

  // 2. Aptitude Performance (average across completed timed tests)
  const aptitudeScore =
    aptitudeResults.length > 0
      ? Math.round(
          aptitudeResults.reduce((acc, r) => acc + (Number(r?.scorePercent) || 0), 0) /
            aptitudeResults.length
        )
      : null;

  // 3. Technical Knowledge (from completed interviews' technicalScore)
  const completedInterviews = interviews.filter((i) => i?.status === 'completed');
  const technicalInterviews = completedInterviews.filter((i) => typeof i.technicalScore === 'number');
  const technicalScore =
    technicalInterviews.length > 0
      ? Math.round(
          technicalInterviews.reduce((acc, i) => acc + (i.technicalScore ?? 0), 0) /
            technicalInterviews.length
        )
      : null;

  // 4. Communication & Interview Performance (from completed interviews' communication & overall score)
  const interviewScore =
    completedInterviews.length > 0
      ? Math.round(
          completedInterviews.reduce(
            (acc, i) => acc + ((i.communicationScore ?? i.overallScore ?? 0) * 0.6 + (i.overallScore ?? 0) * 0.4),
            0
          ) / completedInterviews.length
        )
      : null;

  // 5. Resume Quality (latest resume analysis overallScore)
  const latestResume = resumeAnalyses[0];
  const resumeScore = latestResume ? Math.round(Number(latestResume.overallScore) || 0) : null;

  const categories: ReadinessCategoryScore[] = [
    {
      key: 'dsa',
      label: 'DSA & Problem Solving',
      score: dsaScore,
      weight: weights.dsa,
      status: dsaScore === null ? 'incomplete' : 'complete',
      detail:
        dsaScore === null
          ? 'No DSA problems solved or attempted yet.'
          : `${solvedCount} solved, ${attemptedCount} attempted of ${totalDsaProblems} curated problems.`,
    },
    {
      key: 'aptitude',
      label: 'Aptitude & Reasoning',
      score: aptitudeScore,
      weight: weights.aptitude,
      status: aptitudeScore === null ? 'incomplete' : 'complete',
      detail:
        aptitudeScore === null
          ? 'Complete a timed aptitude test to unlock this score.'
          : `Averaged across ${aptitudeResults.length} completed assessment${aptitudeResults.length === 1 ? '' : 's'}.`,
    },
    {
      key: 'technical',
      label: 'Technical Depth',
      score: technicalScore,
      weight: weights.technical,
      status: technicalScore === null ? 'incomplete' : 'complete',
      detail:
        technicalScore === null
          ? 'Complete an AI mock interview to measure technical knowledge.'
          : `Evaluated across ${technicalInterviews.length} mock interview${technicalInterviews.length === 1 ? '' : 's'}.`,
    },
    {
      key: 'interview',
      label: 'Communication & Interview',
      score: interviewScore,
      weight: weights.interview,
      status: interviewScore === null ? 'incomplete' : 'complete',
      detail:
        interviewScore === null
          ? 'Complete an AI mock interview to score communication clarity.'
          : `Weighted blend of communication and overall interview performance.`,
    },
    {
      key: 'resume',
      label: 'Resume & ATS Quality',
      score: resumeScore,
      weight: weights.resume,
      status: resumeScore === null ? 'incomplete' : 'complete',
      detail:
        resumeScore === null
          ? 'Upload and analyze your resume to unlock ATS scoring.'
          : `Latest analysis for ${latestResume.targetRole} (ATS ${latestResume.atsScore}/100).`,
    },
  ];

  const completed = categories.filter((c) => c.status === 'complete' && c.score !== null);
  const incomplete = categories.filter((c) => c.status === 'incomplete');

  let overallScore: number | null = null;
  if (completed.length > 0) {
    const activeWeightSum = completed.reduce((acc, c) => acc + c.weight, 0);
    if (activeWeightSum > 0) {
      const weightedTotal = completed.reduce((acc, c) => acc + (c.score ?? 0) * c.weight, 0);
      overallScore = Math.round(weightedTotal / activeWeightSum);
    } else {
      overallScore = Math.round(completed.reduce((acc, c) => acc + (c.score ?? 0), 0) / completed.length);
    }
  }

  const sortedByScore = [...completed].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const strongestAreas = sortedByScore.filter((c) => (c.score ?? 0) >= 65).slice(0, 2);
  const weakestAreas = [...completed]
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
    .filter((c) => (c.score ?? 0) < 75)
    .slice(0, 2);

  return {
    overallScore,
    completedCount: completed.length,
    totalCategories: categories.length,
    categories,
    strongestAreas: strongestAreas.length > 0 ? strongestAreas : sortedByScore.slice(0, 1),
    weakestAreas,
    incompleteAreas: incomplete,
  };
}

export function gradeAptitudeAttempt(
  questions: AptitudeQuestion[],
  selectedAnswers: Record<string, number>
): { correctCount: number; totalQuestions: number; scorePercent: number } {
  const safeQuestions = Array.isArray(questions) ? questions : [];
  const safeAnswers = selectedAnswers && typeof selectedAnswers === 'object' ? selectedAnswers : {};
  const totalQuestions = safeQuestions.length;
  if (totalQuestions === 0) {
    return { correctCount: 0, totalQuestions: 0, scorePercent: 0 };
  }
  let correctCount = 0;
  for (const q of safeQuestions) {
    if (q && safeAnswers[q.id] === q.correctIndex) {
      correctCount++;
    }
  }
  return {
    correctCount,
    totalQuestions,
    scorePercent: Math.round((correctCount / totalQuestions) * 100),
  };
}

export function calculateRoadmapProgress(completedTaskIds: string[], totalTasks: number): number {
  if (!Number.isFinite(totalTasks) || totalTasks <= 0) return 0;
  const safeIds = Array.isArray(completedTaskIds) ? completedTaskIds : [];
  const uniqueCompleted = new Set(safeIds).size;
  return Math.min(100, Math.round((uniqueCompleted / totalTasks) * 100));
}

export function isValidHttpUrl(url: string): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
