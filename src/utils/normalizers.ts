import type {
  AdaptiveDifficulty,
  AdaptiveQuestionItem,
  AdaptiveSessionRecord,
  AptitudeCategory,
  AptitudeResultRecord,
  CareerRoadmapRecord,
  CodingProgressRecord,
  GapAnalysisAiItem,
  GapAnalysisRecord,
  InternshipOpportunity,
  InterviewAnswerFeedback,
  InterviewQuestionItem,
  MockInterviewRecord,
  ReadinessSnapshotRecord,
  ResumeAnalysisRecord,
  RoadmapPhase,
  RoadmapTask,
  StudentCohortMetricRecord,
  UserProfile,
} from '../types';

export function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function asString(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return fallback;
}

export function asTrimmedString(val: unknown, fallback = '', maxLen?: number): string {
  const s = asString(val, fallback).trim();
  const resolved = s || fallback;
  return typeof maxLen === 'number' ? resolved.slice(0, maxLen) : resolved;
}

export function asStringArray(val: unknown, maxItems = 100, maxItemLen = 500): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string') {
      const cleaned = item.trim();
      if (cleaned) {
        out.push(cleaned.slice(0, maxItemLen));
        if (out.length >= maxItems) break;
      }
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      out.push(String(item));
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

export function asFiniteNumber(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function asClampedScore(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function asNullableScore(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function asDifficulty(val: unknown, fallback: AdaptiveDifficulty = 'Medium'): AdaptiveDifficulty {
  if (val === 'Easy' || val === 'Medium' || val === 'Hard') return val;
  return fallback;
}

export function asInterviewType(
  val: unknown,
  fallback: MockInterviewRecord['interviewType'] = 'Technical'
): MockInterviewRecord['interviewType'] {
  if (val === 'Technical' || val === 'HR' || val === 'DSA' || val === 'Role-Based') return val;
  return fallback;
}

export function asExperienceLevel(
  val: unknown,
  fallback: UserProfile['experienceLevel'] = 'Intermediate'
): UserProfile['experienceLevel'] {
  if (val === 'Beginner' || val === 'Intermediate' || val === 'Advanced') return val;
  return fallback;
}

export function asPriority(
  val: unknown,
  fallback: GapAnalysisAiItem['priority'] = 'High'
): GapAnalysisAiItem['priority'] {
  if (val === 'Critical' || val === 'High' || val === 'Moderate') return val;
  return fallback;
}

export function asAptitudeCategory(val: unknown): AptitudeCategory {
  if (
    val === 'Quantitative Aptitude' ||
    val === 'Logical Reasoning' ||
    val === 'Verbal Ability'
  ) {
    return val;
  }
  return 'Quantitative Aptitude';
}

export function timestampToIso(ts: unknown): string {
  if (!ts) return new Date().toISOString();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? new Date().toISOString() : ts;
  }
  if (typeof ts === 'object' && ts !== null && typeof (ts as { toDate?: unknown }).toDate === 'function') {
    try {
      return (ts as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
}

// --- Firestore Document Normalizers ---

export function normalizeUserProfileDoc(
  uid: string,
  raw: unknown,
  fallback: { displayName?: string | null; email?: string | null; theme?: 'light' | 'dark' } = {}
): UserProfile {
  const x = isPlainObject(raw) ? raw : {};
  const defaultName = (fallback.displayName || fallback.email?.split('@')[0] || 'Student').slice(0, 120);
  const rawMode = x.preferredMode;
  const preferredMode: UserProfile['preferredMode'] =
    rawMode === 'light' || rawMode === 'dark' || rawMode === 'system'
      ? rawMode
      : fallback.theme ?? 'dark';

  return {
    userId: uid,
    name: asTrimmedString(x.name, defaultName, 120),
    email: asTrimmedString(x.email, fallback.email || '', 254),
    college: asString(x.college, '').trim().slice(0, 160),
    degree: asTrimmedString(x.degree, 'B.Tech', 100),
    branch: asTrimmedString(x.branch, 'Computer Science', 100),
    graduationYear: Math.max(2000, Math.min(2040, Math.round(asFiniteNumber(x.graduationYear, 2027)))),
    skills: asStringArray(x.skills, 40, 60),
    targetRole: asTrimmedString(x.targetRole, 'Software Developer', 120),
    resumeSummary: asString(x.resumeSummary, '').trim().slice(0, 2000),
    dailyStudyHours: Math.max(0.5, Math.min(16, asFiniteNumber(x.dailyStudyHours, 2))),
    experienceLevel: asExperienceLevel(x.experienceLevel, 'Intermediate'),
    preferredMode,
    shareAnonymizedTpoMetrics:
      typeof x.shareAnonymizedTpoMetrics === 'boolean' ? x.shareAnonymizedTpoMetrics : true,
  };
}

export function normalizeResumeAnalysisDoc(id: string, raw: unknown): ResumeAnalysisRecord {
  const x = isPlainObject(raw) ? raw : {};
  return {
    id,
    userId: asString(x.userId, ''),
    resumeId: asString(x.resumeId, ''),
    fileName: asTrimmedString(x.fileName, 'Resume.pdf', 200),
    targetRole: asTrimmedString(x.targetRole, 'Software Developer', 120),
    overallScore: asClampedScore(x.overallScore, 0),
    atsScore: asClampedScore(x.atsScore, 0),
    identifiedSkills: asStringArray(x.identifiedSkills, 50, 80),
    educationAnalysis: asString(x.educationAnalysis, ''),
    experienceAnalysis: asString(x.experienceAnalysis, ''),
    projectAnalysis: asString(x.projectAnalysis, ''),
    strengths: asStringArray(x.strengths, 20, 350),
    weaknesses: asStringArray(x.weaknesses, 20, 350),
    missingKeywords: asStringArray(x.missingKeywords, 30, 80),
    improvementSuggestions: asStringArray(x.improvementSuggestions, 20, 400),
    recommendedSkills: asStringArray(x.recommendedSkills, 25, 80),
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeMockInterviewDoc(id: string, raw: unknown): MockInterviewRecord {
  const x = isPlainObject(raw) ? raw : {};
  return {
    id,
    userId: asString(x.userId, ''),
    jobRole: asTrimmedString(x.jobRole, 'Software Developer', 120),
    difficulty: asDifficulty(x.difficulty, 'Medium'),
    interviewType: asInterviewType(x.interviewType, 'Technical'),
    status: x.status === 'completed' ? 'completed' : 'in_progress',
    totalQuestions: Math.max(0, Math.round(asFiniteNumber(x.totalQuestions, 0))),
    answeredCount: Math.max(0, Math.round(asFiniteNumber(x.answeredCount, 0))),
    overallScore: typeof x.overallScore === 'number' && Number.isFinite(x.overallScore)
      ? asClampedScore(x.overallScore)
      : undefined,
    technicalScore: typeof x.technicalScore === 'number' && Number.isFinite(x.technicalScore)
      ? asClampedScore(x.technicalScore)
      : undefined,
    relevanceScore: typeof x.relevanceScore === 'number' && Number.isFinite(x.relevanceScore)
      ? asClampedScore(x.relevanceScore)
      : undefined,
    communicationScore: typeof x.communicationScore === 'number' && Number.isFinite(x.communicationScore)
      ? asClampedScore(x.communicationScore)
      : undefined,
    strengths: asStringArray(x.strengths, 15, 300),
    weaknesses: asStringArray(x.weaknesses, 15, 300),
    improvements: asStringArray(x.improvements, 15, 350),
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeInterviewFeedbackDoc(id: string, raw: unknown): InterviewAnswerFeedback {
  const x = isPlainObject(raw) ? raw : {};
  return {
    id,
    interviewId: asString(x.interviewId, ''),
    questionIndex: Math.max(0, Math.round(asFiniteNumber(x.questionIndex, 0))),
    question: asString(x.question, ''),
    answer: asString(x.answer, ''),
    score: asClampedScore(x.score, 0),
    technicalScore: asClampedScore(x.technicalScore, 0),
    relevanceScore: asClampedScore(x.relevanceScore, 0),
    communicationScore: asClampedScore(x.communicationScore, 0),
    feedback: asString(x.feedback, ''),
    suggestions: asStringArray(x.suggestions, 10, 350),
    idealAnswerSummary: typeof x.idealAnswerSummary === 'string' ? x.idealAnswerSummary : undefined,
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeRoadmapPhases(rawPhases: unknown): RoadmapPhase[] {
  if (!Array.isArray(rawPhases)) return [];
  const phases: RoadmapPhase[] = [];
  for (let pIdx = 0; pIdx < Math.min(rawPhases.length, 10); pIdx++) {
    const rawPhase = rawPhases[pIdx];
    if (!isPlainObject(rawPhase)) continue;

    const rawTasks = Array.isArray(rawPhase.tasks) ? rawPhase.tasks : [];
    const tasks: RoadmapTask[] = [];
    for (let tIdx = 0; tIdx < Math.min(rawTasks.length, 12); tIdx++) {
      const rawTask = rawTasks[tIdx];
      if (!isPlainObject(rawTask)) continue;
      const title = asString(rawTask.title, '').trim().slice(0, 220);
      if (!title) continue;
      tasks.push({
        id: asTrimmedString(rawTask.id, `p${pIdx + 1}_t${tIdx + 1}`, 40),
        title,
        type: asTrimmedString(rawTask.type, 'Practice', 40),
      });
    }

    phases.push({
      id: asTrimmedString(rawPhase.id, `phase_${pIdx + 1}`, 40),
      title: asTrimmedString(rawPhase.title, `Phase ${pIdx + 1}`, 120),
      durationWeeks: asTrimmedString(rawPhase.durationWeeks, 'Weeks 1-2', 40),
      weeklyTarget: asString(rawPhase.weeklyTarget, '').trim().slice(0, 260),
      topics: asStringArray(rawPhase.topics, 10, 120),
      recommendedProject: asString(rawPhase.recommendedProject, '').trim().slice(0, 300),
      tasks,
    });
  }
  return phases;
}

export function normalizeCareerRoadmapDoc(id: string, raw: unknown): CareerRoadmapRecord {
  const x = isPlainObject(raw) ? raw : {};
  const phases = normalizeRoadmapPhases(x.phases);
  const computedTaskCount = phases.reduce((sum, p) => sum + p.tasks.length, 0);
  const storedTotal = Math.max(0, Math.round(asFiniteNumber(x.totalTasks, 0)));

  return {
    id,
    userId: asString(x.userId, ''),
    targetCareer: asTrimmedString(x.targetCareer, 'Software Developer', 120),
    experienceLevel: asExperienceLevel(x.experienceLevel, 'Intermediate'),
    hoursPerDay: Math.max(0.5, Math.min(16, asFiniteNumber(x.hoursPerDay, 2))),
    currentSkills: asStringArray(x.currentSkills, 40, 60),
    interests: asString(x.interests, '').trim().slice(0, 500),
    summary: asString(x.summary, '').trim().slice(0, 2000),
    phases,
    completedTaskIds: asStringArray(x.completedTaskIds, 120, 60),
    totalTasks: computedTaskCount > 0 ? computedTaskCount : storedTotal,
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeCodingProgressDoc(id: string, raw: unknown): CodingProgressRecord {
  const x = isPlainObject(raw) ? raw : {};
  const status: CodingProgressRecord['status'] =
    x.status === 'solved' || x.status === 'attempted' || x.status === 'unsolved'
      ? x.status
      : 'unsolved';
  return {
    id,
    userId: asString(x.userId, ''),
    problemId: asString(x.problemId, ''),
    topic: asTrimmedString(x.topic, 'Arrays', 60),
    difficulty: asDifficulty(x.difficulty, 'Easy'),
    status,
    notes: asString(x.notes, ''),
    codeDraft: asString(x.codeDraft, ''),
    updatedAtIso: timestampToIso(x.updatedAt),
  };
}

export function normalizeAptitudeResultDoc(id: string, raw: unknown): AptitudeResultRecord {
  const x = isPlainObject(raw) ? raw : {};
  return {
    id,
    userId: asString(x.userId, ''),
    category: asAptitudeCategory(x.category),
    scorePercent: asClampedScore(x.scorePercent, 0),
    correctCount: Math.max(0, Math.round(asFiniteNumber(x.correctCount, 0))),
    totalQuestions: Math.max(0, Math.round(asFiniteNumber(x.totalQuestions, 0))),
    timeSpentSeconds: Math.max(0, Math.round(asFiniteNumber(x.timeSpentSeconds, 0))),
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeGapRecommendations(rawRecs: unknown, fallbackSkill = 'Core Skills'): GapAnalysisAiItem[] {
  if (!Array.isArray(rawRecs)) return [];
  const items: GapAnalysisAiItem[] = [];
  for (const rawItem of rawRecs.slice(0, 15)) {
    if (!isPlainObject(rawItem)) continue;
    const whyItMatters = asString(rawItem.whyItMatters, '').trim().slice(0, 500);
    const activity = asString(rawItem.activity, '').trim().slice(0, 450);
    if (!whyItMatters && !activity) continue;
    items.push({
      skill: asTrimmedString(rawItem.skill, fallbackSkill, 100),
      priority: asPriority(rawItem.priority, 'High'),
      whyItMatters: whyItMatters || 'Important role skill for campus placement interviews.',
      activity: activity || 'Practice hands-on projects and mock questions for this topic.',
      estimatedHours: Math.max(1, Math.min(80, Math.round(asFiniteNumber(rawItem.estimatedHours, 6)))),
    });
  }
  return items;
}

export function normalizeGapAnalysisDoc(id: string, raw: unknown): GapAnalysisRecord {
  const x = isPlainObject(raw) ? raw : {};
  const targetRole = asTrimmedString(x.targetRole, 'Software Developer', 120);
  return {
    id,
    userId: asString(x.userId, ''),
    targetRole,
    skillMatchPercent: asClampedScore(x.skillMatchPercent, 0),
    missingSkills: asStringArray(x.missingSkills, 30, 80),
    summary: asString(x.summary, ''),
    recommendations: normalizeGapRecommendations(x.recommendations, targetRole),
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeAdaptiveSessionDoc(id: string, raw: unknown): AdaptiveSessionRecord {
  const x = isPlainObject(raw) ? raw : {};
  const questionsAnswered = Math.max(0, Math.round(asFiniteNumber(x.questionsAnswered, 0)));
  const correctCount = Math.max(
    0,
    Math.min(questionsAnswered || 100, Math.round(asFiniteNumber(x.correctCount, 0)))
  );
  return {
    id,
    userId: asString(x.userId, ''),
    domain: asTrimmedString(x.domain, 'DSA & Algorithms', 100),
    targetRole: asTrimmedString(x.targetRole, 'Software Developer', 120),
    questionsAnswered,
    correctCount,
    accuracyPercent: asClampedScore(x.accuracyPercent, 0),
    startingDifficulty: asDifficulty(x.startingDifficulty, 'Medium'),
    endingDifficulty: asDifficulty(x.endingDifficulty, 'Medium'),
    misunderstoodTopics: asStringArray(x.misunderstoodTopics, 30, 120),
    masteredTopics: asStringArray(x.masteredTopics, 30, 120),
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeReadinessSnapshotDoc(id: string, raw: unknown): ReadinessSnapshotRecord {
  const x = isPlainObject(raw) ? raw : {};
  const cs = isPlainObject(x.categoryScores) ? x.categoryScores : {};
  return {
    id,
    userId: asString(x.userId, ''),
    label: asTrimmedString(x.label, 'Snapshot', 100),
    overallScore: asNullableScore(x.overallScore),
    completedCategories: Math.max(0, Math.min(5, Math.round(asFiniteNumber(x.completedCategories, 0)))),
    categoryScores: {
      dsa: asNullableScore(cs.dsa),
      aptitude: asNullableScore(cs.aptitude),
      technical: asNullableScore(cs.technical),
      interview: asNullableScore(cs.interview),
      resume: asNullableScore(cs.resume),
    },
    createdAtIso: timestampToIso(x.createdAt),
  };
}

export function normalizeCohortMetricDoc(id: string, raw: unknown): StudentCohortMetricRecord {
  const x = isPlainObject(raw) ? raw : {};
  return {
    id,
    userId: asString(x.userId, id),
    studentCode: asTrimmedString(x.studentCode, 'STU-00-0000', 40),
    department: asTrimmedString(x.department, 'Unspecified', 100),
    graduationYear: Math.max(2000, Math.min(2040, Math.round(asFiniteNumber(x.graduationYear, 2027)))),
    targetRole: asTrimmedString(x.targetRole, 'Software Developer', 120),
    overallScore: asNullableScore(x.overallScore),
    completedCategories: Math.max(0, Math.min(5, Math.round(asFiniteNumber(x.completedCategories, 0)))),
    dsaScore: asNullableScore(x.dsaScore),
    aptitudeScore: asNullableScore(x.aptitudeScore),
    technicalScore: asNullableScore(x.technicalScore),
    interviewScore: asNullableScore(x.interviewScore),
    resumeScore: asNullableScore(x.resumeScore),
    missingSkills: asStringArray(x.missingSkills, 25, 80),
    needsTraining: Boolean(x.needsTraining),
    updatedAtIso: timestampToIso(x.updatedAt),
  };
}

export function normalizeInternshipDoc(id: string, raw: unknown): InternshipOpportunity {
  const x = isPlainObject(raw) ? raw : {};
  const opportunityType: InternshipOpportunity['opportunityType'] =
    x.opportunityType === 'Full-Time Placement' ? 'Full-Time Placement' : 'Internship';
  const sourceType: InternshipOpportunity['sourceType'] =
    x.sourceType === 'Sample Development Listing'
      ? 'Sample Development Listing'
      : 'Verified Career Portal';
  const eligibility = asString(x.eligibility, '');
  return {
    id,
    title: asTrimmedString(x.title, 'Placement Opportunity', 160),
    company: asTrimmedString(x.company, 'Company', 120),
    opportunityType,
    roleCategory: asTrimmedString(x.roleCategory, 'Software Engineering', 80),
    location: asTrimmedString(x.location, 'India / Remote', 120),
    eligibility,
    skills: asStringArray(x.skills, 25, 60),
    applyUrl: asString(x.applyUrl, ''),
    sourceType,
    description: asTrimmedString(x.description, eligibility, 1000),
    isActive: typeof x.isActive === 'boolean' ? x.isActive : true,
  };
}

// --- Client API / Gemini Response Validators & Normalizers ---

export function validateResumeExtractResponse(raw: unknown): {
  fileName: string;
  fileSizeBytes: number;
  extractedText: string;
} {
  if (!isPlainObject(raw)) {
    throw new Error('Unexpected response while extracting resume text. Please try again.');
  }
  const extractedText = asString(raw.extractedText, '').trim();
  if (!extractedText) {
    throw new Error('No readable text was returned from the uploaded file.');
  }
  return {
    fileName: asTrimmedString(raw.fileName, 'resume.pdf', 200),
    fileSizeBytes: Math.max(0, Math.round(asFiniteNumber(raw.fileSizeBytes, extractedText.length))),
    extractedText,
  };
}

export function validateResumeAnalysisResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid resume analysis response from AI. Please retry.');
  }
  return {
    overallScore: asClampedScore(raw.overallScore, 0),
    atsScore: asClampedScore(raw.atsScore, 0),
    identifiedSkills: asStringArray(raw.identifiedSkills, 40, 80),
    educationAnalysis: asString(raw.educationAnalysis, ''),
    experienceAnalysis: asString(raw.experienceAnalysis, ''),
    projectAnalysis: asString(raw.projectAnalysis, ''),
    strengths: asStringArray(raw.strengths, 15, 350),
    weaknesses: asStringArray(raw.weaknesses, 15, 350),
    missingKeywords: asStringArray(raw.missingKeywords, 25, 80),
    improvementSuggestions: asStringArray(raw.improvementSuggestions, 15, 400),
    recommendedSkills: asStringArray(raw.recommendedSkills, 20, 80),
  };
}

export function validateInterviewQuestionsResponse(
  raw: unknown,
  fallbackFocus = 'Technical'
): { questions: InterviewQuestionItem[] } {
  if (!isPlainObject(raw) || !Array.isArray(raw.questions)) {
    throw new Error('AI interviewer returned an incomplete question list. Please try starting the interview again.');
  }
  const questions: InterviewQuestionItem[] = [];
  for (const item of raw.questions) {
    if (!isPlainObject(item)) continue;
    const question = asString(item.question, '').trim();
    if (question.length < 5) continue;
    questions.push({
      question,
      focusArea: asTrimmedString(item.focusArea, fallbackFocus, 100),
      expectedKeyPoints: asStringArray(item.expectedKeyPoints, 8, 200),
    });
  }
  if (questions.length === 0) {
    throw new Error('No valid interview questions were generated. Please try again.');
  }
  return { questions };
}

export function validateEvaluateAnswerResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid evaluation response from AI. Please resubmit your answer.');
  }
  return {
    score: asClampedScore(raw.score, 0),
    technicalScore: asClampedScore(raw.technicalScore, 0),
    relevanceScore: asClampedScore(raw.relevanceScore, 0),
    communicationScore: asClampedScore(raw.communicationScore, 0),
    feedback: asTrimmedString(
      raw.feedback,
      'Your answer was recorded. Consider adding concrete technical depth and structured examples.'
    ),
    suggestions: asStringArray(raw.suggestions, 8, 350),
    idealAnswerSummary: asString(raw.idealAnswerSummary, ''),
    technicalWeaknesses: asStringArray(raw.technicalWeaknesses, 5, 220),
    communicationWeaknesses: asStringArray(raw.communicationWeaknesses, 5, 220),
    followUpQuestion: asString(raw.followUpQuestion, '').trim().slice(0, 500),
    followUpFocus: asString(raw.followUpFocus, '').trim().slice(0, 80),
  };
}

export function validateInterviewReportResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid final interview report from AI. Please try finalizing again.');
  }
  return {
    overallScore: asClampedScore(raw.overallScore, 0),
    technicalScore: asClampedScore(raw.technicalScore, 0),
    relevanceScore: asClampedScore(raw.relevanceScore, 0),
    communicationScore: asClampedScore(raw.communicationScore, 0),
    strengths: asStringArray(raw.strengths, 10, 300),
    weaknesses: asStringArray(raw.weaknesses, 10, 300),
    improvements: asStringArray(raw.improvements, 10, 350),
  };
}

export function validateCareerRoadmapResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid career roadmap response from AI. Please try again.');
  }
  const phases = normalizeRoadmapPhases(raw.phases);
  if (phases.length === 0) {
    throw new Error('AI did not return any roadmap phases. Please try generating again.');
  }
  const totalTasks = phases.reduce((sum, p) => sum + p.tasks.length, 0);
  return {
    summary: asString(raw.summary, ''),
    phases,
    totalTasks,
  };
}

export function validateDsaAssistResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid AI assistance response. Please try again.');
  }
  return {
    title: asTrimmedString(raw.title, 'Algorithm Guidance', 160),
    content: asTrimmedString(raw.content, 'Review the optimal data structure and edge cases for this problem.'),
    timeComplexity: asTrimmedString(raw.timeComplexity, 'Varies', 120),
    spaceComplexity: asTrimmedString(raw.spaceComplexity, 'Varies', 120),
    keyTakeaways: asStringArray(raw.keyTakeaways, 8, 240),
  };
}

export function validateAptitudeExplainResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid explanation from AI. Please try again.');
  }
  return {
    stepByStep: asTrimmedString(raw.stepByStep, 'Break the problem into known values and solve step by step.'),
    shortcutTip: asString(raw.shortcutTip, ''),
    commonTrap: asString(raw.commonTrap, ''),
  };
}

export function validateReadinessRecommendationsResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid readiness coaching response from AI. Please retry.');
  }
  const rawPlan = Array.isArray(raw.actionPlan) ? raw.actionPlan : [];
  const actionPlan = rawPlan
    .filter(isPlainObject)
    .slice(0, 6)
    .map((item) => ({
      priority: asTrimmedString(item.priority, 'High', 20),
      area: asTrimmedString(item.area, 'Preparation', 80),
      action: asTrimmedString(item.action, '', 350),
      impact: asString(item.impact, '').trim().slice(0, 220),
    }))
    .filter((item) => item.action.length > 0);

  return {
    summary: asString(raw.summary, ''),
    actionPlan,
  };
}

export function validateGapPredictResponse(raw: unknown, fallbackSkill = 'Role Skills') {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid gap prediction response from AI. Please retry.');
  }
  return {
    summary: asString(raw.summary, ''),
    recommendations: normalizeGapRecommendations(raw.recommendations, fallbackSkill),
  };
}

export function validateAdaptiveQuestionResponse(
  raw: unknown,
  fallbackDomain = 'DSA & Algorithms',
  fallbackDifficulty: AdaptiveDifficulty = 'Medium'
): AdaptiveQuestionItem {
  if (!isPlainObject(raw)) {
    throw new Error('Adaptive engine returned an invalid question payload. Please retry.');
  }
  const question = asString(raw.question, '').trim();
  const options = asStringArray(raw.options, 4, 240);
  if (question.length < 8 || options.length < 2) {
    throw new Error('Adaptive engine returned an incomplete question or options list. Please retry.');
  }
  const rawIdx = Math.round(asFiniteNumber(raw.correctIndex, 0));
  const correctIndex = rawIdx >= 0 && rawIdx < options.length ? rawIdx : 0;

  return {
    question,
    topic: asTrimmedString(raw.topic, fallbackDomain, 80),
    difficulty: asDifficulty(raw.difficulty, fallbackDifficulty),
    options,
    correctIndex,
    explanation: asTrimmedString(
      raw.explanation,
      'Review the underlying concept and verify why the correct option satisfies all constraints.'
    ),
    remediationTip: asTrimmedString(
      raw.remediationTip,
      'Revisit the core fundamentals of this topic before attempting harder variants.'
    ),
    recommendedPractice: asTrimmedString(
      raw.recommendedPractice,
      `Complete 3 focused practice exercises on ${asTrimmedString(raw.topic, fallbackDomain, 60)}.`
    ),
  };
}

export function validateImprovementPlanResponse(raw: unknown) {
  if (!isPlainObject(raw)) {
    throw new Error('Received an invalid improvement plan response from AI. Please retry.');
  }
  const rawSteps = Array.isArray(raw.nextSteps) ? raw.nextSteps : [];
  const nextSteps = rawSteps
    .filter(isPlainObject)
    .slice(0, 6)
    .map((step) => ({
      title: asTrimmedString(step.title, '', 160),
      category: asTrimmedString(step.category, 'General', 60),
      rationale: asString(step.rationale, '').trim().slice(0, 400),
      expectedGain: asString(step.expectedGain, '').trim().slice(0, 180),
    }))
    .filter((step) => step.title.length > 0);

  return {
    summary: asString(raw.summary, ''),
    progressNarrative: asString(raw.progressNarrative, ''),
    nextSteps,
  };
}
