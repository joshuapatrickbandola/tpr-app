import {
  actorFor,
  addMemberSchema,
  addTuteeSchema,
  assignSchema,
  can,
  cleanPhoto,
  contactSchema,
  createSessionSchema,
  createVersionSchema,
  decideHeldSchema,
  decideRequestSchema,
  fileKindSchema,
  googleSignInSchema,
  isAllowedEmail,
  joinRequestSchema,
  joinSchema,
  LARGEST_PDF,
  LARGEST_PHOTO,
  looksLikePdf,
  memberRoleSchema,
  moveGroupSchema,
  privateDetailsSchema,
  recordAssessmentSchema,
  saveObjectivesSchema,
  resolveCommentSchema,
  startingTierSchema,
  syncRequestSchema,
  tuteeDetailsSchema,
  type SignInStart,
} from '@tpr/shared';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { JWTVerifyGetKey } from 'jose';
import { listAssessments, recordAssessment } from './assessments';
import { assign } from './assignments';
import { getBoard } from './attendance';
import { verifyGoogleSignIn } from './auth';
import { bootstrap } from './bootstrap';
import { listComments, listMyComments, resolveComment } from './comments';
import type { Database } from './database';
import { addModuleFile, openModuleFile, type FileStore } from './files';
import { decideHeldReport, listHeldReports } from './heldReports';
import { getTuteeReport } from './history';
import { moveGroup } from './groups';
import { askToJoin, checkCode, enter } from './join';
import { endLogin, findLogin, findOrCreateUser, startLogin, type User } from './logins';
import { describeMe, listVersions } from './me';
import { createVersion, previewCopy } from './copyVersion';
import { closeVersion, getClosing } from './closing';
import { deleteVersion, getDeleting } from './deleteVersion';
import { deleteDraft, openDraft } from './drafts';
import { addMember, decideRequest, getMember, listMembers, saveContact, setRole, type MemberProblem } from './members';
import { addTutee, editPrivateDetails, editTutee, leaveVersion, setStartingTier, type TuteeProblem } from './manageTutees';
import { listMyModules } from './modules';
import { getOverview } from './overview';
import { openPhoto, removePhoto, savePhoto } from './photos';
import { getReportForm } from './reports';
import { createSession, getSessionList } from './sessions';
import { getVersionPage, listVersionDates, replaceCode, turnCodeOff } from './versions';
import { getSyllabus, saveObjectives } from './syllabus';
import { sync } from './sync';
import { getTutee, listTutees, openPrivateDetails, type Access } from './tutees';

export interface Env {
  GOOGLE_CLIENT_ID?: string;
  DATABASE_URL?: string;
  ALLOWED_EMAIL_DOMAIN: string;
  /** The private bucket for PDFs and photos. */
  FILES?: FileStore;
}

interface AppEnv {
  Bindings: Env;
  Variables: { db: Database; user: User; access: Access };
}

const NONCE_COOKIE = 'tpr_nonce';
const NONCE_SECONDS = 60 * 60;
const NOT_FOUND = { error: 'Not found.' };
const UUID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const NO_FILES = { error: 'File storage is not set up.' };
const NOT_A_PHOTO = { error: "This photo couldn't be used. Choose a JPEG or PNG." };
const TUTOR_ONLY = { error: 'Switch to your tutor view first.' };
const NOT_OPEN = { error: 'Only an open version has a code.' };
const NOT_VALID = { error: 'This request is not valid.' };
const TRY_AGAIN = "Sign-in didn't work. Please try again.";
const CODE_ERRORS = {
  wrong: { status: 404, error: "That code doesn't match an open version. Check it with your ERDA." },
  too_many: { status: 429, error: 'Too many tries. Wait 15 minutes, then try again.' },
} as const;

const DRAFT_ERRORS = {
  not_draft: 'This version is no longer a draft. Go back and open it again.',
  no_deputy: "This version's ERDA deputy hasn't signed in to the app yet. Ask them to sign in once, then open it. Check their email under Set up people too.",
  has_records: "Someone has already written reports or comments in this draft, so it can't be deleted.",
};

