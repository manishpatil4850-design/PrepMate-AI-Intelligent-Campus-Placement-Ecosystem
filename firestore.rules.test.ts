import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const activeRulesPath = fs.existsSync(rulesPath) ? rulesPath : draftPath;
const rulesContent = fs.readFileSync(activeRulesPath, 'utf8');

test('Dirty Dozen Static Audit: rules_version 2 and default-deny safety net', () => {
  assert.match(rulesContent, /rules_version\s*=\s*'2';/);
  assert.match(rulesContent, /match\s*\/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Dirty Dozen #1 & #11: PII isolation and scoped list queries (no blanket reads)', () => {
  assert.doesNotMatch(rulesContent, /allow\s+(read|list|get):\s*if\s+isSignedIn\(\)\s*;/);
  assert.match(rulesContent, /match \/users\/\{userId\}[\s\S]*?allow list:\s*if false;/);
  assert.match(rulesContent, /match \/resume_analyses\/\{analysisId\}[\s\S]*?allow list:\s*if isSignedIn\(\) && existing\(\)\.userId == request\.auth\.uid;/);
});

test('Dirty Dozen #2 & #3: Shadow update protection and identity binding', () => {
  assert.match(rulesContent, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /data\.userId == request\.auth\.uid/);
});

test('Dirty Dozen #4 & #5: Referential integrity for resume_analyses and interview_feedback', () => {
  assert.match(rulesContent, /exists\(\/databases\/\$\(database\)\/documents\/resumes\/\$\(incoming\(\)\.resumeId\)\)/);
  assert.match(rulesContent, /exists\(\/databases\/\$\(database\)\/documents\/mock_interviews\/\$\(incoming\(\)\.interviewId\)\)/);
});

test('Dirty Dozen #6: Terminal state lock on completed mock interviews', () => {
  assert.match(rulesContent, /existing\(\)\.status != 'completed'/);
});

test('Dirty Dozen #7, #8, #9, #10: Timestamps, ID regex, string bounds, and array limits', () => {
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesContent, /isValidId\(/);
  assert.match(rulesContent, /isStringListBounded\(/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
});

test('Dirty Dozen #12: Admin-only writes on internships and HTTPS URL guard', () => {
  assert.match(rulesContent, /match \/internships\/\{internshipId\}[\s\S]*?allow create:\s*if isAdmin\(\)/);
  assert.match(rulesContent, /data\.applyUrl\.matches\('\^https:\/\/\.\*'\)/);
});

test('Campus Enhancements: Owner scoping on gap_analyses, adaptive_sessions, readiness_snapshots', () => {
  assert.match(rulesContent, /match \/gap_analyses\/\{analysisId\}[\s\S]*?allow list:\s*if isSignedIn\(\) && existing\(\)\.userId == request\.auth\.uid;/);
  assert.match(rulesContent, /match \/adaptive_sessions\/\{sessionId\}[\s\S]*?allow list:\s*if isSignedIn\(\) && existing\(\)\.userId == request\.auth\.uid;/);
  assert.match(rulesContent, /match \/readiness_snapshots\/\{snapshotId\}[\s\S]*?allow list:\s*if isSignedIn\(\) && existing\(\)\.userId == request\.auth\.uid;/);
});

test('TPO Privacy & RBAC: Anonymized cohort metrics strictly exclude PII and restrict list to TPO/Admin', () => {
  assert.match(rulesContent, /function isTpoOrAdmin\(\)/);
  assert.match(rulesContent, /match \/placement_cohort_metrics\/\{userId\}[\s\S]*?allow list:\s*if isTpoOrAdmin\(\)/);
  const cohortFnMatch = rulesContent.match(/function isValidCohortMetric[\s\S]*?\n    \}/);
  assert.ok(cohortFnMatch, 'isValidCohortMetric validator must exist');
  assert.doesNotMatch(cohortFnMatch[0], /'email'/);
  assert.doesNotMatch(cohortFnMatch[0], /'name'/);
  assert.doesNotMatch(cohortFnMatch[0], /'extractedText'/);
});

test('Direct-access student writes use owner-scoped isSignedIn/isOwner without open public writes', () => {
  assert.doesNotMatch(rulesContent, /allow\s+(create|update|delete|write):\s*if\s+true\s*;/);
  assert.match(rulesContent, /match \/users\/\{userId\}[\s\S]*?allow create:\s*if isOwner\(userId\)/);
  assert.match(rulesContent, /match \/resumes\/\{resumeId\}[\s\S]*?allow create:\s*if isSignedIn\(\)/);
  assert.match(rulesContent, /match \/placement_cohort_metrics\/\{userId\}[\s\S]*?allow create:\s*if isOwner\(userId\)/);
});

