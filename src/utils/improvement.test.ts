import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateTpoMetrics,
  analyzeSkillGaps,
  buildAnonymizedStudentCode,
  compareReadinessSnapshots,
  computeExplainableBreakdown,
  computeNextAdaptiveDifficulty,
  extractRepeatedlyMisunderstoodTopics,
  recommendNextLearningActivities,
} from './improvement';
import { calculatePlacementReadiness } from './scoring';
import type {
  AdaptiveSessionRecord,
  ReadinessSnapshotRecord,
  RoleRequirementBlueprint,
  StudentCohortMetricRecord,
} from '../types';

test('analyzeSkillGaps identifies missing skills and prioritizes critical weaknesses accurately', () => {
  const readiness = calculatePlacementReadiness({
    resumeAnalyses: [
      {
        id: 'r1',
        userId: 'u1',
        resumeId: 'doc1',
        fileName: 'cv.pdf',
        targetRole: 'Full Stack Developer',
        overallScore: 68,
        atsScore: 65,
        identifiedSkills: ['React', 'Node.js'],
        educationAnalysis: '',
        experienceAnalysis: '',
        projectAnalysis: '',
        strengths: [],
        weaknesses: [],
        missingKeywords: [],
        improvementSuggestions: [],
        recommendedSkills: [],
        createdAtIso: '2026-12-01T00:00:00Z',
      },
    ],
    interviews: [],
    codingProgress: [],
    totalDsaProblems: 20,
    aptitudeResults: [],
  });

  const blueprint: RoleRequirementBlueprint = {
    role: 'Full Stack Developer',
    requiredSkills: ['React', 'TypeScript', 'Docker', 'SQL'],
    targetScores: { dsa: 75, aptitude: 70, technical: 75, interview: 75, resume: 80 },
  };

  const report = analyzeSkillGaps({
    studentSkills: ['TypeScript'],
    resumeSkills: ['React', 'Node.js'],
    requirement: blueprint,
    readiness,
  });

  assert.deepEqual(report.matchedSkills, ['React', 'TypeScript']);
  assert.deepEqual(report.missingSkills, ['Docker', 'SQL']);
  assert.equal(report.skillMatchPercent, 50);
  assert.equal(report.prioritizedWeaknesses[0]?.priority, 'Critical');
  assert.equal(report.prioritizedWeaknesses.length, 5);
});

test('computeNextAdaptiveDifficulty escalates on 2-streak and steps down on consecutive misses', () => {
  const up = computeNextAdaptiveDifficulty('Easy', [{ isCorrect: true }, { isCorrect: true }]);
  assert.equal(up.nextDifficulty, 'Medium');

  const upHard = computeNextAdaptiveDifficulty('Medium', [{ isCorrect: true }, { isCorrect: true }]);
  assert.equal(upHard.nextDifficulty, 'Hard');

  const down = computeNextAdaptiveDifficulty('Medium', [{ isCorrect: false }, { isCorrect: false }]);
  assert.equal(down.nextDifficulty, 'Easy');

  const stay = computeNextAdaptiveDifficulty('Medium', [{ isCorrect: true }]);
  assert.equal(stay.nextDifficulty, 'Medium');
});

test('extractRepeatedlyMisunderstoodTopics ranks repeated problem areas', () => {
  const sessions: AdaptiveSessionRecord[] = [
    {
      id: 's1',
      userId: 'u1',
      domain: 'DSA',
      targetRole: 'Software Developer',
      questionsAnswered: 5,
      correctCount: 3,
      accuracyPercent: 60,
      startingDifficulty: 'Medium',
      endingDifficulty: 'Medium',
      misunderstoodTopics: ['Dynamic Programming', 'Graphs'],
      masteredTopics: ['Arrays'],
      createdAtIso: '2026-12-01T00:00:00Z',
    },
    {
      id: 's2',
      userId: 'u1',
      domain: 'DSA',
      targetRole: 'Software Developer',
      questionsAnswered: 5,
      correctCount: 4,
      accuracyPercent: 80,
      startingDifficulty: 'Medium',
      endingDifficulty: 'Hard',
      misunderstoodTopics: ['Dynamic Programming'],
      masteredTopics: ['Trees'],
      createdAtIso: '2026-12-02T00:00:00Z',
    },
  ];

  const ranked = extractRepeatedlyMisunderstoodTopics(sessions);
  assert.equal(ranked[0]?.topic, 'Dynamic Programming');
  assert.equal(ranked[0]?.missCount, 2);
});

