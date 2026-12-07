import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAdaptiveSessionDoc,
  normalizeCareerRoadmapDoc,
  normalizeCohortMetricDoc,
  normalizeGapAnalysisDoc,
  normalizeInterviewFeedbackDoc,
  normalizeMockInterviewDoc,
  normalizeReadinessSnapshotDoc,
  normalizeResumeAnalysisDoc,
  normalizeUserProfileDoc,
  validateAdaptiveQuestionResponse,
  validateCareerRoadmapResponse,
  validateDsaAssistResponse,
  validateEvaluateAnswerResponse,
  validateImprovementPlanResponse,
  validateInterviewQuestionsResponse,
  validateInterviewReportResponse,
  validateReadinessRecommendationsResponse,
  validateResumeAnalysisResponse,
} from './normalizers';

test('Firestore normalizers safely handle completely empty, null, or malformed documents without undefined arrays', () => {
  const profile = normalizeUserProfileDoc('u1', { skills: null, name: undefined });
  assert.deepEqual(profile.skills, []);
  assert.equal(profile.name, 'Student');

  const resume = normalizeResumeAnalysisDoc('r1', { identifiedSkills: undefined, strengths: 'bad' });
  assert.deepEqual(resume.identifiedSkills, []);
  assert.deepEqual(resume.strengths, []);
  assert.deepEqual(resume.missingKeywords, []);
  assert.deepEqual(resume.recommendedSkills, []);

  const interview = normalizeMockInterviewDoc('i1', { status: 'completed' });
  assert.deepEqual(interview.strengths, []);
  assert.deepEqual(interview.weaknesses, []);
  assert.deepEqual(interview.improvements, []);

  const feedback = normalizeInterviewFeedbackDoc('f1', { suggestions: undefined });
  assert.deepEqual(feedback.suggestions, []);
  assert.equal(feedback.feedback, '');

  const roadmap = normalizeCareerRoadmapDoc('rm1', {
    phases: [null, { title: 'Phase 1', tasks: undefined, topics: 'not-array' }],
    completedTaskIds: null,
  });
  assert.equal(roadmap.phases.length, 1);
  assert.deepEqual(roadmap.phases[0].tasks, []);
  assert.deepEqual(roadmap.phases[0].topics, []);
  assert.deepEqual(roadmap.completedTaskIds, []);

  const gap = normalizeGapAnalysisDoc('g1', { missingSkills: undefined, recommendations: [null, {}] });
  assert.deepEqual(gap.missingSkills, []);
  assert.deepEqual(gap.recommendations, []);

  const adaptive = normalizeAdaptiveSessionDoc('a1', {
    misunderstoodTopics: null,
    masteredTopics: undefined,
  });
  assert.deepEqual(adaptive.misunderstoodTopics, []);
  assert.deepEqual(adaptive.masteredTopics, []);

  const snapshot = normalizeReadinessSnapshotDoc('s1', { categoryScores: null });
  assert.equal(snapshot.categoryScores.dsa, null);
  assert.equal(snapshot.categoryScores.resume, null);

  const cohort = normalizeCohortMetricDoc('c1', { missingSkills: undefined, department: null });
  assert.deepEqual(cohort.missingSkills, []);
  assert.equal(cohort.department, 'Unspecified');
});

test('Mock Interview API validators reject missing questions and normalize partial evaluation/report payloads', () => {
  assert.throws(
    () => validateInterviewQuestionsResponse({ error: 'Invalid server response.' }),
    /incomplete question list/i
  );
  assert.throws(
    () => validateInterviewQuestionsResponse({ questions: [] }),
    /No valid interview questions/i
  );

  const validQuestions = validateInterviewQuestionsResponse({
    questions: [
      null,
      { question: 'Explain event loop microtasks vs macrotasks in Node.js.', expectedKeyPoints: undefined },
    ],
  });
  assert.equal(validQuestions.questions.length, 1);
  assert.deepEqual(validQuestions.questions[0].expectedKeyPoints, []);

  const evaluation = validateEvaluateAnswerResponse({
    score: 82,
    suggestions: undefined,
    technicalWeaknesses: ['Missed cache invalidation strategy'],
    communicationWeaknesses: ['Use STAR metrics'],
    followUpQuestion: 'How would you handle cache stampedes under load?',
    followUpFocus: 'System Trade-offs',
  });
  assert.equal(evaluation.score, 82);
  assert.deepEqual(evaluation.suggestions, []);
  assert.deepEqual(evaluation.technicalWeaknesses, ['Missed cache invalidation strategy']);
  assert.deepEqual(evaluation.communicationWeaknesses, ['Use STAR metrics']);
  assert.equal(evaluation.followUpQuestion, 'How would you handle cache stampedes under load?');
  assert.equal(evaluation.followUpFocus, 'System Trade-offs');
  assert.ok(evaluation.feedback.length > 0);

  const report = validateInterviewReportResponse({
    overallScore: 78,
    strengths: undefined,
    weaknesses: null,
  });
  assert.deepEqual(report.strengths, []);
  assert.deepEqual(report.weaknesses, []);
  assert.deepEqual(report.improvements, []);
});

test('Adaptive Learning API validator rejects missing/empty options and clamps out-of-range correctIndex', () => {
  assert.throws(
    () => validateAdaptiveQuestionResponse({ error: 'Invalid server response.' }),
    /incomplete question or options list/i
  );
  assert.throws(
    () => validateAdaptiveQuestionResponse({ question: 'Valid question text?', options: undefined }),
    /incomplete question or options list/i
  );

  const q = validateAdaptiveQuestionResponse({
    question: 'What is the time complexity of binary search on a sorted array?',
    topic: 'Searching',
    difficulty: 'Easy',
    options: ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'],
    correctIndex: 99,
  });
  assert.equal(q.options.length, 4);
  assert.equal(q.correctIndex, 0);
  assert.ok(q.explanation.length > 0);
});

test('Sibling AI validators normalize missing arrays safely', () => {
  const resumeRes = validateResumeAnalysisResponse({ overallScore: 71 });
  assert.deepEqual(resumeRes.identifiedSkills, []);
  assert.deepEqual(resumeRes.missingKeywords, []);

  const dsaRes = validateDsaAssistResponse({ title: 'Two Pointer', content: 'Use two pointers.' });
  assert.deepEqual(dsaRes.keyTakeaways, []);

  const readinessRes = validateReadinessRecommendationsResponse({ summary: 'Focus on DSA.' });
  assert.deepEqual(readinessRes.actionPlan, []);

  const impRes = validateImprovementPlanResponse({ summary: 'Improved by 10 points.' });
  assert.deepEqual(impRes.nextSteps, []);

  assert.throws(() => validateCareerRoadmapResponse({ phases: [] }), /did not return any roadmap phases/i);
});
