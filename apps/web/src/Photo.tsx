import { LARGEST_PHOTO, PHOTO_SIZE } from '@tpr/shared';
import { useRef, useState } from 'react';
import { messageOf, send } from './api';

interface Person {
  id: string;
  firstName: string;
  lastName: string;
}

let changes = 0; // makes the browser ask again after a change

/** Stands in for a photo. */
export function Initials({ tutee, big }: { tutee: Omit<Person, 'id'>; big?: boolean }) {
  return (
    <span className={big ? 'avatar big' : 'avatar'} aria-hidden="true">
      {tutee.firstName[0]}
      {tutee.lastName[0]}
    </span>
  );
}

interface AvatarProps {
  versionId: number;
  tutorView: boolean;
  tutee: Person & { hasPhoto: boolean };
  big?: boolean;
}

/** The photo if there is one that loads, otherwise initials. */
export function Avatar({ versionId, tutorView, tutee, big }: AvatarProps) {
  const [broken, setBroken] = useState('');
  // Pictures can't send the X-View header, so the address says it.
  const src = `/api/v/${versionId}/tutees/${tutee.id}/photo?n=${changes}${tutorView ? '&view=tutor' : ''}`;
  if (!tutee.hasPhoto || broken === src) return <Initials tutee={tutee} {...(big && { big })} />;
  return (
    <img
      className={big ? 'avatar big' : 'avatar'}
      src={src}
      alt={big ? `Photo of ${tutee.firstName} ${tutee.lastName}` : ''}
      loading="lazy"
      onError={() => setBroken(src)}
    />
  );
}

/** For ERDA: adds, changes or removes a photo. */
export function EditPhoto({ path, hasPhoto, onChange }: { path: string; hasPhoto: boolean; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function run(change: () => Promise<void>) {
    setBusy(true);
    setProblem('');
    try {
      await change();
      changes += 1;
      setConsent(false);
      onChange();
    } catch (failure) {
      setProblem(failure instanceof NotAPhoto ? "This photo couldn't be opened. Choose a JPEG or PNG." : messageOf(failure));
    }
    setBusy(false);
  }

  function choose() {
    if (!hasPhoto && !consent) return setProblem('Tick the consent box first.');
    setProblem('');
    input.current?.click();
  }

  return (
    <>
      {!hasPhoto && (
        <label className="tick">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>A parent gave written consent for a photo.</span>
        </label>
      )}
      <div className="actions">
        <button type="button" className="plain" disabled={busy} onClick={choose}>
          {busy ? 'Saving' : hasPhoto ? 'Change photo' : 'Add photo'}
        </button>
        {hasPhoto && (
          <button type="button" className="plain" disabled={busy} onClick={() => void run(() => send(`${path}/photo`, {}, 'DELETE'))}>
            Remove photo
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp" // iPhones turn their own format into JPEG for this
        aria-label="Photo"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // so the same file can be chosen again
          if (file) void run(async () => send(`${path}/photo${consent ? '?consent=yes' : ''}`, await shrink(file), 'PUT'));
        }}
      />
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
    </>
  );
}

class NotAPhoto extends Error {}

/** Cuts the middle square out and makes it small. Drawing it again also leaves out where it was taken. */
async function shrink(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new NotAPhoto();
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PHOTO_SIZE;
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#ffffff'; // behind see-through pictures
  pen.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  pen.imageSmoothingQuality = 'high';
  const side = Math.min(picture.width, picture.height);
  pen.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  picture.close();
  const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
  if (!small || small.size > LARGEST_PHOTO) throw new NotAPhoto();
  return small;
}