test('computeExplainableBreakdown and compareReadinessSnapshots measure exact progress delta', () => {
  const current = calculatePlacementReadiness({
    resumeAnalyses: [
      {
        id: 'r1',
        userId: 'u1',
        resumeId: 'doc1',
        fileName: 'cv.pdf',
        targetRole: 'Software Developer',
        overallScore: 84,
        atsScore: 80,
        identifiedSkills: [],
        educationAnalysis: '',
        experienceAnalysis: '',
        projectAnalysis: '',
        strengths: [],
        weaknesses: [],
        missingKeywords: [],
        improvementSuggestions: [],
        recommendedSkills: [],
        createdAtIso: '2026-12-05T00:00:00Z',
      },
    ],
    interviews: [],
    codingProgress: [],
    totalDsaProblems: 20,
    aptitudeResults: [
      {
        id: 'a1',
        userId: 'u1',
        category: 'Quantitative Aptitude',
        scorePercent: 80,
        correctCount: 4,
        totalQuestions: 5,
        timeSpentSeconds: 100,
        createdAtIso: '2026-12-05T00:00:00Z',
      },
    ],
    weights: { dsa: 25, aptitude: 20, technical: 20, interview: 15, resume: 20 },
  });

  const explainable = computeExplainableBreakdown(current);
  const effectiveWeightTotal = explainable.reduce((s, e) => s + e.effectiveWeightPercent, 0);
  assert.equal(effectiveWeightTotal, 100);

  const prev: ReadinessSnapshotRecord = {
    id: 'snap1',
    userId: 'u1',
    label: 'Baseline',
    overallScore: 70,
    completedCategories: 2,
    categoryScores: { dsa: null, aptitude: 65, technical: null, interview: null, resume: 75 },
    createdAtIso: '2026-12-01T00:00:00Z',
  };

  const diff = compareReadinessSnapshots(prev, current);
  assert.equal(diff.overallDelta, 12); // current = 82, previous = 70
  assert.equal(diff.improvedAreas.length, 2);
});

test('aggregateTpoMetrics computes department averages, common skill gaps, and at-risk students', () => {
  const cohort: StudentCohortMetricRecord[] = [
    {
      id: 'm1',
      userId: 'u1',
      studentCode: 'CSE-27-1001',
      department: 'Computer Science',
      graduationYear: 2027,
      targetRole: 'Full Stack Developer',
      overallScore: 82,
      completedCategories: 5,
      dsaScore: 78,
      aptitudeScore: 85,
      technicalScore: 80,
      interviewScore: 84,
      resumeScore: 83,
      missingSkills: ['Docker', 'System Design'],
      needsTraining: false,
      updatedAtIso: '2026-12-06T00:00:00Z',
    },
    {
      id: 'm2',
      userId: 'u2',
      studentCode: 'ECE-27-2004',
      department: 'Electronics',
      graduationYear: 2027,
      targetRole: 'Software Developer',
      overallScore: 48,
      completedCategories: 3,
      dsaScore: 40,
      aptitudeScore: 55,
      technicalScore: null,
      interviewScore: null,
      resumeScore: 50,
      missingSkills: ['Docker', 'DSA', 'SQL'],
      needsTraining: true,
      updatedAtIso: '2026-12-06T00:00:00Z',
    },
  ];

  const agg = aggregateTpoMetrics(cohort);
  assert.equal(agg.totalStudents, 2);
  assert.equal(agg.averageReadiness, 65);
  assert.equal(agg.placementReadyCount, 1);
  assert.equal(agg.needsTrainingCount, 1);
  assert.equal(agg.commonSkillGaps[0]?.skill, 'Docker');
  assert.equal(agg.commonSkillGaps[0]?.studentCount, 2);
  assert.equal(agg.departmentBreakdown[0]?.department, 'Computer Science');
  assert.match(buildAnonymizedStudentCode('Computer Science', 2027, 'uid_abc'), /^COM-27-\d{4}$/);
});

