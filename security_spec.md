# PrepMate AI — Security Specification & Dirty Dozen Payloads

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every student-owned document (`users`, `resumes`, `resume_analyses`, `mock_interviews`, `interview_feedback`, `career_roadmaps`, `coding_progress`, `aptitude_results`, `placement_scores`) can only be read, queried, created, updated, or deleted by its verified owner (`request.auth.uid == userId`).
2. **PII Protection**: `users/{userId}` contains email and academic PII. No other signed-in user may `get` or `list` another student's profile.
3. **Referential Integrity**:
   - `resume_analyses` documents must reference an existing `resumes/{resumeId}` document owned by the same user.
   - `interview_feedback` documents must reference an existing `mock_interviews/{interviewId}` document owned by the same user.
4. **Terminal State Locking**: Once a `mock_interviews` document transitions to `status == 'completed'`, no subsequent client mutations are allowed.
5. **Immutable Audit Records**: `aptitude_results`, `resumes`, `resume_analyses`, and `interview_feedback` are append-only (no tampering updates after creation).
6. **Temporal Integrity**: `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on update; `createdAt` and `userId` are immutable on update.
7. **Volumetric & Type Safety**: All strings have explicit `.size()` ceilings; all arrays have explicit `.size()` ceilings and element-type guards; document IDs must match `^[a-zA-Z0-9_\-]+$` with max length 128.
8. **Admin-Gated Internships**: `internships` documents are readable by signed-in users only when `isActive == true`; writes are strictly restricted to verified admins.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **PII Cross-Read**: User B attempts `get(/users/userA)` -> MUST DENY.
2. **Shadow Field Injection on User Profile**: User A updates `/users/userA` adding `isAdmin: true` -> MUST DENY (`hasOnly` rejection).
3. **Identity Spoofing on Resume**: User A creates `/resumes/res1` with `userId: "userB"` -> MUST DENY.
4. **Orphaned Resume Analysis**: User A creates `/resume_analyses/ana1` with `resumeId: "nonexistent"` -> MUST DENY (`exists` check).
5. **Cross-Tenant Interview Feedback**: User A creates `/interview_feedback/fb1` referencing User B's `interviewId` -> MUST DENY (`get` owner check).
6. **Terminal State Tampering**: User A updates a `completed` mock interview to raise `overallScore` to `100` -> MUST DENY (`existing().status != 'completed'`).
7. **Timestamp Backdating**: User A creates `/aptitude_results/apt1` with client-forged `createdAt` != `request.time` -> MUST DENY.
8. **ID Poisoning**: User A attempts to create `/resumes/invalid$id!with*badchars` -> MUST DENY (`isValidId`).
9. **Value Poisoning (Oversized String)**: User A updates `/users/userA` with a 5000-char `name` -> MUST DENY (`.size() <= 120`).
10. **Array Flood Attack**: User A updates `/users/userA` with 100 entries in `skills` -> MUST DENY (`skills.size() <= 40`).
11. **Unscoped List Scraping**: User A runs `list` on `/resume_analyses` without filtering `where('userId', '==', uid)` -> MUST DENY (`resource.data.userId == request.auth.uid`).
12. **Unauthorized Internship Mutation**: Non-admin student attempts to create/edit `/internships/job1` -> MUST DENY (`isAdmin()`).
