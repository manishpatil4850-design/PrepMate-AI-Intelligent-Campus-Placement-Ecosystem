import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePlacementReadiness,
  calculateRoadmapProgress,
  gradeAptitudeAttempt,
  isValidHttpUrl,
} from './scoring';
import type { AptitudeQuestion } from '../types';

test('calculatePlacementReadiness marks all categories incomplete when no data exists', () => {
  const res = calculatePlacementReadiness({
    resumeAnalyses: [],
    interviews: [],
    codingProgress: [],
    totalDsaProblems: 20,
    aptitudeResults: [],
  });

  assert.equal(res.overallScore, null);
  assert.equal(res.completedCount, 0);
  assert.equal(res.incompleteAreas.length, 5);
  assert.equal(res.strongestAreas.length, 0);
});

test('calculatePlacementReadiness computes exact weighted score only across completed categories', () => {
  const res = calculatePlacementReadiness({
    resumeAnalyses: [
      {
        id: 'r1',
        userId: 'u1',
        resumeId: 'doc1',
        fileName: 'cv.pdf',
        targetRole: 'Full Stack Developer',
        overallScore: 80,
        atsScore: 76,
        identifiedSkills: ['React'],
        educationAnalysis: '',
        experienceAnalysis: '',
        projectAnalysis: '',
        strengths: [],
        weaknesses: [],
        missingKeywords: [],
        improvementSuggestions: [],
        recommendedSkills: [],
        createdAtIso: '2026-01-01T00:00:00Z',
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
        scorePercent: 60,
        correctCount: 3,
        totalQuestions: 5,
        timeSpentSeconds: 120,
        createdAtIso: '2026-01-01T00:00:00Z',
      },
    ],
    weights: { dsa: 25, aptitude: 20, technical: 20, interview: 15, resume: 20 },
  });

  // Equal active weights (20 for resume=80, 20 for aptitude=60) => overallScore = 70
  assert.equal(res.completedCount, 2);
  assert.equal(res.incompleteAreas.length, 3);
  assert.equal(res.overallScore, 70);
  assert.equal(res.strongestAreas[0]?.key, 'resume');
  assert.equal(res.weakestAreas[0]?.key, 'aptitude');
});

test('calculatePlacementReadiness responds to configurable weights accurately', () => {
  const res = calculatePlacementReadiness({
    resumeAnalyses: [
      {
        id: 'r1',
        userId: 'u1',
        resumeId: 'doc1',
        fileName: 'cv.pdf',
        targetRole: 'Backend Developer',
        overallScore: 90,
        atsScore: 85,
        identifiedSkills: [],
        educationAnalysis: '',
        experienceAnalysis: '',
        projectAnalysis: '',
        strengths: [],
        weaknesses: [],
        missingKeywords: [],
        improvementSuggestions: [],
        recommendedSkills: [],
        createdAtIso: '2026-01-01T00:00:00Z',
      },
    ],
    interviews: [],
    codingProgress: [],
    totalDsaProblems: 10,
    aptitudeResults: [
      {
        id: 'a1',
        userId: 'u1',
        category: 'Logical Reasoning',
        scorePercent: 50,
        correctCount: 5,
        totalQuestions: 10,
        timeSpentSeconds: 100,
        createdAtIso: '2026-01-01T00:00:00Z',
      },
    ],
    weights: { dsa: 0, aptitude: 10, technical: 0, interview: 0, resume: 90 },
  });

  // (90*90 + 50*10) / 100 = 86
  assert.equal(res.overallScore, 86);
});

test('gradeAptitudeAttempt computes correct count and percentage', () => {
  const qs: AptitudeQuestion[] = [
    { id: 'q1', category: 'Quantitative Aptitude', question: '2+2?', options: ['3', '4'], correctIndex: 1, explanation: '4' },
    { id: 'q2', category: 'Quantitative Aptitude', question: '3+3?', options: ['6', '7'], correctIndex: 0, explanation: '6' },
    { id: 'q3', category: 'Quantitative Aptitude', question: '4+4?', options: ['7', '8'], correctIndex: 1, explanation: '8' },
    { id: 'q4', category: 'Quantitative Aptitude', question: '5+5?', options: ['10', '11'], correctIndex: 0, explanation: '10' },
  ];

  const graded = gradeAptitudeAttempt(qs, { q1: 1, q2: 0, q3: 0, q4: 0 });
  assert.equal(graded.correctCount, 3);
  assert.equal(graded.totalQuestions, 4);
  assert.equal(graded.scorePercent, 75);
});

test('calculateRoadmapProgress caps at 100 and deduplicates task IDs', () => {
  assert.equal(calculateRoadmapProgress(['t1', 't1', 't2'], 4), 50);
  assert.equal(calculateRoadmapProgress([], 0), 0);
});

test('isValidHttpUrl accepts https only and blocks javascript: URLs', () => {
  assert.equal(isValidHttpUrl('https://careers.google.com/students/'), true);
  assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidHttpUrl('http://example.com'), false);
});
