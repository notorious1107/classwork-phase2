import { createRemediationService } from './services/remediation.mjs';
import { createMistakesDao } from './dao/mistakes.mjs';
import { createMistakesService } from './services/mistakes.mjs';
import { createRemediationDao } from './dao/remediation.mjs';
import { createWorkService } from './services/work.mjs';
import { createSubmissionsDao } from './dao/submissions.mjs';
import { createAssignmentsService } from './services/assignments.mjs';
import { createPreviewsDao } from './dao/previews.mjs';
import { createAccountsDao } from './dao/accounts.mjs';
import { runInTransaction } from './db/transaction.mjs';
import { createAuthService } from './services/auth.mjs';
import { createRosterService } from './services/roster.mjs';
import { createReportsDao } from './dao/reports.mjs';
import { createAssignmentsDao } from './dao/assignments.mjs';
import { createClassesDao } from './dao/classes.mjs';
import { createAssignmentAccess } from './services/assignment-access.mjs';
import { createReportsService } from './services/reports.mjs';

export function createServices({ db, clock = Date.now, authClock = Date.now }) {
  const classes = createClassesDao(db), assignments = createAssignmentsDao(db);
  const accounts = createAccountsDao(db), tx = fn => runInTransaction(db,fn);
  const auth = createAuthService({accounts,classes,authClock,tx});
  const roster = createRosterService({accounts,classes,tx});
  const submissions = createSubmissionsDao(db);
  const access = createAssignmentAccess({ assignments, submissions, clock });
  const remediationDao = createRemediationDao(db);
  const reportsDao = createReportsDao(db);
  const reports = createReportsService({ reports:reportsDao, classes, access, clock, auth, accounts, assignments, submissions, remediation:remediationDao });
  const publication = createAssignmentsService({assignments,access,classes,previews:createPreviewsDao(db),reports,tx,clock});
  const work = createWorkService({auth,accounts,access,submissions,clock});
  const mistakes = createMistakesService({auth,access,mistakes:createMistakesDao(db),tx,clock});
  const remediation = createRemediationService({auth,access,reports:reportsDao,assignments,remediation:remediationDao,tx,clock});
  return { reports, auth, roster, assignments:publication, work, mistakes, remediation };
}
