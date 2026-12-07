import type {
  AdaptiveAttemptEntry,
  AdaptiveDifficulty,
  AdaptiveSessionRecord,
  NavSection,
  PrioritizedWeakness,
  ReadinessEvaluation,
  ReadinessSnapshotRecord,
  ReadinessWeights,
  RoleRequirementBlueprint,
  SkillGapReport,
  StudentCohortMetricRecord,
} from '../types';

const CATEGORY_NAV_MAP: Record<keyof ReadinessWeights, NavSection> = {
  dsa: 'dsa',
  aptitude: 'aptitude',
  technical: 'interview',
  interview: 'interview',
  resume: 'resume',
};

const CATEGORY_ACTION_MAP: Record<keyof ReadinessWeights, string> = {
  dsa: 'Solve 5 targeted Medium DSA problems and document time/space complexity notes.',
  aptitude: 'Complete timed Quantitative and Logical Reasoning drills aiming for >= 80% accuracy.',
  technical: 'Run a Technical Mock Interview and practice explaining system trade-offs clearly.',
  interview: 'Practice structured STAR responses in an HR or Role-Based Mock Interview.',
  resume: 'Upload an updated PDF resume with quantified project metrics and missing role keywords.',
};

export function analyzeSkillGaps(params: {
  studentSkills: string[];
  resumeSkills: string[];
  requirement: RoleRequirementBlueprint;
  readiness: ReadinessEvaluation;
}): SkillGapReport {
  const studentSkills = Array.isArray(params?.studentSkills) ? params.studentSkills : [];
  const resumeSkills = Array.isArray(params?.resumeSkills) ? params.resumeSkills : [];
  const rawReqSkills = Array.isArray(params?.requirement?.requiredSkills)
    ? params.requirement.requiredSkills
    : [];
  const categories = Array.isArray(params?.readiness?.categories) ? params.readiness.categories : [];
  const targetScores = params?.requirement?.targetScores ?? {};

  const combinedStudentSkills = new Set(
    [...studentSkills, ...resumeSkills]
      .filter((s): s is string => typeof s === 'string')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  const requiredSkills = rawReqSkills
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.trim())
    .filter(Boolean);

  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const reqSkill of requiredSkills) {
    const normalized = reqSkill.toLowerCase();
    const isMatched = Array.from(combinedStudentSkills).some(
      (owned) => owned === normalized || owned.includes(normalized) || normalized.includes(owned)
    );
    if (isMatched) {
      matchedSkills.push(reqSkill);
    } else {
      missingSkills.push(reqSkill);
    }
  }

  const skillMatchPercent =
    requiredSkills.length > 0
      ? Math.round((matchedSkills.length / requiredSkills.length) * 100)
      : 0;

  const prioritizedWeaknesses: PrioritizedWeakness[] = [];

  for (const cat of categories) {
    const targetScore = targetScores[cat.key] ?? 75;
    if (cat.score === null) {
      prioritizedWeaknesses.push({
        id: `weak_${cat.key}`,
        area: cat.label,
        priority: 'Critical',
        currentScore: null,
        targetScore,
        gapPoints: targetScore,
        reason: `No completed assessment in ${cat.label} yet — recruiters benchmark ${params.requirement.role} candidates at ${targetScore}/100.`,
        recommendedAction: CATEGORY_ACTION_MAP[cat.key],
        targetNav: CATEGORY_NAV_MAP[cat.key],
      });
    } else if (cat.score < targetScore) {
      const gap = targetScore - cat.score;
      const priority: PrioritizedWeakness['priority'] =
        gap >= 25 ? 'Critical' : gap >= 12 ? 'High' : 'Moderate';
      prioritizedWeaknesses.push({
        id: `weak_${cat.key}`,
        area: cat.label,
        priority,
        currentScore: cat.score,
        targetScore,
        gapPoints: gap,
        reason: `Current score (${cat.score}/100) trails the ${params.requirement.role} benchmark (${targetScore}/100) by ${gap} points.`,
        recommendedAction: CATEGORY_ACTION_MAP[cat.key],
        targetNav: CATEGORY_NAV_MAP[cat.key],
      });
    }
  }

  const priorityOrder = { Critical: 0, High: 1, Moderate: 2 };
  prioritizedWeaknesses.sort((a, b) => {
    const pDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
    if (pDiff !== 0) return pDiff;
    return b.gapPoints - a.gapPoints;
  });

  return {
    targetRole: params.requirement.role,
    requiredSkills,
    matchedSkills,
    missingSkills,
    skillMatchPercent,
    prioritizedWeaknesses,
  };
}

