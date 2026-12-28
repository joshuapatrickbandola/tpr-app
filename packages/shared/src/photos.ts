/** Photos are square, this many pixels on each side. */
export const PHOTO_SIZE = 256;

/** Far more than a photo this size needs. */
export const LARGEST_PHOTO = 200 * 1024;

/**
 * Keeps only the picture in a JPEG. Location, camera, date and anything hidden after the picture are left out.
 * Null when it isn't a JPEG of the right size.
 */
export function cleanPhoto(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let sized = false;
  let drawn = false;
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1; // padding
      continue;
    }
    if (marker === 0xd9) {
      if (!sized || !drawn) return null;
      return join([...kept, bytes.subarray(at, at + 2)]);
    }
    if (at + 4 > bytes.length) return null;
    const length = bytes[at + 2]! * 256 + bytes[at + 3]!;
    let end = at + 2 + length;
    if (length < 2 || end > bytes.length) return null;

    // C0 to CF describe the picture, except these three.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8) return null;
      const height = bytes[at + 5]! * 256 + bytes[at + 6]!;
      const width = bytes[at + 7]! * 256 + bytes[at + 8]!;
      if (width !== PHOTO_SIZE || height !== PHOTO_SIZE) return null;
      sized = true;
    }
    if (marker === 0xda) {
      // The picture itself runs until the next marker. FF00 and FFD0 to FFD7 are part of it.
      drawn = true;
      while (end + 1 < bytes.length && (bytes[end] !== 0xff || bytes[end + 1] === 0 || (bytes[end + 1]! >= 0xd0 && bytes[end + 1]! <= 0xd7))) end += 1;
    }
    // E0 to EF and FE hold details about the photo. Only EE matters here, because it says how colors are stored.
    const isDetail = (marker >= 0xe0 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
    if (!isDetail) kept.push(bytes.subarray(at, end));
    at = end;
  }
  return null;
}

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}
