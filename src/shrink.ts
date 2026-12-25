// A picture as it comes off a phone or a computer, made into the one that's kept (#120): at most 2000 px, turned upright,
// and with nothing in it but the picture, so where it was taken goes too. The original isn't kept.
// Nothing here has words for a person. The form that takes the file says what's wrong, with the field's name.

import sharp from 'sharp';

export const PICTURE_MAX_BYTES = 25 * 1024 * 1024;
// Some "50 megapixel" phones go a little over. A small file can unpack to far more, and each pixel takes memory.
export const PICTURE_MAX_PIXELS = 52_000_000;
const LONGEST_SIDE = 2000;

export type Picture = { mime: 'image/jpeg' | 'image/webp'; width: number; height: number; bytes: Buffer };

export type Shrunk =
  | ({ ok: true } & Picture)
  | { ok: false; reason: 'too-big' | 'heic' | 'unreadable' }
  | { ok: false; reason: 'too-many-pixels'; width: number; height: number };

// One at a time, however many are waiting: a big one takes a few hundred MB while it's open. What a person sent goes before
// anything from a script (#173), so somebody at a form waits for one of a script's at most, however many it has.
const waiting = { person: [] as (() => Promise<void>)[], script: [] as (() => Promise<void>)[] };
let busy = false;

export function shrink(file: Buffer, from: 'person' | 'script' = 'person'): Promise<Shrunk> {
  return new Promise((resolve, reject) => {
    waiting[from].push(() => shrinkNow(file).then(resolve, reject));
    void work();
  });
}

async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  for (let next; (next = waiting.person.shift() ?? waiting.script.shift()); ) await next();
  busy = false;
}

async function shrinkNow(file: Buffer): Promise<Shrunk> {
  if (file.length > PICTURE_MAX_BYTES) return { ok: false, reason: 'too-big' };
  // By its first bytes, so that nothing else reaches the decoder: it can open SVG, TIFF and more, and we take three.
  const kind = kindOf(file);
  if (kind === 'heic') return { ok: false, reason: 'heic' };
  if (kind === undefined) return { ok: false, reason: 'unreadable' };
  try {
    // The header only, so the size can be said before anything is unpacked.
    const { width, height, hasAlpha } = await sharp(file, { limitInputPixels: false }).metadata();
    if (width * height > PICTURE_MAX_PIXELS) return { ok: false, reason: 'too-many-pixels', width, height };
    // 'error': a file that's cut off or broken is refused, the small complaints some cameras earn are not.
    const image = sharp(file, { failOn: 'error', limitInputPixels: PICTURE_MAX_PIXELS })
      .autoOrient()
      .resize(LONGEST_SIDE, LONGEST_SIDE, { fit: 'inside', withoutEnlargement: true });
    // JPEG would paint what you can see through black. Of a moving picture, the first frame is what's read.
    // mozjpeg: about a quarter smaller on phone photos at this setting, for a little fine grain and about 0.2 s.
    const out = hasAlpha ? image.webp({ quality: 80 }) : image.jpeg({ quality: 80, mozjpeg: true });
    const { data, info } = await out.toBuffer({ resolveWithObject: true });
    return { ok: true, mime: hasAlpha ? 'image/webp' : 'image/jpeg', width: info.width, height: info.height, bytes: data };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

function kindOf(file: Buffer): 'jpeg' | 'png' | 'webp' | 'heic' | undefined {
  const at = (from: number, to: number): string => file.toString('latin1', from, to);
  if (at(0, 3) === '\xff\xd8\xff') return 'jpeg';
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return 'webp';
  // AVIF wears the same wrapper, and says so among the first brands.
  if (at(4, 8) === 'ftyp' && /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(at(8, 12)) && !at(12, 32).includes('avif')) {
    return 'heic';
  }
  return undefined;
}
