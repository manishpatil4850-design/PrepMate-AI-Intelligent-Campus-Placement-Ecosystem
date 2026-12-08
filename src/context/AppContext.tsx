import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  ensureAnonymousSession,
  handleFirestoreError,
  onAuthStateChanged,
  OperationType,
  type User,
} from '../lib/firebase';
import {
  CURATED_INTERNSHIPS,
  DEMO_ADAPTIVE_SESSIONS,
  DEMO_APTITUDE_RESULTS,
  DEMO_CODING_PROGRESS,
  DEMO_GAP_ANALYSES,
  DEMO_INTERVIEWS,
  DEMO_PROFILE,
  DEMO_READINESS_SNAPSHOTS,
  DEMO_RESUME_ANALYSES,
  DEMO_ROADMAP,
  DSA_PROBLEMS,
  ROLE_REQUIREMENTS,
} from '../data/curatedData';
import {
  calculatePlacementReadiness,
  DEFAULT_READINESS_WEIGHTS,
  normalizeWeights,
} from '../utils/scoring';
import { analyzeSkillGaps, buildAnonymizedStudentCode } from '../utils/improvement';
import {
  asClampedScore,
  asString,
  asStringArray,
  asTrimmedString,
  normalizeAdaptiveSessionDoc,
  normalizeAptitudeResultDoc,
  normalizeCareerRoadmapDoc,
  normalizeCodingProgressDoc,
  normalizeCohortMetricDoc,
  normalizeGapAnalysisDoc,
  normalizeGapRecommendations,
  normalizeInternshipDoc,
  normalizeInterviewFeedbackDoc,
  normalizeMockInterviewDoc,
  normalizeReadinessSnapshotDoc,
  normalizeResumeAnalysisDoc,
  normalizeRoadmapPhases,
  normalizeUserProfileDoc,
} from '../utils/normalizers';
import type {
  ActivityFeedItem,
  AdaptiveSessionRecord,
  AptitudeResultRecord,
  CareerRoadmapRecord,
  CodingProgressRecord,
  GapAnalysisRecord,
  InternshipOpportunity,
  InterviewAnswerFeedback,
  MockInterviewRecord,
  NavSection,
  ReadinessEvaluation,
  ReadinessSnapshotRecord,
  ReadinessWeights,
  ResumeAnalysisRecord,
  StudentCohortMetricRecord,
  ThemeMode,
  UserProfile,
} from '../types';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface LocalWorkspaceSnapshot {
  profile: UserProfile;
  resumeAnalyses: ResumeAnalysisRecord[];
  interviews: MockInterviewRecord[];
  interviewFeedbacks: Record<string, InterviewAnswerFeedback[]>;
  roadmap: CareerRoadmapRecord | null;
  codingProgress: CodingProgressRecord[];
  aptitudeResults: AptitudeResultRecord[];
  readinessWeights: ReadinessWeights;
  gapAnalyses: GapAnalysisRecord[];
  adaptiveSessions: AdaptiveSessionRecord[];
  readinessSnapshots: ReadinessSnapshotRecord[];
  tpoCohortMetrics: StudentCohortMetricRecord[];
}

interface AppContextValue {
  dataLoading: boolean;
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (mode: ThemeMode) => void;
  activeNav: NavSection;
  setActiveNav: (nav: NavSection) => void;
  toasts: ToastMessage[];
  notify: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;

  // Domain Data
  profile: UserProfile | null;
  resumeAnalyses: ResumeAnalysisRecord[];
  interviews: MockInterviewRecord[];
  interviewFeedbacks: Record<string, InterviewAnswerFeedback[]>;
  roadmap: CareerRoadmapRecord | null;
  codingProgress: CodingProgressRecord[];
  aptitudeResults: AptitudeResultRecord[];
  readinessWeights: ReadinessWeights;
  readiness: ReadinessEvaluation;
  internships: InternshipOpportunity[];
  recentActivities: ActivityFeedItem[];
  gapAnalyses: GapAnalysisRecord[];
  adaptiveSessions: AdaptiveSessionRecord[];
  readinessSnapshots: ReadinessSnapshotRecord[];
  tpoCohortMetrics: StudentCohortMetricRecord[];
  tpoCohortLoading: boolean;

