export type ThemeMode = 'light' | 'dark';

export type NavSection =
  | 'dashboard'
  | 'resume'
  | 'interview'
  | 'readiness'
  | 'gap'
  | 'adaptive'
  | 'roadmap'
  | 'dsa'
  | 'aptitude'
  | 'portal'
  | 'tpo'
  | 'profile';

export interface UserProfile {
  userId: string;
  name: string;
  email: string;
  college: string;
  degree: string;
  branch: string;
  graduationYear: number;
  skills: string[];
  targetRole: string;
  resumeSummary: string;
  dailyStudyHours: number;
  experienceLevel: 'Beginner' | 'Intermediate' | 'Advanced';
  preferredMode: 'light' | 'dark' | 'system';
  shareAnonymizedTpoMetrics?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ResumeAnalysisRecord {
  id: string;
  userId: string;
  resumeId: string;
  fileName: string;
  targetRole: string;
  overallScore: number;
  atsScore: number;
  identifiedSkills: string[];
  educationAnalysis: string;
  experienceAnalysis: string;
  projectAnalysis: string;
  strengths: string[];
  weaknesses: string[];
  missingKeywords: string[];
  improvementSuggestions: string[];
  recommendedSkills: string[];
  createdAtIso: string;
}

export interface InterviewQuestionItem {
  question: string;
  focusArea: string;
  expectedKeyPoints: string[];
}

export interface InterviewAnswerFeedback {
  id?: string;
  interviewId: string;
  questionIndex: number;
  question: string;
  answer: string;
  score: number;
  technicalScore: number;
  relevanceScore: number;
  communicationScore: number;
  feedback: string;
  suggestions: string[];
  idealAnswerSummary?: string;
  technicalWeaknesses?: string[];
  communicationWeaknesses?: string[];
  followUpQuestion?: string;
  followUpFocus?: string;
  isFollowUp?: boolean;
  createdAtIso?: string;
}

export interface MockInterviewRecord {
  id: string;
  userId: string;
  jobRole: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  interviewType: 'Technical' | 'HR' | 'DSA' | 'Role-Based';
  status: 'in_progress' | 'completed';
  totalQuestions: number;
  answeredCount: number;
  overallScore?: number;
  technicalScore?: number;
  relevanceScore?: number;
  communicationScore?: number;
  strengths?: string[];
  weaknesses?: string[];
  improvements?: string[];
  createdAtIso: string;
}

export interface RoadmapTask {
  id: string;
  title: string;
  type: string;
}

export interface RoadmapPhase {
  id: string;
  title: string;
  durationWeeks: string;
  weeklyTarget: string;
  topics: string[];
  recommendedProject: string;
  tasks: RoadmapTask[];
}

export interface CareerRoadmapRecord {
  id: string;
  userId: string;
  targetCareer: string;
  experienceLevel: 'Beginner' | 'Intermediate' | 'Advanced';
  hoursPerDay: number;
  currentSkills: string[];
  interests: string;
  summary: string;
  phases: RoadmapPhase[];
  completedTaskIds: string[];
  totalTasks: number;
  createdAtIso: string;
}

export type DsaTopic =
  | 'Arrays'
  | 'Strings'
  | 'Linked Lists'
  | 'Stacks'
  | 'Queues'
  | 'Trees'
  | 'Graphs'
  | 'Sorting'
  | 'Searching'
  | 'Dynamic Programming';

export interface DsaProblem {
  id: string;
  title: string;
  topic: DsaTopic;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  description: string;
  constraints: string[];
  sampleInput: string;
  sampleOutput: string;
  explanation: string;
  starterCode: string;
  companies: string[];
}

export interface CodingProgressRecord {
  id: string;
  userId: string;
  problemId: string;
  topic: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  status: 'unsolved' | 'attempted' | 'solved';
  notes: string;
  codeDraft: string;
  updatedAtIso: string;
}

export type AptitudeCategory = 'Quantitative Aptitude' | 'Logical Reasoning' | 'Verbal Ability';

export interface AptitudeQuestion {
  id: string;
  category: AptitudeCategory;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface AptitudeResultRecord {
  id: string;
  userId: string;
  category: AptitudeCategory;
  scorePercent: number;
  correctCount: number;
  totalQuestions: number;
  timeSpentSeconds: number;
  createdAtIso: string;
}

export interface ReadinessWeights {
  dsa: number;
  aptitude: number;
  technical: number;
  interview: number;
  resume: number;
}

export interface ReadinessCategoryScore {
  key: keyof ReadinessWeights;
  label: string;
  score: number | null;
  weight: number;
  status: 'complete' | 'incomplete';
  detail: string;
}

export interface ReadinessEvaluation {
  overallScore: number | null;
  completedCount: number;
  totalCategories: number;
  categories: ReadinessCategoryScore[];
  strongestAreas: ReadinessCategoryScore[];
  weakestAreas: ReadinessCategoryScore[];
  incompleteAreas: ReadinessCategoryScore[];
}

export interface InternshipOpportunity {
  id: string;
  title: string;
  company: string;
  opportunityType: 'Internship' | 'Full-Time Placement';
  roleCategory: string;
  location: string;
  eligibility: string;
  skills: string[];
  applyUrl: string;
  sourceType: 'Verified Career Portal' | 'Sample Development Listing';
  description: string;
  isActive: boolean;
}

export interface ActivityFeedItem {
  id: string;
  type: 'resume' | 'interview' | 'aptitude' | 'dsa' | 'roadmap' | 'adaptive' | 'gap';
  title: string;
  detail: string;
  scoreLabel?: string;
  timestampIso: string;
}

// --- Hack2skill Campus Enhancements ---

export interface RoleRequirementBlueprint {
  role: string;
  requiredSkills: string[];
  targetScores: {
    dsa: number;
    aptitude: number;
    technical: number;
    interview: number;
    resume: number;
  };
}

export interface PrioritizedWeakness {
  id: string;
  area: string;
  priority: 'Critical' | 'High' | 'Moderate';
  currentScore: number | null;
  targetScore: number;
  gapPoints: number;
  reason: string;
  recommendedAction: string;
  targetNav: NavSection;
}

export interface SkillGapReport {
  targetRole: string;
  requiredSkills: string[];
  matchedSkills: string[];
  missingSkills: string[];
  skillMatchPercent: number;
  prioritizedWeaknesses: PrioritizedWeakness[];
}

export interface GapAnalysisAiItem {
  skill: string;
  priority: 'Critical' | 'High' | 'Moderate';
  whyItMatters: string;
  activity: string;
  estimatedHours: number;
}

export interface GapAnalysisRecord {
  id: string;
  userId: string;
  targetRole: string;
  skillMatchPercent: number;
  missingSkills: string[];
  summary: string;
  recommendations: GapAnalysisAiItem[];
  createdAtIso: string;
}

export type AdaptiveDifficulty = 'Easy' | 'Medium' | 'Hard';

export interface AdaptiveQuestionItem {
  question: string;
  topic: string;
  difficulty: AdaptiveDifficulty;
  options: string[];
  correctIndex: number;
  explanation: string;
  remediationTip: string;
  recommendedPractice: string;
}

export interface AdaptiveAttemptEntry {
  question: string;
  topic: string;
  difficulty: AdaptiveDifficulty;
  selectedIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
  remediationTip: string;
  recommendedPractice: string;
}

export interface AdaptiveSessionRecord {
  id: string;
  userId: string;
  domain: string;
  targetRole: string;
  questionsAnswered: number;
  correctCount: number;
  accuracyPercent: number;
  startingDifficulty: AdaptiveDifficulty;
  endingDifficulty: AdaptiveDifficulty;
  misunderstoodTopics: string[];
  masteredTopics: string[];
  createdAtIso: string;
}

export interface ReadinessSnapshotRecord {
  id: string;
  userId: string;
  label: string;
  overallScore: number | null;
  completedCategories: number;
  categoryScores: {
    dsa: number | null;
    aptitude: number | null;
    technical: number | null;
    interview: number | null;
    resume: number | null;
  };
  createdAtIso: string;
}

export interface StudentCohortMetricRecord {
  id: string;
  userId: string;
  studentCode: string;
  department: string;
  graduationYear: number;
  targetRole: string;
  overallScore: number | null;
  completedCategories: number;
  dsaScore: number | null;
  aptitudeScore: number | null;
  technicalScore: number | null;
  interviewScore: number | null;
  resumeScore: number | null;
  missingSkills: string[];
  needsTraining: boolean;
  isSample?: boolean;
  updatedAtIso: string;
}