export function computeNextAdaptiveDifficulty(
  currentDifficulty: AdaptiveDifficulty,
  recentAttempts: Pick<AdaptiveAttemptEntry, 'isCorrect'>[]
): { nextDifficulty: AdaptiveDifficulty; reason: string } {
  const attempts = Array.isArray(recentAttempts) ? recentAttempts : [];
  if (attempts.length === 0) {
    return { nextDifficulty: currentDifficulty, reason: 'Starting baseline difficulty.' };
  }

  const last = attempts[attempts.length - 1];
  const prev = attempts.length >= 2 ? attempts[attempts.length - 2] : null;

  if (last.isCorrect && prev?.isCorrect) {
    if (currentDifficulty === 'Easy') {
      return {
        nextDifficulty: 'Medium',
        reason: '2 consecutive correct answers — stepping up to Medium to build interview depth.',
      };
    }
    if (currentDifficulty === 'Medium') {
      return {
        nextDifficulty: 'Hard',
        reason: '2 consecutive correct answers — advancing to Hard placement-tier questions.',
      };
    }
    return {
      nextDifficulty: 'Hard',
      reason: 'Sustaining Hard difficulty on an active correct streak.',
    };
  }

  if (!last.isCorrect && prev && !prev.isCorrect) {
    if (currentDifficulty === 'Hard') {
      return {
        nextDifficulty: 'Medium',
        reason: '2 consecutive misses — stepping down to Medium to reinforce core mechanics.',
      };
    }
    if (currentDifficulty === 'Medium') {
      return {
        nextDifficulty: 'Easy',
        reason: '2 consecutive misses — recalibrating to Easy to solidify fundamentals.',
      };
    }
    return {
      nextDifficulty: 'Easy',
      reason: 'Keeping Easy difficulty while strengthening foundational understanding.',
    };
  }

  if (!last.isCorrect && currentDifficulty === 'Hard') {
    return {
      nextDifficulty: 'Medium',
      reason: 'Missed a Hard question — easing to Medium for targeted reinforcement.',
    };
  }

  return {
    nextDifficulty: currentDifficulty,
    reason: last.isCorrect
      ? 'Correct answer — one more to advance difficulty.'
      : 'Review the explanation below and retry at the current tier.',
  };
}