  // Domain Mutations
  saveProfile: (updates: Partial<UserProfile>) => Promise<void>;
  saveResumeAndAnalysis: (params: {
    fileName: string;
    fileSizeBytes: number;
    targetRole: string;
    extractedText: string;
    analysis: Omit<ResumeAnalysisRecord, 'id' | 'userId' | 'resumeId' | 'fileName' | 'targetRole' | 'createdAtIso'>;
  }) => Promise<ResumeAnalysisRecord>;
  createMockInterviewSession: (params: {
    jobRole: string;
    difficulty: 'Easy' | 'Medium' | 'Hard';
    interviewType: 'Technical' | 'HR' | 'DSA' | 'Role-Based';
    totalQuestions: number;
  }) => Promise<MockInterviewRecord>;
  recordInterviewAnswer: (feedback: Omit<InterviewAnswerFeedback, 'id' | 'createdAtIso'>) => Promise<void>;
  completeMockInterview: (
    interviewId: string,
    report: {
      answeredCount: number;
      overallScore: number;
      technicalScore: number;
      relevanceScore: number;
      communicationScore: number;
      strengths: string[];
      weaknesses: string[];
      improvements: string[];
    }
  ) => Promise<void>;
  loadFeedbackForInterview: (interviewId: string) => Promise<InterviewAnswerFeedback[]>;
  saveCareerRoadmap: (roadmapData: Omit<CareerRoadmapRecord, 'id' | 'userId' | 'createdAtIso'>) => Promise<CareerRoadmapRecord>;
  toggleRoadmapTask: (taskId: string) => Promise<void>;
  saveCodingProgress: (params: {
    problemId: string;
    topic: string;
    difficulty: 'Easy' | 'Medium' | 'Hard';
    status: 'unsolved' | 'attempted' | 'solved';
    notes: string;
    codeDraft: string;
  }) => Promise<void>;
  saveAptitudeResult: (params: {
    category: AptitudeResultRecord['category'];
    scorePercent: number;
    correctCount: number;
    totalQuestions: number;
    timeSpentSeconds: number;
  }) => Promise<AptitudeResultRecord>;
  updateReadinessWeights: (weights: ReadinessWeights) => Promise<void>;
  saveGapAnalysis: (params: Omit<GapAnalysisRecord, 'id' | 'userId' | 'createdAtIso'>) => Promise<GapAnalysisRecord>;
  saveAdaptiveSession: (params: Omit<AdaptiveSessionRecord, 'id' | 'userId' | 'createdAtIso'>) => Promise<AdaptiveSessionRecord>;
  saveReadinessSnapshot: (label: string) => Promise<ReadinessSnapshotRecord>;
  syncOwnCohortMetric: () => Promise<void>;
  refreshTpoCohortMetrics: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const WORKSPACE_ID_STORAGE_KEY = 'prepmate-workspace-id';
const WORKSPACE_DATA_STORAGE_KEY = 'prepmate-workspace-v1';

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function getOrCreateWorkspaceId(): string {
  if (typeof window === 'undefined') return 'local_student_01';
  try {
    const existing = window.localStorage.getItem(WORKSPACE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,128}$/.test(existing)) {
      return existing;
    }
    const created = makeDocId('student');
    window.localStorage.setItem(WORKSPACE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return 'local_student_01';
  }
}

function getDefaultWorkspaceSnapshot(): LocalWorkspaceSnapshot {
  return {
    profile: { ...DEMO_PROFILE, userId: getOrCreateWorkspaceId() },
    resumeAnalyses: DEMO_RESUME_ANALYSES,
    interviews: DEMO_INTERVIEWS,
    interviewFeedbacks: {},
    roadmap: DEMO_ROADMAP,
    codingProgress: DEMO_CODING_PROGRESS,
    aptitudeResults: DEMO_APTITUDE_RESULTS,
    readinessWeights: DEFAULT_READINESS_WEIGHTS,
    gapAnalyses: DEMO_GAP_ANALYSES,
    adaptiveSessions: DEMO_ADAPTIVE_SESSIONS,
    readinessSnapshots: DEMO_READINESS_SNAPSHOTS,
    tpoCohortMetrics: [],
  };
}

function loadInitialWorkspace(): LocalWorkspaceSnapshot {
  const fallback = getDefaultWorkspaceSnapshot();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_DATA_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LocalWorkspaceSnapshot>;
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      profile: parsed.profile && typeof parsed.profile === 'object'
        ? { ...fallback.profile, ...parsed.profile }
        : fallback.profile,
      resumeAnalyses: Array.isArray(parsed.resumeAnalyses) ? parsed.resumeAnalyses : fallback.resumeAnalyses,
      interviews: Array.isArray(parsed.interviews) ? parsed.interviews : fallback.interviews,
      interviewFeedbacks:
        parsed.interviewFeedbacks && typeof parsed.interviewFeedbacks === 'object'
          ? parsed.interviewFeedbacks
          : {},
      roadmap: parsed.roadmap !== undefined ? parsed.roadmap : fallback.roadmap,
      codingProgress: Array.isArray(parsed.codingProgress) ? parsed.codingProgress : fallback.codingProgress,
      aptitudeResults: Array.isArray(parsed.aptitudeResults) ? parsed.aptitudeResults : fallback.aptitudeResults,
      readinessWeights: parsed.readinessWeights
        ? normalizeWeights(parsed.readinessWeights)
        : DEFAULT_READINESS_WEIGHTS,
      gapAnalyses: Array.isArray(parsed.gapAnalyses) ? parsed.gapAnalyses : fallback.gapAnalyses,
      adaptiveSessions: Array.isArray(parsed.adaptiveSessions) ? parsed.adaptiveSessions : fallback.adaptiveSessions,
      readinessSnapshots: Array.isArray(parsed.readinessSnapshots)
        ? parsed.readinessSnapshots
        : fallback.readinessSnapshots,
      tpoCohortMetrics: Array.isArray(parsed.tpoCohortMetrics) ? parsed.tpoCohortMetrics : [],
    };
  } catch {
    return fallback;
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const initialWorkspace = useMemo(() => loadInitialWorkspace(), []);

  const [user, setUser] = useState<User | null>(null);
  const [dataLoading] = useState(false);
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [theme, setThemeState] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return 'dark';
    const saved = window.localStorage.getItem('prepmate-theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return 'dark';
  });
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;
  const userDocExistsRef = useRef(false);
  const anonInitStartedRef = useRef(false);

  // Domain state (immediately hydrated from local workspace / starter data)
  const [profile, setProfile] = useState<UserProfile | null>(initialWorkspace.profile);
  const [resumeAnalyses, setResumeAnalyses] = useState<ResumeAnalysisRecord[]>(initialWorkspace.resumeAnalyses);
  const [interviews, setInterviews] = useState<MockInterviewRecord[]>(initialWorkspace.interviews);
  const [interviewFeedbacks, setInterviewFeedbacks] = useState<Record<string, InterviewAnswerFeedback[]>>(
    initialWorkspace.interviewFeedbacks
  );
  const [roadmap, setRoadmap] = useState<CareerRoadmapRecord | null>(initialWorkspace.roadmap);
  const [codingProgress, setCodingProgress] = useState<CodingProgressRecord[]>(initialWorkspace.codingProgress);
  const [aptitudeResults, setAptitudeResults] = useState<AptitudeResultRecord[]>(initialWorkspace.aptitudeResults);
  const [readinessWeights, setReadinessWeights] = useState<ReadinessWeights>(initialWorkspace.readinessWeights);
  const [internships, setInternships] = useState<InternshipOpportunity[]>(CURATED_INTERNSHIPS);
  const [gapAnalyses, setGapAnalyses] = useState<GapAnalysisRecord[]>(initialWorkspace.gapAnalyses);
  const [adaptiveSessions, setAdaptiveSessions] = useState<AdaptiveSessionRecord[]>(initialWorkspace.adaptiveSessions);
  const [readinessSnapshots, setReadinessSnapshots] = useState<ReadinessSnapshotRecord[]>(
    initialWorkspace.readinessSnapshots
  );
  const [tpoCohortMetrics, setTpoCohortMetrics] = useState<StudentCohortMetricRecord[]>(
    initialWorkspace.tpoCohortMetrics
  );
  const [tpoCohortLoading, setTpoCohortLoading] = useState(false);

  // Persist workspace state to localStorage automatically
  useEffect(() => {
    if (typeof window === 'undefined' || !profile) return;
    try {
      const snapshot: LocalWorkspaceSnapshot = {
        profile,
        resumeAnalyses,
        interviews,
        interviewFeedbacks,
        roadmap,
        codingProgress,
        aptitudeResults,
        readinessWeights,
        gapAnalyses,
        adaptiveSessions,
        readinessSnapshots,
        tpoCohortMetrics,
      };
      window.localStorage.setItem(WORKSPACE_DATA_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }, [
    profile,
    resumeAnalyses,
    interviews,
    interviewFeedbacks,
    roadmap,
    codingProgress,
    aptitudeResults,
    readinessWeights,
    gapAnalyses,
    adaptiveSessions,
    readinessSnapshots,
    tpoCohortMetrics,
  ]);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = makeDocId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('prepmate-theme', mode);
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('prepmate-theme', next);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  // Establish silent per-browser Firebase session without any login or UI gate
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      userDocExistsRef.current = false;
      if (!firebaseUser && !anonInitStartedRef.current) {
        anonInitStartedRef.current = true;
        void ensureAnonymousSession();
      }
    });
    return unsubscribe;
  }, []);

  // Load active Firestore internship catalog (read-only) independently of session state
  useEffect(() => {
    let cancelled = false;
    getDocs(query(collection(db, 'internships'), where('isActive', '==', true), limit(50)))
      .then((internshipSnap) => {
        if (cancelled || !internshipSnap || internshipSnap.empty) return;
        const fromDb: InternshipOpportunity[] = internshipSnap.docs.map((d) =>
          normalizeInternshipDoc(d.id, d.data())
        );
        setInternships([...fromDb, ...CURATED_INTERNSHIPS]);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Hydrate existing Cloud Firestore records silently if this session already saved data
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    async function hydrateCloudData(firebaseUser: User) {
      const uid = firebaseUser.uid;
      try {
        const userRef = doc(db, 'users', uid);
        const [
          userSnap,
          resumeSnap,
          interviewSnap,
          roadmapSnap,
          codingSnap,
          aptitudeSnap,
          scoreSnap,
          gapSnap,
          adaptiveSnap,
          snapshotSnap,
          ownCohortSnap,
        ] = await Promise.all([
          getDoc(userRef).catch(() => null),
          getDocs(query(collection(db, 'resume_analyses'), where('userId', '==', uid), limit(25))).catch(() => null),
          getDocs(query(collection(db, 'mock_interviews'), where('userId', '==', uid), limit(25))).catch(() => null),
          getDocs(query(collection(db, 'career_roadmaps'), where('userId', '==', uid), limit(5))).catch(() => null),
          getDocs(query(collection(db, 'coding_progress'), where('userId', '==', uid), limit(100))).catch(() => null),
          getDocs(query(collection(db, 'aptitude_results'), where('userId', '==', uid), limit(50))).catch(() => null),
          getDoc(doc(db, 'placement_scores', uid)).catch(() => null),
          getDocs(query(collection(db, 'gap_analyses'), where('userId', '==', uid), limit(15))).catch(() => null),
          getDocs(query(collection(db, 'adaptive_sessions'), where('userId', '==', uid), limit(30))).catch(() => null),
          getDocs(query(collection(db, 'readiness_snapshots'), where('userId', '==', uid), limit(25))).catch(() => null),
          getDoc(doc(db, 'placement_cohort_metrics', uid)).catch(() => null),
        ]);

        if (cancelled) return;

        if (userSnap && userSnap.exists()) {
          userDocExistsRef.current = true;
          setProfile(
            normalizeUserProfileDoc(uid, userSnap.data(), {
              displayName: firebaseUser.displayName,
              email: firebaseUser.email,
              theme: themeRef.current,
            })
          );
        }

        if (resumeSnap && !resumeSnap.empty) {
          setResumeAnalyses(
            resumeSnap.docs
              .map((d) => normalizeResumeAnalysisDoc(d.id, d.data()))
              .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
          );
        }

        if (interviewSnap && !interviewSnap.empty) {
          setInterviews(
            interviewSnap.docs
              .map((d) => normalizeMockInterviewDoc(d.id, d.data()))
              .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
          );
        }

        if (roadmapSnap && !roadmapSnap.empty) {
          const loadedRoadmaps = roadmapSnap.docs
            .map((d) => normalizeCareerRoadmapDoc(d.id, d.data()))
            .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
          setRoadmap(loadedRoadmaps[0]);
        }

        if (codingSnap && !codingSnap.empty) {
          setCodingProgress(codingSnap.docs.map((d) => normalizeCodingProgressDoc(d.id, d.data())));
        }

        if (aptitudeSnap && !aptitudeSnap.empty) {
          setAptitudeResults(
            aptitudeSnap.docs
              .map((d) => normalizeAptitudeResultDoc(d.id, d.data()))
              .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
          );
        }

        if (gapSnap && !gapSnap.empty) {
          setGapAnalyses(
            gapSnap.docs
              .map((d) => normalizeGapAnalysisDoc(d.id, d.data()))
              .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
          );
        }

        if (adaptiveSnap && !adaptiveSnap.empty) {
          setAdaptiveSessions(
            adaptiveSnap.docs
              .map((d) => normalizeAdaptiveSessionDoc(d.id, d.data()))
              .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso))
          );
        }

        if (snapshotSnap && !snapshotSnap.empty) {
          setReadinessSnapshots(
            snapshotSnap.docs
              .map((d) => normalizeReadinessSnapshotDoc(d.id, d.data()))
              .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso))
          );
        }

        if (scoreSnap && scoreSnap.exists() && scoreSnap.data()?.weights) {
          setReadinessWeights(normalizeWeights(scoreSnap.data().weights as ReadinessWeights));
        }

        if (ownCohortSnap && ownCohortSnap.exists()) {
          const ownRecord = normalizeCohortMetricDoc(ownCohortSnap.id, ownCohortSnap.data());
          setTpoCohortMetrics((prev) => [ownRecord, ...prev.filter((r) => r.userId !== uid)]);
        }
      } catch (err) {
        console.warn('Cloud Firestore background sync skipped:', err);
      }
    }

    void hydrateCloudData(user);
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Computed Readiness
  const readiness = useMemo(
    () =>
      calculatePlacementReadiness({
        resumeAnalyses,
        interviews,
        codingProgress,
        totalDsaProblems: DSA_PROBLEMS.length,
        aptitudeResults,
        weights: readinessWeights,
      }),
    [resumeAnalyses, interviews, codingProgress, aptitudeResults, readinessWeights]
  );

  // Recent Activities feed
  const recentActivities = useMemo<ActivityFeedItem[]>(() => {
    const items: ActivityFeedItem[] = [];
    for (const r of resumeAnalyses.slice(0, 4)) {
      items.push({
        id: `act_res_${r.id}`,
        type: 'resume',
        title: `Analyzed ${r.fileName}`,
        detail: `Target: ${r.targetRole} · ATS ${r.atsScore}/100`,
        scoreLabel: `${r.overallScore}/100`,
        timestampIso: r.createdAtIso,
      });
    }
    for (const i of interviews.slice(0, 4)) {
      items.push({
        id: `act_int_${i.id}`,
        type: 'interview',
        title: `${i.interviewType} Mock Interview (${i.difficulty})`,
        detail: `${i.jobRole} · ${i.status === 'completed' ? 'Completed' : 'In Progress'}`,
        scoreLabel: typeof i.overallScore === 'number' ? `${i.overallScore}/100` : undefined,
        timestampIso: i.createdAtIso,
      });
    }
    for (const a of aptitudeResults.slice(0, 4)) {
      items.push({
        id: `act_apt_${a.id}`,
        type: 'aptitude',
        title: `${a.category} Test`,
        detail: `${a.correctCount}/${a.totalQuestions} correct`,
        scoreLabel: `${a.scorePercent}%`,
        timestampIso: a.createdAtIso,
      });
    }
    for (const c of codingProgress.filter((p) => p.status === 'solved').slice(0, 4)) {
      const prob = DSA_PROBLEMS.find((p) => p.id === c.problemId);
      items.push({
        id: `act_dsa_${c.id}`,
        type: 'dsa',
        title: `Solved ${prob?.title ?? c.problemId}`,
        detail: `${c.topic} · ${c.difficulty}`,
        timestampIso: c.updatedAtIso,
      });
    }
    if (roadmap) {
      items.push({
        id: `act_road_${roadmap.id}`,
        type: 'roadmap',
        title: `Career Roadmap: ${roadmap.targetCareer}`,
        detail: `${roadmap.completedTaskIds.length}/${roadmap.totalTasks} tasks completed`,
        timestampIso: roadmap.createdAtIso,
      });
    }
    for (const ad of adaptiveSessions.slice(0, 3)) {
      items.push({
        id: `act_adapt_${ad.id}`,
        type: 'adaptive',
        title: `Adaptive Practice: ${ad.domain}`,
        detail: `${ad.correctCount}/${ad.questionsAnswered} correct · Ended at ${ad.endingDifficulty}`,
        scoreLabel: `${ad.accuracyPercent}%`,
        timestampIso: ad.createdAtIso,
      });
    }
    for (const g of gapAnalyses.slice(0, 2)) {
      items.push({
        id: `act_gap_${g.id}`,
        type: 'gap',
        title: `Skill Gap Diagnosis: ${g.targetRole}`,
        detail: `${g.missingSkills.length} missing role skills identified`,
        scoreLabel: `${g.skillMatchPercent}%`,
        timestampIso: g.createdAtIso,
      });
    }
    return items.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)).slice(0, 10);
  }, [resumeAnalyses, interviews, aptitudeResults, codingProgress, roadmap, adaptiveSessions, gapAnalyses]);

  // --- Domain Mutations ---

  const saveProfile = useCallback(
    async (updates: Partial<UserProfile>) => {
      const current = profile;
      if (!current) return;

      const merged: UserProfile = {
        ...current,
        name: asTrimmedString(updates.name ?? current.name, 'Student', 120),
        email: asString(updates.email ?? current.email, '').trim().slice(0, 254),
        college: asString(updates.college ?? current.college, '').trim().slice(0, 160),
        degree: asTrimmedString(updates.degree ?? current.degree, 'B.Tech', 100),
        branch: asTrimmedString(updates.branch ?? current.branch, 'Computer Science', 100),
        graduationYear: Math.max(
          2000,
          Math.min(2040, Math.round(Number(updates.graduationYear ?? current.graduationYear) || 2027))
        ),
        skills: asStringArray(updates.skills ?? current.skills, 40, 60),
        targetRole: asTrimmedString(updates.targetRole ?? current.targetRole, 'Software Developer', 120),
        resumeSummary: asString(updates.resumeSummary ?? current.resumeSummary, '').trim().slice(0, 2000),
        dailyStudyHours: Math.max(0.5, Math.min(16, Number(updates.dailyStudyHours ?? current.dailyStudyHours) || 2)),
        experienceLevel: updates.experienceLevel ?? current.experienceLevel,
        preferredMode: updates.preferredMode ?? current.preferredMode,
        shareAnonymizedTpoMetrics:
          typeof updates.shareAnonymizedTpoMetrics === 'boolean'
            ? updates.shareAnonymizedTpoMetrics
            : current.shareAnonymizedTpoMetrics ?? true,
      };

      if (user) {
        const userRef = doc(db, 'users', user.uid);
        try {
          if (userDocExistsRef.current) {
            await updateDoc(userRef, {
              name: merged.name,
              email: merged.email,
              college: merged.college,
              degree: merged.degree,
              branch: merged.branch,
              graduationYear: merged.graduationYear,
              skills: merged.skills,
              targetRole: merged.targetRole,
              resumeSummary: merged.resumeSummary,
              dailyStudyHours: merged.dailyStudyHours,
              experienceLevel: merged.experienceLevel,
              preferredMode: merged.preferredMode,
              shareAnonymizedTpoMetrics: merged.shareAnonymizedTpoMetrics,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(userRef, {
              ...merged,
              userId: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            userDocExistsRef.current = true;
          }
          if (merged.shareAnonymizedTpoMetrics === false) {
            await deleteDoc(doc(db, 'placement_cohort_metrics', user.uid)).catch(() => undefined);
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
        }
      }
      setProfile(merged);
      notify('success', 'Student profile updated.');
    },
    [profile, user, notify]
  );

  const saveResumeAndAnalysis = useCallback(
    async (params: {
      fileName: string;
      fileSizeBytes: number;
      targetRole: string;
      extractedText: string;
      analysis: Omit<ResumeAnalysisRecord, 'id' | 'userId' | 'resumeId' | 'fileName' | 'targetRole' | 'createdAtIso'>;
    }): Promise<ResumeAnalysisRecord> => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const resumeId = makeDocId('res');
      const analysisId = makeDocId('ana');
      const nowIso = new Date().toISOString();

      const record: ResumeAnalysisRecord = {
        id: analysisId,
        userId: uid,
        resumeId,
        fileName: asTrimmedString(params.fileName, 'Resume.pdf', 200),
        targetRole: asTrimmedString(params.targetRole, 'Software Developer', 120),
        overallScore: asClampedScore(params.analysis.overallScore, 0),
        atsScore: asClampedScore(params.analysis.atsScore, 0),
        identifiedSkills: asStringArray(params.analysis.identifiedSkills, 50, 80),
        educationAnalysis: asString(params.analysis.educationAnalysis, '').slice(0, 2000),
        experienceAnalysis: asString(params.analysis.experienceAnalysis, '').slice(0, 2000),
        projectAnalysis: asString(params.analysis.projectAnalysis, '').slice(0, 2000),
        strengths: asStringArray(params.analysis.strengths, 20, 350),
        weaknesses: asStringArray(params.analysis.weaknesses, 20, 350),
        missingKeywords: asStringArray(params.analysis.missingKeywords, 30, 80),
        improvementSuggestions: asStringArray(params.analysis.improvementSuggestions, 20, 400),
        recommendedSkills: asStringArray(params.analysis.recommendedSkills, 25, 80),
        createdAtIso: nowIso,
      };

      if (user) {
        try {
          await setDoc(doc(db, 'resumes', resumeId), {
            userId: uid,
            fileName: record.fileName,
            targetRole: record.targetRole,
            extractedText: params.extractedText.slice(0, 25000),
            fileSizeBytes: Math.max(0, Math.min(10485760, Math.round(params.fileSizeBytes))),
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `resumes/${resumeId}`);
        }
        try {
          await setDoc(doc(db, 'resume_analyses', analysisId), {
            userId: uid,
            resumeId,
            fileName: record.fileName,
            targetRole: record.targetRole,
            overallScore: record.overallScore,
            atsScore: record.atsScore,
            identifiedSkills: record.identifiedSkills,
            educationAnalysis: record.educationAnalysis,
            experienceAnalysis: record.experienceAnalysis,
            projectAnalysis: record.projectAnalysis,
            strengths: record.strengths,
            weaknesses: record.weaknesses,
            missingKeywords: record.missingKeywords,
            improvementSuggestions: record.improvementSuggestions,
            recommendedSkills: record.recommendedSkills,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `resume_analyses/${analysisId}`);
        }
      }

      setResumeAnalyses((prev) => [record, ...prev]);
      return record;
    },
    [user, profile]
  );

  const createMockInterviewSession = useCallback(
    async (params: {
      jobRole: string;
      difficulty: 'Easy' | 'Medium' | 'Hard';
      interviewType: 'Technical' | 'HR' | 'DSA' | 'Role-Based';
      totalQuestions: number;
    }): Promise<MockInterviewRecord> => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const interviewId = makeDocId('int');
      const record: MockInterviewRecord = {
        id: interviewId,
        userId: uid,
        jobRole: asTrimmedString(params.jobRole, 'Software Developer', 120),
        difficulty: params.difficulty,
        interviewType: params.interviewType,
        status: 'in_progress',
        totalQuestions: Math.max(0, Math.round(Number(params.totalQuestions) || 0)),
        answeredCount: 0,
        strengths: [],
        weaknesses: [],
        improvements: [],
        createdAtIso: new Date().toISOString(),
      };

      if (user) {
        try {
          await setDoc(doc(db, 'mock_interviews', interviewId), {
            userId: uid,
            jobRole: record.jobRole,
            difficulty: record.difficulty,
            interviewType: record.interviewType,
            status: 'in_progress',
            totalQuestions: record.totalQuestions,
            answeredCount: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `mock_interviews/${interviewId}`);
        }
      }

      setInterviews((prev) => [record, ...prev]);
      return record;
    },
    [user, profile]
  );

  const recordInterviewAnswer = useCallback(
    async (feedback: Omit<InterviewAnswerFeedback, 'id' | 'createdAtIso'>) => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const feedbackId = makeDocId('fb');
      const normalizedSuggestions = asStringArray(feedback.suggestions, 10, 350);
      const record: InterviewAnswerFeedback = {
        ...feedback,
        id: feedbackId,
        question: asString(feedback.question, '').slice(0, 1500),
        answer: asString(feedback.answer, '').slice(0, 6000),
        score: asClampedScore(feedback.score, 0),
        technicalScore: asClampedScore(feedback.technicalScore, 0),
        relevanceScore: asClampedScore(feedback.relevanceScore, 0),
        communicationScore: asClampedScore(feedback.communicationScore, 0),
        feedback: asString(feedback.feedback, '').slice(0, 2500),
        suggestions: normalizedSuggestions,
        createdAtIso: new Date().toISOString(),
      };

      if (user && !record.interviewId.startsWith('demo_')) {
        try {
          await setDoc(doc(db, 'interview_feedback', feedbackId), {
            userId: uid,
            interviewId: record.interviewId,
            questionIndex: record.questionIndex,
            question: record.question,
            answer: record.answer,
            score: record.score,
            technicalScore: record.technicalScore,
            relevanceScore: record.relevanceScore,
            communicationScore: record.communicationScore,
            feedback: record.feedback,
            suggestions: record.suggestions,
            createdAt: serverTimestamp(),
          });
          if (!feedback.isFollowUp) {
            await updateDoc(doc(db, 'mock_interviews', record.interviewId), {
              answeredCount: record.questionIndex + 1,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `interview_feedback/${feedbackId}`);
        }
      }

      setInterviewFeedbacks((prev) => ({
        ...prev,
        [record.interviewId]: [...(prev[record.interviewId] ?? []), record],
      }));
      if (!feedback.isFollowUp) {
        setInterviews((prev) =>
          prev.map((i) =>
            i.id === record.interviewId ? { ...i, answeredCount: record.questionIndex + 1 } : i
          )
        );
      }
    },
    [user, profile]
  );

  const completeMockInterview = useCallback(
    async (
      interviewId: string,
      report: {
        answeredCount: number;
        overallScore: number;
        technicalScore: number;
        relevanceScore: number;
        communicationScore: number;
        strengths: string[];
        weaknesses: string[];
        improvements: string[];
      }
    ) => {
      const existingSession = interviews.find((i) => i.id === interviewId);
      const maxQuestions = existingSession?.totalQuestions ?? 10;
      const normalizedReport = {
        answeredCount: Math.max(
          0,
          Math.min(maxQuestions, Math.round(Number(report.answeredCount) || 0))
        ),
        overallScore: asClampedScore(report.overallScore, 0),
        technicalScore: asClampedScore(report.technicalScore, 0),
        relevanceScore: asClampedScore(report.relevanceScore, 0),
        communicationScore: asClampedScore(report.communicationScore, 0),
        strengths: asStringArray(report.strengths, 15, 300),
        weaknesses: asStringArray(report.weaknesses, 15, 300),
        improvements: asStringArray(report.improvements, 15, 350),
      };

      if (user && !interviewId.startsWith('demo_')) {
        try {
          await updateDoc(doc(db, 'mock_interviews', interviewId), {
            status: 'completed',
            ...normalizedReport,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `mock_interviews/${interviewId}`);
        }
      }

      setInterviews((prev) =>
        prev.map((i) =>
          i.id === interviewId
            ? {
                ...i,
                status: 'completed',
                ...normalizedReport,
              }
            : i
        )
      );
    },
    [user, interviews]
  );

  const loadFeedbackForInterview = useCallback(
    async (interviewId: string): Promise<InterviewAnswerFeedback[]> => {
      if (interviewFeedbacks[interviewId]) {
        return interviewFeedbacks[interviewId];
      }
      if (!user || interviewId.startsWith('demo_')) return [];
      try {
        const snap = await getDocs(
          query(
            collection(db, 'interview_feedback'),
            where('userId', '==', user.uid),
            where('interviewId', '==', interviewId),
            limit(20)
          )
        );
        const list: InterviewAnswerFeedback[] = snap.docs
          .map((d) => normalizeInterviewFeedbackDoc(d.id, d.data()))
          .sort((a, b) => a.questionIndex - b.questionIndex);
        setInterviewFeedbacks((prev) => ({ ...prev, [interviewId]: list }));
        return list;
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'interview_feedback');
      }
    },
    [interviewFeedbacks, user]
  );

  const saveCareerRoadmap = useCallback(
    async (
      roadmapData: Omit<CareerRoadmapRecord, 'id' | 'userId' | 'createdAtIso'>
    ): Promise<CareerRoadmapRecord> => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const canUpdateExisting = Boolean(roadmap?.id && !roadmap.id.startsWith('demo_') && roadmap.userId === uid);
      const roadmapId = canUpdateExisting && roadmap ? roadmap.id : makeDocId('road');
      const normalizedPhases = normalizeRoadmapPhases(roadmapData.phases);
      const computedTasks = normalizedPhases.reduce((sum, p) => sum + p.tasks.length, 0);
      const record: CareerRoadmapRecord = {
        id: roadmapId,
        userId: uid,
        targetCareer: asTrimmedString(roadmapData.targetCareer, 'Software Developer', 120),
        experienceLevel: roadmapData.experienceLevel,
        hoursPerDay: Math.max(0.5, Math.min(16, Number(roadmapData.hoursPerDay) || 2)),
        currentSkills: asStringArray(roadmapData.currentSkills, 40, 60),
        interests: asString(roadmapData.interests, '').trim().slice(0, 500),
        summary: asString(roadmapData.summary, '').trim().slice(0, 2000),
        phases: normalizedPhases,
        completedTaskIds: asStringArray(roadmapData.completedTaskIds, 120, 60),
        totalTasks: computedTasks > 0 ? computedTasks : Math.max(0, Math.round(Number(roadmapData.totalTasks) || 0)),
        createdAtIso: new Date().toISOString(),
      };

      if (user) {
        const ref = doc(db, 'career_roadmaps', roadmapId);
        try {
          if (canUpdateExisting) {
            await updateDoc(ref, {
              targetCareer: record.targetCareer,
              experienceLevel: record.experienceLevel,
              hoursPerDay: record.hoursPerDay,
              currentSkills: record.currentSkills,
              interests: record.interests,
              summary: record.summary,
              phases: record.phases,
              completedTaskIds: record.completedTaskIds,
              totalTasks: record.totalTasks,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(ref, {
              userId: uid,
              targetCareer: record.targetCareer,
              experienceLevel: record.experienceLevel,
              hoursPerDay: record.hoursPerDay,
              currentSkills: record.currentSkills,
              interests: record.interests,
              summary: record.summary,
              phases: record.phases,
              completedTaskIds: record.completedTaskIds,
              totalTasks: record.totalTasks,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `career_roadmaps/${roadmapId}`);
        }
      }

      setRoadmap(record);
      return record;
    },
    [roadmap, user, profile]
  );

  const toggleRoadmapTask = useCallback(
    async (taskId: string) => {
      if (!roadmap) return;
      const currentCompleted = asStringArray(roadmap.completedTaskIds, 120, 60);
      const exists = currentCompleted.includes(taskId);
      const nextCompleted = exists
        ? currentCompleted.filter((id) => id !== taskId)
        : [...currentCompleted, taskId].slice(0, 120);

      const previousRoadmap = roadmap;
      setRoadmap({ ...roadmap, completedTaskIds: nextCompleted });

      if (user) {
        const isOwnedCloudDoc = !roadmap.id.startsWith('demo_') && roadmap.userId === user.uid;
        try {
          if (isOwnedCloudDoc) {
            await updateDoc(doc(db, 'career_roadmaps', roadmap.id), {
              completedTaskIds: nextCompleted,
              updatedAt: serverTimestamp(),
            });
          } else {
            const newId = makeDocId('road');
            const migrated: CareerRoadmapRecord = {
              ...roadmap,
              id: newId,
              userId: user.uid,
              completedTaskIds: nextCompleted,
            };
            await setDoc(doc(db, 'career_roadmaps', newId), {
              userId: user.uid,
              targetCareer: migrated.targetCareer,
              experienceLevel: migrated.experienceLevel,
              hoursPerDay: migrated.hoursPerDay,
              currentSkills: migrated.currentSkills,
              interests: migrated.interests,
              summary: migrated.summary,
              phases: migrated.phases,
              completedTaskIds: migrated.completedTaskIds,
              totalTasks: migrated.totalTasks,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            setRoadmap(migrated);
          }
        } catch (err) {
          setRoadmap(previousRoadmap);
          notify('error', err instanceof Error ? err.message : 'Could not save task completion.');
          handleFirestoreError(err, OperationType.UPDATE, `career_roadmaps/${roadmap.id}`);
        }
      }
    },
    [roadmap, user, notify]
  );

  const saveCodingProgress = useCallback(
    async (params: {
      problemId: string;
      topic: string;
      difficulty: 'Easy' | 'Medium' | 'Hard';
      status: 'unsolved' | 'attempted' | 'solved';
      notes: string;
      codeDraft: string;
    }) => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const docId = `${uid}_${params.problemId}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      const record: CodingProgressRecord = {
        id: docId,
        userId: uid,
        problemId: params.problemId,
        topic: asTrimmedString(params.topic, 'Arrays', 60),
        difficulty: params.difficulty,
        status: params.status,
        notes: asString(params.notes, '').slice(0, 4000),
        codeDraft: asString(params.codeDraft, '').slice(0, 12000),
        updatedAtIso: new Date().toISOString(),
      };

      if (user) {
        const ref = doc(db, 'coding_progress', docId);
        const alreadyKnown = codingProgress.some((p) => p.id === docId && p.userId === uid);
        try {
          if (alreadyKnown) {
            await updateDoc(ref, {
              status: record.status,
              notes: record.notes,
              codeDraft: record.codeDraft,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(ref, {
              userId: uid,
              problemId: record.problemId,
              topic: record.topic,
              difficulty: record.difficulty,
              status: record.status,
              notes: record.notes,
              codeDraft: record.codeDraft,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `coding_progress/${docId}`);
        }
      }

      setCodingProgress((prev) => {
        const filtered = prev.filter((p) => p.problemId !== params.problemId);
        return [record, ...filtered];
      });
    },
    [user, profile, codingProgress]
  );

  const saveAptitudeResult = useCallback(
    async (params: {
      category: AptitudeResultRecord['category'];
      scorePercent: number;
      correctCount: number;
      totalQuestions: number;
      timeSpentSeconds: number;
    }): Promise<AptitudeResultRecord> => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const docId = makeDocId('apt');
      const record: AptitudeResultRecord = {
        id: docId,
        userId: uid,
        category: params.category,
        scorePercent: params.scorePercent,
        correctCount: params.correctCount,
        totalQuestions: params.totalQuestions,
        timeSpentSeconds: params.timeSpentSeconds,
        createdAtIso: new Date().toISOString(),
      };

      if (user) {
        try {
          await setDoc(doc(db, 'aptitude_results', docId), {
            userId: uid,
            category: record.category,
            scorePercent: record.scorePercent,
            correctCount: record.correctCount,
            totalQuestions: record.totalQuestions,
            timeSpentSeconds: record.timeSpentSeconds,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `aptitude_results/${docId}`);
        }
      }

      setAptitudeResults((prev) => [record, ...prev]);
      return record;
    },
    [user, profile]
  );

  const updateReadinessWeights = useCallback(
    async (weights: ReadinessWeights) => {
      const normalized = normalizeWeights(weights);
      setReadinessWeights(normalized);

      if (user) {
        const nextEval = calculatePlacementReadiness({
          resumeAnalyses,
          interviews,
          codingProgress,
          totalDsaProblems: DSA_PROBLEMS.length,
          aptitudeResults,
          weights: normalized,
        });
        const ref = doc(db, 'placement_scores', user.uid);
        try {
          await setDoc(ref, {
            userId: user.uid,
            overallScore: nextEval.overallScore,
            weights: normalized,
            completedCategories: nextEval.completedCount,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `placement_scores/${user.uid}`);
        }
      }
      notify('success', 'Readiness scoring weights saved.');
    },
    [user, resumeAnalyses, interviews, codingProgress, aptitudeResults, notify]
  );

  const saveGapAnalysis = useCallback(
    async (
      params: Omit<GapAnalysisRecord, 'id' | 'userId' | 'createdAtIso'>
    ): Promise<GapAnalysisRecord> => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const docId = makeDocId('gap');
      const targetRole = asTrimmedString(params.targetRole, 'Software Developer', 120);
      const record: GapAnalysisRecord = {
        id: docId,
        userId: uid,
        targetRole,
        skillMatchPercent: asClampedScore(params.skillMatchPercent, 0),
        missingSkills: asStringArray(params.missingSkills, 30, 80),
        summary: asString(params.summary, '').slice(0, 2000),
        recommendations: normalizeGapRecommendations(params.recommendations, targetRole),
        createdAtIso: new Date().toISOString(),
      };

      if (user) {
        try {
          await setDoc(doc(db, 'gap_analyses', docId), {
            userId: uid,
            targetRole: record.targetRole,
            skillMatchPercent: record.skillMatchPercent,
            missingSkills: record.missingSkills,
            summary: record.summary,
            recommendations: record.recommendations,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `gap_analyses/${docId}`);
        }
      }

      setGapAnalyses((prev) => [record, ...prev]);
      return record;
    },
    [user, profile]
  );

  const saveAdaptiveSession = useCallback(
    async (
      params: Omit<AdaptiveSessionRecord, 'id' | 'userId' | 'createdAtIso'>
    ): Promise<AdaptiveSessionRecord> => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const docId = makeDocId('adp');
      const questionsAnswered = Math.max(1, Math.min(50, Math.round(Number(params.questionsAnswered) || 1)));
      const record: AdaptiveSessionRecord = {
        id: docId,
        userId: uid,
        domain: asTrimmedString(params.domain, 'DSA & Algorithms', 100),
        targetRole: asTrimmedString(params.targetRole, 'Software Developer', 120),
        questionsAnswered,
        correctCount: Math.max(0, Math.min(questionsAnswered, Math.round(Number(params.correctCount) || 0))),
        accuracyPercent: asClampedScore(params.accuracyPercent, 0),
        startingDifficulty: params.startingDifficulty,
        endingDifficulty: params.endingDifficulty,
        misunderstoodTopics: asStringArray(params.misunderstoodTopics, 30, 120),
        masteredTopics: asStringArray(params.masteredTopics, 30, 120),
        createdAtIso: new Date().toISOString(),
      };

      if (user) {
        try {
          await setDoc(doc(db, 'adaptive_sessions', docId), {
            userId: uid,
            domain: record.domain,
            targetRole: record.targetRole,
            questionsAnswered: record.questionsAnswered,
            correctCount: record.correctCount,
            accuracyPercent: record.accuracyPercent,
            startingDifficulty: record.startingDifficulty,
            endingDifficulty: record.endingDifficulty,
            misunderstoodTopics: record.misunderstoodTopics,
            masteredTopics: record.masteredTopics,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `adaptive_sessions/${docId}`);
        }
      }

      setAdaptiveSessions((prev) => [record, ...prev]);
      return record;
    },
    [user, profile]
  );

  const saveReadinessSnapshot = useCallback(
    async (label: string): Promise<ReadinessSnapshotRecord> => {
      const uid = user?.uid ?? profile?.userId ?? getOrCreateWorkspaceId();
      const docId = makeDocId('snap');
      const cleanLabel = label.trim().slice(0, 100) || `Milestone ${new Date().toLocaleDateString()}`;
      const scoreByKey = (key: keyof ReadinessWeights) =>
        readiness.categories.find((c) => c.key === key)?.score ?? null;

      const record: ReadinessSnapshotRecord = {
        id: docId,
        userId: uid,
        label: cleanLabel,
        overallScore: readiness.overallScore,
        completedCategories: readiness.completedCount,
        categoryScores: {
          dsa: scoreByKey('dsa'),
          aptitude: scoreByKey('aptitude'),
          technical: scoreByKey('technical'),
          interview: scoreByKey('interview'),
          resume: scoreByKey('resume'),
        },
        createdAtIso: new Date().toISOString(),
      };

      if (user) {
        try {
          await setDoc(doc(db, 'readiness_snapshots', docId), {
            userId: uid,
            label: record.label,
            overallScore: record.overallScore,
            completedCategories: record.completedCategories,
            categoryScores: record.categoryScores,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `readiness_snapshots/${docId}`);
        }
      }

      setReadinessSnapshots((prev) => [...prev, record]);
      notify('success', `Saved readiness snapshot "${cleanLabel}".`);
      return record;
    },
    [user, profile, readiness, notify]
  );

  const syncOwnCohortMetric = useCallback(async () => {
    if (!profile) return;
    if (profile.shareAnonymizedTpoMetrics === false) {
      if (user) {
        await deleteDoc(doc(db, 'placement_cohort_metrics', user.uid)).catch(() => undefined);
      }
      notify('info', 'Anonymized TPO sharing is disabled in your Privacy Settings.');
      return;
    }

    const uid = user?.uid ?? profile.userId ?? getOrCreateWorkspaceId();
    const roleBlueprint =
      ROLE_REQUIREMENTS.find((r) => r.role === profile.targetRole) ?? ROLE_REQUIREMENTS[0];
    const latestResumeSkills = resumeAnalyses[0]?.identifiedSkills ?? [];
    const gapReport = analyzeSkillGaps({
      studentSkills: profile.skills,
      resumeSkills: latestResumeSkills,
      requirement: roleBlueprint,
      readiness,
    });
    const scoreByKey = (key: keyof ReadinessWeights) =>
      readiness.categories.find((c) => c.key === key)?.score ?? null;

    const studentCode = buildAnonymizedStudentCode(profile.branch, profile.graduationYear, uid);
    const needsTraining =
      (readiness.overallScore ?? 0) < 60 || readiness.completedCount < 3;

    const record: StudentCohortMetricRecord = {
      id: uid,
      userId: uid,
      studentCode,
      department: (profile.branch || 'Computer Science').slice(0, 100),
      graduationYear: profile.graduationYear || 2027,
      targetRole: (profile.targetRole || 'Software Developer').slice(0, 120),
      overallScore: readiness.overallScore,
      completedCategories: readiness.completedCount,
      dsaScore: scoreByKey('dsa'),
      aptitudeScore: scoreByKey('aptitude'),
      technicalScore: scoreByKey('technical'),
      interviewScore: scoreByKey('interview'),
      resumeScore: scoreByKey('resume'),
      missingSkills: gapReport.missingSkills.slice(0, 25),
      needsTraining,
      updatedAtIso: new Date().toISOString(),
    };

    if (user) {
      const ref = doc(db, 'placement_cohort_metrics', user.uid);
      try {
        await setDoc(ref, {
          userId: user.uid,
          studentCode: record.studentCode,
          department: record.department,
          graduationYear: record.graduationYear,
          targetRole: record.targetRole,
          overallScore: record.overallScore,
          completedCategories: record.completedCategories,
          dsaScore: record.dsaScore,
          aptitudeScore: record.aptitudeScore,
          technicalScore: record.technicalScore,
          interviewScore: record.interviewScore,
          resumeScore: record.resumeScore,
          missingSkills: record.missingSkills,
          needsTraining: record.needsTraining,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `placement_cohort_metrics/${user.uid}`);
      }
    }

    setTpoCohortMetrics((prev) => [record, ...prev.filter((r) => r.userId !== uid)]);
    notify('success', `Synced anonymized readiness metrics (${studentCode}) without exposing PII.`);
  }, [profile, user, resumeAnalyses, readiness, notify]);

  const refreshTpoCohortMetrics = useCallback(async () => {
    setTpoCohortLoading(true);
    try {
      if (!user) {
        notify('info', 'Cohort analytics refreshed from local workspace.');
        return;
      }
      const listSnap = await getDocs(query(collection(db, 'placement_cohort_metrics'), limit(200))).catch(
        () => null
      );
      if (listSnap) {
        const loaded: StudentCohortMetricRecord[] = listSnap.docs.map((d) =>
          normalizeCohortMetricDoc(d.id, d.data())
        );
        setTpoCohortMetrics(loaded);
        notify('success', `Refreshed ${loaded.length} live anonymized student records.`);
        return;
      }
      const ownSnap = await getDoc(doc(db, 'placement_cohort_metrics', user.uid)).catch(() => null);
      if (ownSnap && ownSnap.exists()) {
        const ownRecord = normalizeCohortMetricDoc(ownSnap.id, ownSnap.data());
        setTpoCohortMetrics((prev) => [ownRecord, ...prev.filter((r) => r.userId !== user.uid)]);
        notify('success', 'Refreshed your live anonymized cohort metric.');
      } else {
        notify('info', 'Cohort analytics refreshed cleanly.');
      }
    } finally {
      setTpoCohortLoading(false);
    }
  }, [user, notify]);

  const value: AppContextValue = {
    dataLoading,
    theme,
    toggleTheme,
    setTheme,
    activeNav,
    setActiveNav,
    toasts,
    notify,
    dismissToast,
    profile,
    resumeAnalyses,
    interviews,
    interviewFeedbacks,
    roadmap,
    codingProgress,
    aptitudeResults,
    readinessWeights,
    readiness,
    internships,
    recentActivities,
    gapAnalyses,
    adaptiveSessions,
    readinessSnapshots,
    tpoCohortMetrics,
    tpoCohortLoading,
    saveProfile,
    saveResumeAndAnalysis,
    createMockInterviewSession,
    recordInterviewAnswer,
    completeMockInterview,
    loadFeedbackForInterview,
    saveCareerRoadmap,
    toggleRoadmapTask,
    saveCodingProgress,
    saveAptitudeResult,
    updateReadinessWeights,
    saveGapAnalysis,
    saveAdaptiveSession,
    saveReadinessSnapshot,
    syncOwnCohortMetric,
    refreshTpoCohortMetrics,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
