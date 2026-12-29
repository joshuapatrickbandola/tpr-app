import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Screen } from './Screen';

/**
 * The handover guide, for whoever becomes ERDA next. It assumes they have never seen the app.
 * Anything in <b> is a name on a screen. A test checks that each one is still in the app.
 */
export function Guide({ versionId }: { versionId: number }) {
  const to = (path: string, text: string) => (
    <Link to={`/v/${versionId}/${path}`} className="plain small-link">
      {text}
    </Link>
  );
  return (
    <Screen title="Handover guide" sub="How to run the program with this app" back={`/v/${versionId}/more`}>
      <p>Tap a part to open it. If you are new, read the first one, then follow the others in order.</p>
      <div>
        <Part title="1. Taking over as ERDA">
          <p>
            A version is one term. Each has its own people, tutees, groups, sessions and reports, and nothing in one changes another. A
            version is a draft, then open, then closed.
          </p>
          <ol>
            <li>The current ERDA deputy creates next term's version and types your email as its ERDA deputy.</li>
            <li>Sign in once with your @student.ateneo.edu account. The version can't open until you have.</li>
            <li>You land in the draft. Set it up with parts 2 and 3, then open it.</li>
            <li>Once you are the ERDA deputy of an open version, you can read closed ones too.</li>
          </ol>
          <p>
            ERDA pools can do most of this. Only an ERDA deputy can create, open, close or delete versions, choose or remove ERDA deputies,
            and fill in volunteers' contact details.
          </p>
          <p>
            Deputies and pools who also tutor can switch to <b>My tutor view</b> at the top to write their own reports.
          </p>
        </Part>

        <Part title="2. Setting up a new term">
          <ol>
            <li>
              Go to <b>More</b>, then <b>Versions</b>, then <b>Create a version</b>.
            </li>
            <li>
              <b>Details</b>: type the name and dates. Copy the current term unless you want to start over.
            </li>
            <li>
              <b>Modules</b>: replace any module that has a new version. It takes the old one's place in every tier.
            </li>
            <li>
              <b>Tutors and staff</b>: type the new deputies' emails. Paste new people, and leave out tutors who aren't returning. Deputies and
              pools never carry over.
            </li>
            <li>
              <b>Tutees</b>: say whether it's a new school year, whether to keep tiers, who is new and who isn't returning.
            </li>
            <li>
              <b>Review</b>: check the numbers, then tap <b>Create draft</b>.
            </li>
          </ol>
          <p>
            Made a mistake? Open the draft from Versions and tap <b>Delete this draft</b>. The old term is never affected.
          </p>
          {to('versions', 'Go to Versions')}
        </Part>

        <Part title="3. Before the first session">
          <p>
            The version's page has a <b>Setup</b> list that shows what is still to do.
          </p>
          <ol>
            <li>
              Go to <b>People</b>. Open each tutee marked <b>Needs a tier or group</b>.
            </li>
            <li>
              Set their starting tier in Math and in English. <strong>Check it before saving.</strong> You can't change a starting tier
              afterward.
            </li>
            <li>
              Choose their <b>Math group</b> and <b>English group</b>. Both must be in groups 1 to 3, or both in groups 4 to 6.
            </li>
            <li>
              Open the version's page and tap <b>Open to users</b>. This turns on its code.
            </li>
            <li>Share the code or QR. People on your list get in right away. Anyone else waits for your approval.</li>
            <li>DLR can now add PDFs and objectives to the modules. Give them a few days before the first session.</li>
            <li>
              Go to <b>More</b>, then <b>Sessions</b>, and create Session 1. A session can't be deleted, so check the date.
            </li>
          </ol>
          {to('version', "Go to this version's page")}
        </Part>

        <Part title="4. Every session week">
          <p>
            <strong>Before Saturday</strong>
          </p>
          <ol>
            <li>
              Create the session under <b>More</b>, then <b>Sessions</b>. It copies the last session's assignments.
            </li>
            <li>DLR checks how many copies of each module to print, on the module's page.</li>
          </ol>
          <p>
            <strong>On Saturday</strong>
          </p>
          <ol>
            <li>
              DEE or ERDA marks tutees and tutors under <b>Attend</b>. This works without internet.
            </li>
            <li>
              DEE or ERDA gives every present tutee a present tutor under <b>Assign</b>. This needs internet.
            </li>
            <li>Tutors write one report for each tutee and subject. They can submit without internet.</li>
          </ol>
          <p>
            <strong>From Saturday to Monday</strong>
          </p>
          <ol>
            <li>Reports are on time until Saturday 11:59 PM, and extended until Monday 11:59 PM. After that they are late, but still accepted.</li>
            <li>
              Check <b>Today</b> for tutors whose reports aren't in, and remind them. The app doesn't send reminders.
            </li>
            <li>
              Work through <b>Needs you</b> on the same screen: assessments, held reports, people asking to join, follow-ups and comments.
            </li>
          </ol>
          {to('today', 'Go to Today')}
        </Part>

        <Part title="5. Tutees and people during the term">
          <dl className="guide">
            <dt>A tutee finishes a tier</dt>
            <dd>
              They appear on <b>Today</b> as ready for a tier assessment. Give the assessment, open them there, choose the tier it showed, then
              tap <b>Save assessment</b>.
            </dd>
            <dt>A new tutee joins</dt>
            <dd>
              Go to <b>People</b>, then <b>Add a tutee</b>. Set their tiers and groups. You can't create the next session until you do.
            </dd>
            <dt>A tutee moves to another group</dt>
            <dd>Open them and change the group. Then assign a tutor from the new table.</dd>
            <dt>A tutee leaves</dt>
            <dd>
              Open them, tap <b>Edit details</b>, then the last link on the page. Their page closes and their photo is deleted. Their reports
              stay in the records.
            </dd>
            <dt>A new volunteer joins</dt>
            <dd>
              Go to <b>People</b>, then <b>Volunteers</b>, then <b>Add someone</b>. Or give them the code and approve them there.
            </dd>
            <dt>A volunteer changes role or leaves</dt>
            <dd>
              Open them under <b>Volunteers</b>. Change <b>Role in this version</b>, or tap <b>Remove from this version</b>.
            </dd>
            <dt>The ERDA deputy changes mid-term</dt>
            <dd>
              The current deputy makes the new person an ERDA deputy first, and that person enters with the code. Then the old one can be
              removed. A version always keeps at least one.
            </dd>
          </dl>
          {to('tutees', 'Go to People')}
        </Part>

        <Part title="6. Closing the old term">
          <ol>
            <li>Open the next term first. The app won't close the only version ERDA can run.</li>
            <li>Ask tutors to open the app with internet, so waiting reports are sent.</li>
            <li>
              Decide on any <b>Held reports</b>. You can't after closing.
            </li>
            <li>
              Open the old version's page and tap <b>Close this version</b>. Check what is missing.
            </li>
            <li>Close it. This can't be undone. Tutors, DEE, DLR and ERDA pools lose access, and you can still read everything.</li>
          </ol>
          <p>
            When Gabay no longer needs an old term's records, open its page from Versions and tap <b>Delete this version</b>. The next screen shows
            what goes. It can't be undone, so agree on it with Gabay first. The app never deletes a term by itself.
          </p>
        </Part>

        <Part title="7. When something goes wrong">
          <dl className="guide">
            <dt>A tutor can't get in</dt>
            <dd>
              Check that their email under <b>Volunteers</b> is the one they sign in with. If it's wrong, remove them and add the right one.
              Then have them type the code.
            </dd>
            <dt>The code doesn't work</dt>
            <dd>
              Check it on the version's page. After too many wrong tries, wait 15 minutes. If the code spread too far, tap{' '}
              <b>Get a new code</b>. People already inside stay in.
            </dd>
            <dt>A tutor says they sent a report, but it's missing</dt>
            <dd>
              It may still be on their phone. Have them open the app with internet and check that nothing is waiting. They shouldn't sign out or
              delete the app until then.
            </dd>
            <dt>Someone forgot their PIN</dt>
            <dd>
              On the locked screen, they tap <b>Sign in with Google again</b>, then set a new PIN. This needs internet. Reports waiting to send
              stay on their phone.
            </dd>
            <dt>A report is held</dt>
            <dd>
              The tutee went to another tutor before the report arrived. Read it under <b>Held reports</b>, then tap <b>Accept report</b> or{' '}
              <b>Dismiss report</b>.
            </dd>
            <dt>A tutee is marked both present and absent</dt>
            <dd>
              Two people marked them differently. Ask who is right, then settle it under <b>Attend</b>.
            </dd>
            <dt>You can't create a session</dt>
            <dd>
              A tutee has no tier or group yet. Look for <b>Needs a tier or group</b> under <b>People</b>.
            </dd>
            <dt>The app won't load at all</dt>
            <dd>Try another phone and another connection. If it fails for everyone, contact whoever maintains the app.</dd>
          </dl>
        </Part>

        <Part title="8. Keeping children's information safe">
          <ul className="goals">
            <li>Don't share screenshots of tutees' pages or reports, even in the volunteers' group chat.</li>
            <li>Add a photo only with a parent's written consent. Remove it if they change their mind.</li>
            <li>Open private details only when you need them. The app records each opening.</li>
            <li>Remove volunteers who leave, so they lose access right away.</li>
            <li>Ask everyone to use a phone with a screen lock. The app also locks after 5 minutes unused, but its PIN isn't enough alone.</li>
            <li>Private details never open without internet. Agree on another way to reach parents in an emergency.</li>
            <li>Never lend your account. Give people their own role instead.</li>
          </ul>
        </Part>
      </div>
    </Screen>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary>{title}</summary>
      <div className="guide-part">{children}</div>
    </details>
  );
}