export function extractRepeatedlyMisunderstoodTopics(
  sessions: AdaptiveSessionRecord[],
  currentAttempts: AdaptiveAttemptEntry[] = []
): Array<{ topic: string; missCount: number }> {
  const counts = new Map<string, number>();
  const safeSessions = Array.isArray(sessions) ? sessions : [];
  const safeAttempts = Array.isArray(currentAttempts) ? currentAttempts : [];

  for (const session of safeSessions) {
    const topics = Array.isArray(session?.misunderstoodTopics) ? session.misunderstoodTopics : [];
    for (const topic of topics) {
      if (typeof topic !== 'string') continue;
      const clean = topic.trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
  }

  for (const attempt of safeAttempts) {
    if (attempt && !attempt.isCorrect && typeof attempt.topic === 'string' && attempt.topic.trim()) {
      const clean = attempt.topic.trim();
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .map(([topic, missCount]) => ({ topic, missCount }))
    .sort((a, b) => b.missCount - a.missCount);
}

export interface ExplainablePillarContribution {
  key: keyof ReadinessWeights;
  label: string;
  score: number | null;
  configuredWeight: number;
  effectiveWeightPercent: number;
  pointContribution: number;
  status: 'complete' | 'incomplete';
}

export function computeExplainableBreakdown(
  readiness: ReadinessEvaluation
): ExplainablePillarContribution[] {
  const categories = Array.isArray(readiness?.categories) ? readiness.categories : [];
  const completed = categories.filter(
    (c) => c.status === 'complete' && c.score !== null
  );
  const activeWeightSum = completed.reduce((acc, c) => acc + c.weight, 0);

  return categories.map((cat) => {
    if (cat.status === 'incomplete' || cat.score === null) {
      return {
        key: cat.key,
        label: cat.label,
        score: null,
        configuredWeight: cat.weight,
        effectiveWeightPercent: 0,
        pointContribution: 0,
        status: 'incomplete',
      };
    }

    const effectiveFraction =
      activeWeightSum > 0 ? cat.weight / activeWeightSum : 1 / Math.max(1, completed.length);
    return {
      key: cat.key,
      label: cat.label,
      score: cat.score,
      configuredWeight: cat.weight,
      effectiveWeightPercent: Math.round(effectiveFraction * 100),
      pointContribution: Math.round(cat.score * effectiveFraction * 10) / 10,
      status: 'complete',
    };
  });
}

export interface ReadinessComparison {
  hasPrevious: boolean;
  previousLabel: string | null;
  previousScore: number | null;
  currentScore: number | null;
  overallDelta: number | null;
  categoryDeltas: Array<{
    key: keyof ReadinessWeights;
    label: string;
    previous: number | null;
    current: number | null;
    delta: number | null;
  }>;
  improvedAreas: string[];
  remainingWeaknesses: string[];
}

export function compareReadinessSnapshots(
  previous: ReadinessSnapshotRecord | null,
  currentReadiness: ReadinessEvaluation
): ReadinessComparison {
  const categories = Array.isArray(currentReadiness?.categories) ? currentReadiness.categories : [];
  const prevScores = previous && previous.categoryScores && typeof previous.categoryScores === 'object'
    ? previous.categoryScores
    : null;

  const categoryDeltas = categories.map((cat) => {
    const prevVal = prevScores ? prevScores[cat.key] ?? null : null;
    const currVal = cat.score;
    const delta =
      typeof prevVal === 'number' && typeof currVal === 'number' ? currVal - prevVal : null;
    return {
      key: cat.key,
      label: cat.label,
      previous: prevVal,
      current: currVal,
      delta,
    };
  });

  const overallDelta =
    previous &&
    typeof previous.overallScore === 'number' &&
    typeof currentReadiness?.overallScore === 'number'
      ? currentReadiness.overallScore - previous.overallScore
      : null;

  const improvedAreas = categoryDeltas
    .filter((d) => typeof d.delta === 'number' && d.delta > 0)
    .map((d) => `${d.label} (+${d.delta})`);

  const remainingWeaknesses = categories
    .filter((c) => c.score === null || c.score < 70)
    .map((c) => (c.score === null ? `${c.label} (Incomplete)` : `${c.label} (${c.score}/100)`));

  return {
    hasPrevious: Boolean(previous),
    previousLabel: previous?.label ?? null,
    previousScore: previous?.overallScore ?? null,
    currentScore: currentReadiness?.overallScore ?? null,
    overallDelta,
    categoryDeltas,
    improvedAreas,
    remainingWeaknesses,
  };
}

export interface TpoAggregateAnalytics {
  totalStudents: number;
  assessedStudents: number;
  averageReadiness: number | null;
  placementReadyCount: number;
  needsTrainingCount: number;
  departmentBreakdown: Array<{
    department: string;
    studentCount: number;
    averageReadiness: number;
    needsTrainingCount: number;
  }>;
  commonSkillGaps: Array<{
    skill: string;
    studentCount: number;
    percentOfCohort: number;
  }>;
  studentsNeedingTraining: StudentCohortMetricRecord[];
}

export function aggregateTpoMetrics(records: StudentCohortMetricRecord[]): TpoAggregateAnalytics {
  const safeRecords = Array.isArray(records) ? records.filter(Boolean) : [];
  const totalStudents = safeRecords.length;
  const assessed = safeRecords.filter((r) => typeof r.overallScore === 'number');
  const averageReadiness =
    assessed.length > 0
      ? Math.round(
          assessed.reduce((sum, r) => sum + (r.overallScore ?? 0), 0) / assessed.length
        )
      : null;

  const placementReadyCount = assessed.filter((r) => (r.overallScore ?? 0) >= 75).length;
  const studentsNeedingTraining = safeRecords
    .filter((r) => r.needsTraining || (r.overallScore ?? 0) < 60 || (Number(r.completedCategories) || 0) < 3)
    .sort((a, b) => (a.overallScore ?? -1) - (b.overallScore ?? -1));

  const deptMap = new Map<string, { sum: number; assessedCount: number; total: number; atRisk: number }>();
  for (const r of safeRecords) {
    const dept = (typeof r.department === 'string' ? r.department.trim() : '') || 'Unspecified';
    const curr = deptMap.get(dept) ?? { sum: 0, assessedCount: 0, total: 0, atRisk: 0 };
    curr.total += 1;
    if (typeof r.overallScore === 'number') {
      curr.sum += r.overallScore;
      curr.assessedCount += 1;
    }
    if (r.needsTraining || (r.overallScore ?? 0) < 60 || (Number(r.completedCategories) || 0) < 3) {
      curr.atRisk += 1;
    }
    deptMap.set(dept, curr);
  }

  const departmentBreakdown = Array.from(deptMap.entries())
    .map(([department, stats]) => ({
      department,
      studentCount: stats.total,
      averageReadiness: stats.assessedCount > 0 ? Math.round(stats.sum / stats.assessedCount) : 0,
      needsTrainingCount: stats.atRisk,
    }))
    .sort((a, b) => b.averageReadiness - a.averageReadiness);

  const gapCounts = new Map<string, number>();
  for (const r of safeRecords) {
    const seenForStudent = new Set<string>();
    const skills = Array.isArray(r.missingSkills) ? r.missingSkills : [];
    for (const skill of skills) {
      if (typeof skill !== 'string') continue;
      const clean = skill.trim();
      if (!clean || seenForStudent.has(clean.toLowerCase())) continue;
      seenForStudent.add(clean.toLowerCase());
      gapCounts.set(clean, (gapCounts.get(clean) ?? 0) + 1);
    }
  }

  const commonSkillGaps = Array.from(gapCounts.entries())
    .map(([skill, studentCount]) => ({
      skill,
      studentCount,
      percentOfCohort: totalStudents > 0 ? Math.round((studentCount / totalStudents) * 100) : 0,
    }))
    .sort((a, b) => b.studentCount - a.studentCount)
    .slice(0, 10);

  return {
    totalStudents,
    assessedStudents: assessed.length,
    averageReadiness,
    placementReadyCount,
    needsTrainingCount: studentsNeedingTraining.length,
    departmentBreakdown,
    commonSkillGaps,
    studentsNeedingTraining,
  };
}

export function buildAnonymizedStudentCode(branch: string, gradYear: number, userId: string): string {
  const safeBranch = typeof branch === 'string' ? branch : '';
  const safeUserId = typeof userId === 'string' ? userId : '';
  const deptPrefix = safeBranch
    .replace(/[^a-zA-Z]/g, '')
    .slice(0, 3)
    .toUpperCase() || 'GEN';
  const yr = String(Number.isFinite(gradYear) && gradYear > 0 ? gradYear : 2027).slice(-2);
  let hash = 0;
  for (let i = 0; i < safeUserId.length; i++) {
    hash = (hash * 31 + safeUserId.charCodeAt(i)) % 9000;
  }
  const suffix = String(1000 + Math.abs(hash)).slice(-4);
  return `${deptPrefix}-${yr}-${suffix}`;
}

export interface NextLearningActivity {
  id: string;
  priority: 'Critical' | 'High' | 'Moderate';
  category: string;
  title: string;
  rationale: string;
  expectedImpact: string;
  targetNav: NavSection;
}

/**
 * Deterministically recommends the highest-leverage next learning activities
 * strictly from actual assessment results, configured weights, skill gaps,
 * and adaptive misunderstood topics (never fabricating scores).
 */
export function recommendNextLearningActivities(params: {
  readiness: ReadinessEvaluation;
  gapReport?: SkillGapReport | null;
  misunderstoodTopics?: Array<{ topic: string; missCount: number }>;
  hasRoadmap?: boolean;
}): NextLearningActivity[] {
  const categories = Array.isArray(params?.readiness?.categories) ? params.readiness.categories : [];
  const gapReport = params?.gapReport ?? null;
  const misunderstood = Array.isArray(params?.misunderstoodTopics) ? params.misunderstoodTopics : [];
  const activities: Array<NextLearningActivity & { _rankScore: number }> = [];

  for (const cat of categories) {
    if (cat.status === 'incomplete' || cat.score === null) {
      const priority: NextLearningActivity['priority'] = cat.weight >= 20 ? 'Critical' : 'High';
      activities.push({
        id: `unlock_${cat.key}`,
        priority,
        category: cat.label,
        title: `Complete your baseline ${cat.label} assessment`,
        rationale: `${cat.label} carries ${cat.weight}% of your placement rubric and has no recorded data yet.`,
        expectedImpact: `Unlocks ${cat.weight}% rubric visibility`,
        targetNav: CATEGORY_NAV_MAP[cat.key],
        _rankScore: 1000 + cat.weight * 5,
      });
    } else if (cat.score < 78) {
      const gap = 80 - cat.score;
      const weightedPotential = Math.round((gap * cat.weight) / 100);
      const priority: NextLearningActivity['priority'] =
        cat.score < 55 ? 'Critical' : cat.score < 68 ? 'High' : 'Moderate';
      activities.push({
        id: `boost_${cat.key}`,
        priority,
        category: cat.label,
        title: `Raise ${cat.label} from ${cat.score}/100 toward 80+`,
        rationale: CATEGORY_ACTION_MAP[cat.key],
        expectedImpact:
          weightedPotential > 0
            ? `Up to +${weightedPotential} overall readiness pts`
            : 'Strengthens placement readiness',
        targetNav: CATEGORY_NAV_MAP[cat.key],
        _rankScore: 500 + gap * (cat.weight / 10),
      });
    }
  }

  if (misunderstood.length > 0) {
    const topTopics = misunderstood.slice(0, 3).map((t) => `${t.topic} (${t.missCount}x)`).join(', ');
    activities.push({
      id: 'remediate_adaptive_topics',
      priority: misunderstood[0].missCount >= 2 ? 'Critical' : 'High',
      category: 'Adaptive Remediation',
      title: `Drill repeatedly missed concepts: ${misunderstood[0].topic}`,
      rationale: `Adaptive sessions flagged recurring mistakes in ${topTopics}. Focused reinforcement prevents repeat interview misses.`,
      expectedImpact: 'Improves conceptual accuracy',
      targetNav: 'adaptive',
      _rankScore: 780 + misunderstood[0].missCount * 25,
    });
  }

  if (gapReport && gapReport.missingSkills.length > 0) {
    const topMissing = gapReport.missingSkills.slice(0, 3).join(', ');
    activities.push({
      id: 'close_role_skill_gaps',
      priority: gapReport.skillMatchPercent < 55 ? 'High' : 'Moderate',
      category: 'Role Skill Alignment',
      title: `Close missing skills for ${gapReport.targetRole}`,
      rationale: `Missing role keywords (${topMissing}) lower ATS match (${gapReport.skillMatchPercent}% aligned).`,
      expectedImpact: `${gapReport.missingSkills.length} role skill gap(s)`,
      targetNav: 'gap',
      _rankScore: 620 + gapReport.missingSkills.length * 10,
    });
  }

  if (params.hasRoadmap === false) {
    activities.push({
      id: 'generate_career_roadmap',
      priority: 'Moderate',
      category: 'Study Structure',
      title: 'Generate your 6-phase weekly study roadmap',
      rationale: 'Organize daily study targets and portfolio milestones aligned with your target role.',
      expectedImpact: 'Structured weekly cadence',
      targetNav: 'roadmap',
      _rankScore: 300,
    });
  }

  activities.sort((a, b) => b._rankScore - a._rankScore);
  return activities.slice(0, 5).map(({ _rankScore: _ignored, ...rest }) => rest);
}