const CLOSE_ERRORS = {
  not_open: "This version isn't open. Go back and open it again.",
  last_open: 'Open the next version first. Another open version needs an ERDA deputy who has joined.',
};

const MEMBER_ERRORS: Record<MemberProblem, { status: 404 | 409; error: string }> = {
  missing: { status: 404, error: 'Someone may have changed this already. Go back and open it again.' },
  deputy_only: { status: 409, error: 'Only an ERDA deputy can do this.' },
  last_deputy: { status: 409, error: 'This version needs an ERDA deputy who has joined. Choose another one first.' },
  listed: { status: 409, error: 'This person is already on the list.' },
};

const TUTEE_ERRORS: Record<TuteeProblem, { status: 404 | 409; error: string }> = {
  no_tutee: { status: 404, error: 'Not found.' },
  already_here: { status: 409, error: 'A tutee with this name is already here. If this is someone else, fill in both birthdays.' },
  grade_settled: { status: 409, error: "Their grade can't change once they have a tier or group." },
  has_tier: { status: 409, error: 'They already have a tier in this subject. Go back and open them again.' },
  no_path: { status: 409, error: 'This version has no lessons for that tier yet.' },
};

export function createApp(googleKeys: JWTVerifyGetKey, connect: (url: string) => Database) {
  const app = new Hono<AppEnv>().basePath('/api');

  app.onError((error, c) => {
    // Log the kind of error only. Messages could contain personal details.
    console.error('Request failed:', error.name);
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });

  app.use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!c.env.GOOGLE_CLIENT_ID || !c.env.DATABASE_URL) {
      return c.json({ error: 'GOOGLE_CLIENT_ID or DATABASE_URL is not set. See apps/api/.dev.vars.example.' }, 500);
    }
    c.set('db', connect(c.env.DATABASE_URL));
    return next();
  });

  const signedIn = createMiddleware<AppEnv>(async (c, next) => {
    const user = await findLogin(c, c.var.db);
    if (!user) return c.json({ error: 'Sign in to continue.' }, 401);
    c.set('user', user);
    return next();
  });

  // Starts a sign-in. The nonce ties Google's reply to this browser.
  app.get('/auth/google/start', (c) => {
    const nonce = crypto.randomUUID();
    setCookie(c, NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: 'Strict',
      secure: new URL(c.req.url).protocol === 'https:',
      path: '/',
      maxAge: NONCE_SECONDS,
    });
    const start: SignInStart = { clientId: c.env.GOOGLE_CLIENT_ID!, nonce, allowedDomain: c.env.ALLOWED_EMAIL_DOMAIN };
    return c.json(start);
  });

  app.post('/auth/google', async (c) => {
    const nonce = getCookie(c, NONCE_COOKIE);
    deleteCookie(c, NONCE_COOKIE, { path: '/' }); // each nonce gets one try

    const body = googleSignInSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success || !nonce) return c.json({ error: TRY_AGAIN }, 400);

    const allowedDomain = c.env.ALLOWED_EMAIL_DOMAIN;
    const result = await verifyGoogleSignIn(body.data.credential, googleKeys, {
      clientId: c.env.GOOGLE_CLIENT_ID!,
      nonce,
      allowedDomain,
    });
    if (!result.ok) {
      return result.reason === 'wrong_account'
        ? c.json({ error: `Use your @${allowedDomain} account.` }, 403)
        : c.json({ error: TRY_AGAIN }, 401);
    }

    const user = await findOrCreateUser(c.var.db, result.identity);
    if (!user?.active) return c.json({ error: "This account can't sign in. Ask your ERDA for help." }, 403);
    await startLogin(c, c.var.db, user.id);
    return c.body(null, 204);
  });

  app.post('/auth/logout', async (c) => {
    await endLogin(c, c.var.db);
    return c.body(null, 204);
  });

  app.get('/me', signedIn, async (c) => c.json(await describeMe(c.var.db, c.var.user)));

  // For a scanned link, before signing in. A code reveals only the version's name.
  app.post('/join/invitation', async (c) => {
    const body = joinSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Type the version code.' }, 400);
    const check = await checkCode(c.var.db, null, c.req.header('CF-Connecting-IP') ?? null, body.data.code);
    if (!check.ok) return c.json({ error: CODE_ERRORS[check.reason].error }, CODE_ERRORS[check.reason].status);
    return c.json({ versionName: check.version.name });
  });

  app.get('/versions', signedIn, async (c) => {
    const { db, user } = c.var;
    return c.json(await listVersionDates(db, await listVersions(db, user.id)));
  });

  app.post('/versions', signedIn, async (c) => {
    const { db, user } = c.var;
    const body = createVersionSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const role = (await listVersions(db, user.id)).find((v) => v.id === body.data.copyFrom);
    const actor = role && actorFor(role, false);
    if (!actor || !can(actor, 'manageVersions')) return c.json(NOT_FOUND, 404);
    const domain = c.env.ALLOWED_EMAIL_DOMAIN;
    const emails = [...Object.values(body.data.deputies), ...body.data.people.map((p) => p.email)];
    const wrong = emails.find((email) => email !== null && !isAllowedEmail(email, domain));
    if (wrong) return c.json({ error: `Use an @${domain} email. Check: ${wrong}` }, 400);
    const result = await createVersion(db, user.id, body.data);
    return 'problem' in result ? c.json({ error: result.problem }, 409) : c.json(result);
  });

  app.post('/join', signedIn, async (c) => {
    const body = joinSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Type the version code.' }, 400);
    const check = await checkCode(c.var.db, c.var.user.id, c.req.header('CF-Connecting-IP') ?? null, body.data.code);
    if (!check.ok) return c.json({ error: CODE_ERRORS[check.reason].error }, CODE_ERRORS[check.reason].status);
    return c.json(await enter(c.var.db, c.var.user.id, check.version));
  });

  // Asks for the code again, so nobody can send requests to a version they weren't invited to.
  app.post('/join/requests', signedIn, async (c) => {
    const body = joinRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Choose how you want to join.' }, 400);
    const { db, user } = c.var;
    const check = await checkCode(db, user.id, c.req.header('CF-Connecting-IP') ?? null, body.data.code);
    if (!check.ok) return c.json({ error: CODE_ERRORS[check.reason].error }, CODE_ERRORS[check.reason].status);
    // ERDA may have added them since they typed the code.
    const entry = await enter(db, user.id, check.version);
    if (entry.result === 'not_listed') await askToJoin(db, user.id, check.version.id, body.data.role);
    return c.json(entry);
  });

  // Everything inside a version. The role is checked here on every request, from the database.
  // Staff send "X-View: tutor" to act as a tutor, or "?view=tutor" for pictures. It can only lower their access.
  const version = new Hono<AppEnv>();
  version.use(signedIn, async (c, next) => {
    const { db, user } = c.var;
    const versionId = Number(c.req.param('versionId'));
    const role = (await listVersions(db, user.id)).find((v) => v.id === versionId);
    const actor = role && actorFor(role, (c.req.header('X-View') ?? c.req.query('view')) === 'tutor');
    if (!actor) return c.json(NOT_FOUND, 404);
    c.set('access', { versionId, userId: user.id, actor });
    return next();
  });

  // For now this holds a tutor's own work. Division screens add theirs later.
  version.get('/bootstrap', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'fileAsTutor')) return c.json(TUTOR_ONLY, 403);
    const asked = c.req.query('session');
    if (asked !== undefined && !/^[0-9]{1,9}$/.test(asked)) return c.json(NOT_FOUND, 404);
    const work = await bootstrap(db, access, asked === undefined ? null : Number(asked));
    return work ? c.json(work) : c.json(NOT_FOUND, 404);
  });

  version.get(`/reports/:sessionId{[0-9]{1,9}}/:tuteeId{${UUID}}/:subject{math|english}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'fileAsTutor')) return c.json(TUTOR_ONLY, 403);
    const form = await getReportForm(db, access, {
      sessionId: Number(c.req.param('sessionId')),
      tuteeId: c.req.param('tuteeId').toLowerCase(),
      subject: c.req.param('subject') as 'math' | 'english',
    });
    return form ? c.json(form) : c.json(NOT_FOUND, 404);
  });

  version.get('/my-modules', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'fileAsTutor') ? c.json(await listMyModules(db, access)) : c.json(TUTOR_ONLY, 403);
  });

  version.get('/my-comments', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'fileAsTutor') ? c.json(await listMyComments(db, access)) : c.json(TUTOR_ONLY, 403);
  });

  version.get('/comments', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'readComments') ? c.json(await listComments(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.patch(`/comments/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'resolveComments')) return c.json(NOT_FOUND, 404);
    const body = resolveCommentSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const found = await resolveComment(db, access, c.req.param('id').toLowerCase(), body.data.resolved);
    return found ? c.body(null, 204) : c.json(NOT_FOUND, 404);
  });

  version.get('/modules', async (c) => {
    const { db, access } = c.var;
    const allowed = can(access.actor, 'seeModuleResults') && can(access.actor, 'seeModuleFeedback');
    return allowed ? c.json(await getSyllabus(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.put('/modules/:id{[0-9]{1,9}}/objectives', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'writeObjectives')) return c.json(NOT_FOUND, 404);
    const body = saveObjectivesSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const result = await saveObjectives(db, access, Number(c.req.param('id')), body.data);
    if (result === 'no_module') return c.json(NOT_FOUND, 404);
    return result === 'saved'
      ? c.body(null, 204)
      : c.json({ error: 'Someone else changed these objectives. Copy what you typed, then open this module again.' }, 409);
  });

  // The request body is the PDF itself.
  version.post('/modules/:id{[0-9]{1,9}}/files', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'uploadModuleFiles')) return c.json(NOT_FOUND, 404);
    if (!c.env.FILES) return c.json(NO_FILES, 500);
    const kind = fileKindSchema.safeParse(c.req.query('kind'));
    const size = Number(c.req.header('Content-Length') ?? NaN);
    if (!kind.success || c.req.header('Content-Type') !== 'application/pdf' || !(size > 0)) return c.json({ error: 'Choose a PDF file.' }, 400);
    // Checked before reading, so a huge file can't fill the memory.
    if (size > LARGEST_PDF) return c.json({ error: 'This file is over 20 MB. Make it smaller, then try again.' }, 413);
    const data = await c.req.arrayBuffer();
    if (data.byteLength > LARGEST_PDF || !looksLikePdf(new Uint8Array(data))) return c.json({ error: 'Choose a PDF file.' }, 400);
    const result = await addModuleFile(db, c.env.FILES, access, { moduleId: Number(c.req.param('id')), kind: kind.data, data });
    if (result === 'no_module') return c.json(NOT_FOUND, 404);
    return result === 'saved' ? c.body(null, 204) : c.json({ error: 'Someone else uploaded this at the same time. Check it, then try again.' }, 409);
  });

  // Everyone in the version can read its modules.
  version.get('/files/:id{[0-9]{1,9}}', async (c) => {
    if (!c.env.FILES) return c.json(NO_FILES, 500);
    const file = await openModuleFile(c.var.db, c.env.FILES, c.var.access.versionId, Number(c.req.param('id')));
    if (!file) return c.json(NOT_FOUND, 404);
    return c.body(file.body, 200, {
      'Content-Type': 'application/pdf',
      'Content-Length': String(file.size),
      'Content-Disposition': `inline; filename="${file.name}"`,
      'X-Content-Type-Options': 'nosniff',
    });
  });

  version.get('/board', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'takeAttendance') ? c.json(await getBoard(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.put('/assignments', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'assignTutors')) return c.json(NOT_FOUND, 404);
    const body = assignSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const problem = await assign(db, access, body.data);
    return problem ? c.json({ error: problem }, 409) : c.body(null, 204);
  });

  version.get('/sessions', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'createSessions') ? c.json(await getSessionList(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.post('/sessions', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'createSessions')) return c.json(NOT_FOUND, 404);
    const body = createSessionSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Choose a date.' }, 400);
    const problem = await createSession(db, access, body.data.heldOn);
    return problem ? c.json({ error: problem }, 409) : c.body(null, 204);
  });

  version.get('/overview', async (c) => {
    const { db, access } = c.var;
    const asked = c.req.query('session');
    if (!can(access.actor, 'seeAllReports') || (asked !== undefined && !/^[0-9]{1,9}$/.test(asked))) return c.json(NOT_FOUND, 404);
    const overview = await getOverview(db, access.versionId, asked === undefined ? null : Number(asked));
    return overview ? c.json(overview) : c.json(NOT_FOUND, 404);
  });

  version.get('/held-reports', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'decideHeldReports') ? c.json(await listHeldReports(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.post(`/held-reports/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'decideHeldReports')) return c.json(NOT_FOUND, 404);
    const body = decideHeldSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const problem = await decideHeldReport(db, access, c.req.param('id').toLowerCase(), body.data.accept);
    return problem ? c.json({ error: problem }, 409) : c.body(null, 204);
  });

  version.get('/assessments', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'recordTiersAndGroups') ? c.json(await listAssessments(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.post('/assessments', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'recordTiersAndGroups')) return c.json(NOT_FOUND, 404);
    const body = recordAssessmentSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const problem = await recordAssessment(db, access, body.data);
    return problem ? c.json({ error: problem }, 409) : c.body(null, 204);
  });

  version.put(`/tutees/:id{${UUID}}/groups`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'recordTiersAndGroups')) return c.json(NOT_FOUND, 404);
    const body = moveGroupSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const problem = await moveGroup(db, access, c.req.param('id').toLowerCase(), body.data);
    return problem ? c.json({ error: problem.error }, problem.missing ? 404 : 409) : c.body(null, 204);
  });

  const answer = (c: Context<AppEnv>, problem: MemberProblem | null) =>
    problem ? c.json({ error: MEMBER_ERRORS[problem].error }, MEMBER_ERRORS[problem].status) : c.body(null, 204);

  version.get('/version', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'seeVersionPage')) return c.json(NOT_FOUND, 404);
    return c.json(await getVersionPage(db, access, can(access.actor, 'approvePeople')));
  });

  version.get('/copy-preview', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'manageVersions') ? c.json(await previewCopy(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.post('/open', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'manageVersions')) return c.json(NOT_FOUND, 404);
    const result = await openDraft(db, access);
    return result === 'opened' ? c.body(null, 204) : c.json({ error: DRAFT_ERRORS[result] }, 409);
  });

  version.get('/closing', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'manageVersions') ? c.json(await getClosing(db, access)) : c.json(NOT_FOUND, 404);
  });

  version.post('/close', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'manageVersions')) return c.json(NOT_FOUND, 404);
    const result = await closeVersion(db, access);
    return result === 'closed' ? c.body(null, 204) : c.json({ error: CLOSE_ERRORS[result] }, 409);
  });

  version.get('/deleting', async (c) => {
    const { db, access } = c.var;
    const deleting = can(access.actor, 'deleteClosedVersion') ? await getDeleting(db, access.versionId) : null;
    return deleting ? c.json(deleting) : c.json(NOT_FOUND, 404);
  });

  version.post('/delete', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'deleteClosedVersion')) return c.json(NOT_FOUND, 404);
    const result = await deleteVersion(db, c.env.FILES, access, 'closed');
    return result ? c.json(result) : c.json({ error: 'Only a closed version can be deleted.' }, 409);
  });

  version.delete('/draft', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'manageVersions')) return c.json(NOT_FOUND, 404);
    const result = await deleteDraft(db, c.env.FILES, access);
    return result === 'deleted' ? c.body(null, 204) : c.json({ error: DRAFT_ERRORS[result] }, 409);
  });

  version.post('/code', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'approvePeople')) return c.json(NOT_FOUND, 404);
    return (await replaceCode(db, access)) ? c.body(null, 204) : c.json(NOT_OPEN, 409);
  });

  version.delete('/code', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'approvePeople')) return c.json(NOT_FOUND, 404);
    return (await turnCodeOff(db, access)) ? c.body(null, 204) : c.json(NOT_OPEN, 409);
  });

  version.get('/members', async (c) => {
    const { db, access } = c.var;
    return can(access.actor, 'approvePeople') ? c.json(await listMembers(db, access.versionId)) : c.json(NOT_FOUND, 404);
  });

  version.put('/members', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'approvePeople')) return c.json(NOT_FOUND, 404);
    const body = addMemberSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const domain = c.env.ALLOWED_EMAIL_DOMAIN;
    if (!isAllowedEmail(body.data.email, domain)) return c.json({ error: `Use their @${domain} email.` }, 400);
    return answer(c, await addMember(db, access, body.data));
  });

  version.get(`/members/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    const member = can(access.actor, 'approvePeople') && (await getMember(db, access.versionId, c.req.param('id').toLowerCase()));
    return member ? c.json(member) : c.json(NOT_FOUND, 404);
  });

  version.put(`/members/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'approvePeople')) return c.json(NOT_FOUND, 404);
    const body = memberRoleSchema.safeParse(((await c.req.json().catch(() => null)) as { role?: unknown } | null)?.role);
    if (!body.success) return c.json(NOT_VALID, 400);
    return answer(c, await setRole(db, access, c.req.param('id').toLowerCase(), body.data));
  });

  version.put(`/members/:id{${UUID}}/contact`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'editContacts')) return c.json(NOT_FOUND, 404);
    const body = contactSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    return answer(c, (await saveContact(db, access, c.req.param('id').toLowerCase(), body.data)) ? null : 'missing');
  });

  version.delete(`/members/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'approvePeople')) return c.json(NOT_FOUND, 404);
    return answer(c, await setRole(db, access, c.req.param('id').toLowerCase(), null));
  });

  version.patch(`/requests/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'approvePeople')) return c.json(NOT_FOUND, 404);
    const body = decideRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    return answer(c, await decideRequest(db, access, c.req.param('id').toLowerCase(), body.data.role));
  });

  version.get('/tutees', async (c) => c.json(await listTutees(c.var.db, c.var.access)));

  const answerTutee = (c: Context<AppEnv>, problem: TuteeProblem | null) =>
    problem ? c.json({ error: TUTEE_ERRORS[problem].error }, TUTEE_ERRORS[problem].status) : c.body(null, 204);

  version.post('/tutees', async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'managePeople')) return c.json(NOT_FOUND, 404);
    const body = addTuteeSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    const result = await addTutee(db, access, body.data);
    return typeof result === 'string' ? answerTutee(c, result) : c.json(result);
  });

  version.patch(`/tutees/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'managePeople')) return c.json(NOT_FOUND, 404);
    const body = tuteeDetailsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    return answerTutee(c, await editTutee(db, access, c.req.param('id').toLowerCase(), body.data));
  });

  version.delete(`/tutees/:id{${UUID}}`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'managePeople')) return c.json(NOT_FOUND, 404);
    if (!c.env.FILES) return c.json(NO_FILES, 500);
    return answerTutee(c, await leaveVersion(db, c.env.FILES, access, c.req.param('id').toLowerCase()));
  });

  version.put(`/tutees/:id{${UUID}}/private`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'managePeople')) return c.json(NOT_FOUND, 404);
    const body = privateDetailsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    return answerTutee(c, await editPrivateDetails(db, access, c.req.param('id').toLowerCase(), body.data));
  });

  version.put(`/tutees/:id{${UUID}}/tier`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'recordTiersAndGroups')) return c.json(NOT_FOUND, 404);
    const body = startingTierSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    return answerTutee(c, await setStartingTier(db, access, c.req.param('id').toLowerCase(), body.data));
  });

  // A tutee this person can't see gets the same answer as one who doesn't exist.
  version.get(`/tutees/:id{${UUID}}`, async (c) => {
    const tutee = await getTutee(c.var.db, c.var.access, c.req.param('id').toLowerCase());
    return tutee ? c.json(tutee) : c.json(NOT_FOUND, 404);
  });

  version.get(`/tutees/:id{${UUID}}/photo`, async (c) => {
    if (!c.env.FILES) return c.json(NO_FILES, 500);
    const photo = await openPhoto(c.var.db, c.env.FILES, c.var.access, c.req.param('id').toLowerCase());
    if (!photo) return c.json(NOT_FOUND, 404);
    return c.body(photo.body, 200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(photo.size),
      'X-Content-Type-Options': 'nosniff',
    });
  });

  version.put(`/tutees/:id{${UUID}}/photo`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'managePeople')) return c.json(NOT_FOUND, 404);
    if (!c.env.FILES) return c.json(NO_FILES, 500);
    const size = Number(c.req.header('Content-Length') ?? NaN);
    // The app shrinks photos first, so a large one didn't come from it.
    if (c.req.header('Content-Type') !== 'image/jpeg' || !(size > 0 && size <= LARGEST_PHOTO)) return c.json(NOT_A_PHOTO, 400);
    const photo = cleanPhoto(new Uint8Array(await c.req.arrayBuffer()));
    if (!photo || photo.length > LARGEST_PHOTO) return c.json(NOT_A_PHOTO, 400);
    const tuteeId = c.req.param('id').toLowerCase();
    const result = await savePhoto(db, c.env.FILES, access, { tuteeId, data: photo.buffer, consent: c.req.query('consent') === 'yes' });
    if (result === 'no_tutee') return c.json(NOT_FOUND, 404);
    return result === 'saved' ? c.body(null, 204) : c.json({ error: "A photo needs a parent's written consent." }, 409);
  });

  version.delete(`/tutees/:id{${UUID}}/photo`, async (c) => {
    const { db, access } = c.var;
    if (!can(access.actor, 'managePeople')) return c.json(NOT_FOUND, 404);
    if (!c.env.FILES) return c.json(NO_FILES, 500);
    return (await removePhoto(db, c.env.FILES, access, c.req.param('id').toLowerCase())) ? c.body(null, 204) : c.json(NOT_FOUND, 404);
  });

  version.get(`/tutees/:id{${UUID}}/reports/:sessionId{[0-9]{1,9}}/:subject{math|english}`, async (c) => {
    const report = await getTuteeReport(c.var.db, c.var.access, {
      sessionId: Number(c.req.param('sessionId')),
      tuteeId: c.req.param('id').toLowerCase(),
      subject: c.req.param('subject') as 'math' | 'english',
    });
    return report ? c.json(report) : c.json(NOT_FOUND, 404);
  });

  version.get(`/tutees/:id{${UUID}}/private`, async (c) => {
    const details = await openPrivateDetails(c.var.db, c.var.access, c.req.param('id').toLowerCase());
    return details ? c.json(details) : c.json(NOT_FOUND, 404);
  });

  // Outside the group above, because work submitted in time still counts after a version closes.
  app.post('/v/:versionId{[0-9]{1,9}}/sync', signedIn, async (c) => {
    const body = syncRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(NOT_VALID, 400);
    if (body.data.account !== c.var.user.email) return c.json({ error: 'Sign in to continue.' }, 401);
    const place = { versionId: Number(c.req.param('versionId')), userId: c.var.user.id };
    const response = await sync(c.var.db, place, new Date(body.data.sentAt), body.data.entries);
    return response ? c.json(response) : c.json(NOT_FOUND, 404);
  });

  app.route('/v/:versionId{[0-9]{1,9}}', version);
  app.notFound((c) => c.json(NOT_FOUND, 404));

  return app;
}