test('improvement utilities safely handle partial or undefined fields without throwing .length errors', () => {
  const partialSessions = [
    { id: 's1', misunderstoodTopics: undefined } as unknown as AdaptiveSessionRecord,
  ];
  assert.deepEqual(extractRepeatedlyMisunderstoodTopics(partialSessions), []);

  const partialCohort = [
    { id: 'm1', department: undefined, missingSkills: undefined, overallScore: null, completedCategories: 0 } as unknown as StudentCohortMetricRecord,
  ];
  const agg = aggregateTpoMetrics(partialCohort);
  assert.equal(agg.totalStudents, 1);
  assert.equal(agg.departmentBreakdown[0]?.department, 'Unspecified');
  assert.match(buildAnonymizedStudentCode(undefined as unknown as string, NaN, undefined as unknown as string), /^GEN-27-\d{4}$/);
});

test('recommendNextLearningActivities prioritizes incomplete weighted pillars and adaptive weak topics', () => {
  const readiness = calculatePlacementReadiness({
    resumeAnalyses: [
      {
        id: 'r1',
        userId: 'u1',
        resumeId: 'doc1',
        fileName: 'cv.pdf',
        targetRole: 'Full Stack Developer',
        overallScore: 62,
        atsScore: 60,
        identifiedSkills: ['React'],
        educationAnalysis: '',
        experienceAnalysis: '',
        projectAnalysis: '',
        strengths: [],
        weaknesses: [],
        missingKeywords: [],
        improvementSuggestions: [],
        recommendedSkills: [],
        createdAtIso: '2026-12-01T00:00:00Z',
      },
    ],
    interviews: [],
    codingProgress: [],
    totalDsaProblems: 20,
    aptitudeResults: [],
  });

  const activities = recommendNextLearningActivities({
    readiness,
    misunderstoodTopics: [{ topic: 'Dynamic Programming', missCount: 3 }],
    hasRoadmap: false,
  });

  assert.ok(activities.length >= 3);
  assert.equal(activities[0]?.priority, 'Critical');
  assert.ok(activities.some((a) => a.targetNav === 'adaptive' && a.title.includes('Dynamic Programming')));
  assert.ok(activities.some((a) => a.targetNav === 'dsa'));

  // When all pillars exist and resume is the weakest completed pillar, resume boost is prioritized
  const allComplete = calculatePlacementReadiness({
    resumeAnalyses: [
      {
        id: 'r1',
        userId: 'u1',
        resumeId: 'doc1',
        fileName: 'cv.pdf',
        targetRole: 'Full Stack Developer',
        overallScore: 52,
        atsScore: 50,
        identifiedSkills: ['React'],
        educationAnalysis: '',
        experienceAnalysis: '',
        projectAnalysis: '',
        strengths: [],
        weaknesses: [],
        missingKeywords: [],
        improvementSuggestions: [],
        recommendedSkills: [],
        createdAtIso: '2026-12-01T00:00:00Z',
      },
    ],
    interviews: [
      {
        id: 'i1',
        userId: 'u1',
        jobRole: 'Full Stack Developer',
        difficulty: 'Medium',
        interviewType: 'Technical',
        status: 'completed',
        totalQuestions: 4,
        answeredCount: 4,
        overallScore: 85,
        technicalScore: 86,
        relevanceScore: 85,
        communicationScore: 84,
        createdAtIso: '2026-12-01T00:00:00Z',
      },
    ],
    codingProgress: Array.from({ length: 18 }, (_, i) => ({
      id: `c${i}`,
      userId: 'u1',
      problemId: `p${i}`,
      topic: 'Arrays',
      difficulty: 'Medium' as const,
      status: 'solved' as const,
      notes: '',
      codeDraft: '',
      updatedAtIso: '2026-12-01T00:00:00Z',
    })),
    totalDsaProblems: 20,
    aptitudeResults: [
      {
        id: 'a1',
        userId: 'u1',
        category: 'Quantitative Aptitude',
        scorePercent: 88,
        correctCount: 7,
        totalQuestions: 8,
        timeSpentSeconds: 200,
        createdAtIso: '2026-12-01T00:00:00Z',
      },
    ],
  });
  const boostActivities = recommendNextLearningActivities({ readiness: allComplete });
  assert.equal(boostActivities[0]?.targetNav, 'resume');
});

