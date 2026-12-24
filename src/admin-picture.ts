// A picture field in the admin (#120): its box on the entry form, what a form with a file in it is read as, and how a
// picture is shown.
//
// The box sends the picture it's showing as f_<key>, its description as d_<key>, a tick to remove it as r_<key> and a
// new file as file_<key>. A file can't be put back into a file box, so it's held as soon as it arrives, and from then on
// the form carries its id: after a refusal or "Update the lists" nobody picks twice.

import { linesUnder } from './field-settings.ts';
import { html, type Html } from './html.ts';
import { PICTURE_MAX_BYTES, shrink, type Shrunk } from './shrink.ts';
import type { Data, FieldDef, Store, TypeRecord } from './store.ts';
import { isPicture, type PictureRef } from './validate.ts';

// All the pictures of one save together. Two of the biggest fit.
export const PICTURES_MAX_BYTES = 60 * 1024 * 1024;

export const picturePath = (id: string): string => `/admin/pictures/${id}`;

// What a picture field holds, or nothing.
export function pictureIn(data: Data | undefined, key: string): PictureRef | undefined {
  const value = data && Object.hasOwn(data, key) ? data[key] : null;
  return isPicture(value) ? value : undefined;
}

// What the box says, as one text, the way the form keeps every other box: '' for nothing in it. The id may be '', for a
// description typed with no picture.
export type Box = { id: string; description: string; remove?: boolean };

export function boxText({ id, description, remove }: Box): string {
  if (id === '' && description === '') return '';
  return JSON.stringify(remove ? { id, description, remove } : { id, description });
}

export function boxIn(text: string): Box {
  return text === '' ? { id: '', description: '' } : (JSON.parse(text) as Box);
}

// A browser sends a line break as CRLF, and a stored description may have either.
const lines = (text: string): string => text.replace(/\r\n?/g, '\n');

// The box as it stands for what's stored.
export function storedBox(data: Data | undefined, key: string): Box {
  const picture = pictureIn(data, key);
  return picture ? { id: picture.id, description: lines(picture.description) } : { id: '', description: '' };
}

// The box as it was sent.
export function sentBox(sent: URLSearchParams, key: string): Box {
  const id = sent.get(`f_${key}`) ?? '';
  const typed = sent.get(`d_${key}`) ?? '';
  return { id, description: typed.trim() === '' ? '' : lines(typed), remove: id !== '' && sent.has(`r_${key}`) };
}

// What's saved for it.
export function boxValue({ id, description, remove }: Box): PictureRef | null {
  return remove || (id === '' && description === '') ? null : { id, description };
}

// A file that came with a form, shrunk before anything is looked up, so that the rest happens in one go.
export type Upload = Shrunk & { size: number };

export async function shrinkAll(files: ReadonlyMap<string, File>): Promise<Map<string, Upload>> {
  const uploads = new Map<string, Upload>();
  for (const [key, file] of files) {
    // One that's too big isn't read into a second buffer to be told so.
    const shrunk: Shrunk =
      file.size > PICTURE_MAX_BYTES ? { ok: false, reason: 'too-big' } : await shrink(Buffer.from(await file.arrayBuffer()));
    uploads.set(key, { ...shrunk, size: file.size });
  }
  return uploads;
}

export function whyNot(label: string, upload: Extract<Upload, { ok: false }>): string {
  switch (upload.reason) {
    case 'too-big':
      return `"${label}" takes up to 25 MB, and this one is ${Math.ceil(upload.size / (1024 * 1024))} MB. Pick a smaller one.`;
    case 'too-many-pixels':
      return (
        `"${label}" takes up to 50 megapixels, and this one is ${Math.round((upload.width * upload.height) / 1_000_000)}. ` +
        "Pick a smaller one, or take it again with your phone's high-resolution setting off."
      );
    case 'heic':
      return `"${label}" can't take an HEIC picture, because most browsers can't show it. Save it as JPEG and pick that.`;
    case 'unreadable':
      return `"${label}" couldn't read that file as a picture. Pick a JPEG, PNG or WebP.`;
  }
}

// Holds what was uploaded and puts its id in the form. `current` is what the entry being saved has now, if there is one.
// Returns why, by field key, for each box that can't be saved as it came. Such a box goes back to what it showed, or
// failing that to what the entry has, so that nothing already there is lost on the next Save.
export function takePictures(
  store: Store,
  type: TypeRecord,
  sent: URLSearchParams,
  uploads: ReadonlyMap<string, Upload>,
  current: Data | undefined,
  gone: (label: string) => string,
): Map<string, string> {
  const failed = new Map<string, string>();
  const fields = new Map(type.fields.filter((field) => !field.hidden && field.kind === 'picture').map((field) => [field.key, field]));
  // A file for a field that was removed while the form was open: noted, so it isn't dropped without a word.
  for (const key of uploads.keys()) if (!fields.has(key)) sent.set(`u_${key}`, '1');
  for (const [key, field] of fields) {
    const upload = uploads.get(key);
    if (!upload && !sent.has(`f_${key}`)) continue;
    const had = pictureIn(current, key)?.id;
    if (upload?.ok) {
      // The same picture again, which is Add or Save pressed twice, is the one that's there.
      const same = had !== undefined && store.samePicture(had, upload.bytes);
      sent.set(`f_${key}`, same ? had : store.holdPicture(type.key, key, upload));
      // A new file wins over a tick on Remove.
      sent.delete(`r_${key}`);
      continue;
    }
    if (upload) failed.set(key, whyNot(field.label, upload));
    const id = sent.get(`f_${key}`) ?? '';
    const kept = id === '' ? undefined : store.pictureInfo(id);
    if (id !== '' && (kept?.type !== type.key || kept.field !== key)) {
      if (!upload) failed.set(key, gone(field.label));
      sent.set(`f_${key}`, had ?? '');
    } else if (kept && had !== undefined && had !== id && store.samePicture(had, store.pictureBytes(id)!.bytes)) {
      // Add pressed twice on a form with another entry's picture: the first press made this copy.
      sent.set(`f_${key}`, had);
    }
  }
  return failed;
}

// The picture itself, small, and its description under it.
export function pictureShown(store: Store, { id, description }: PictureRef): Html {
  const info = store.pictureInfo(id);
  if (!info) return html`a picture that has been removed`;
  return html`<img class="shot" src="${picturePath(id)}" alt="Picture" width="${info.width}" height="${info.height}"><br>${
    description === '' ? html`<span class="quiet">No description.</span>` : description
  }`;
}

// What the box shows of the picture it has: nothing when it has none.
export type Shot = { width: number; height: number; held: boolean };

export function shotsOf(store: Store, fields: readonly FieldDef[], values: ReadonlyMap<string, string>): Map<string, Shot> {
  const shots = new Map<string, Shot>();
  for (const field of fields) {
    if (field.kind !== 'picture') continue;
    const { id } = boxIn(values.get(field.key) ?? '');
    const info = id === '' ? undefined : store.pictureInfo(id);
    if (info) shots.set(field.key, { width: info.width, height: info.height, held: info.entry === null });
  }
  return shots;
}

// What a field's settings say under its label, and the ids that tie its box to them.
export function underLabel(field: FieldDef, box: string): { ids: string[]; lines: Html[] } {
  const lines = linesUnder(field).map(({ name, line }) => ({ id: `${box}-${name}`, line }));
  return { ids: lines.map(({ id }) => id), lines: lines.map(({ id, line }) => html`<span id="${id}" class="quiet">${line}</span>`) };
}

const HINT =
  "JPEG, PNG or WebP, up to 25 MB. It's made smaller and where it was taken is removed. The original isn't kept, so hold on to yours. " +
  "Anyone who has the picture's address can see it.";

// `box` is the id of the box's first control, which the list of what's wrong links to.
export function pictureBox(
  field: FieldDef,
  box: string,
  value: string,
  shot: Shot | undefined,
  error: Html | undefined,
  line: string | undefined,
  // A line under the box that says something about it (the other person's change, kept). Tied to the box.
  note?: Html,
): Html {
  const { id, description, remove } = boxIn(value);
  const noteId = `${box}-kept`;
  const noted = note === undefined ? html`` : html`<p id="${noteId}">${note}</p>`;
  const under = underLabel(field, box);
  const described = [line ?? '', ...under.ids, `${box}-format`, error === undefined ? '' : `${box}-error`, note === undefined ? '' : noteId].filter((s) => s !== '').join(' ');
  const invalid = error === undefined ? html`` : html` aria-invalid="true"`;
  const start = line === undefined ? html`` : html` autofocus`;
  const file = html`<input id="${box}" name="file_${field.key}" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="${described}"${invalid}${start}>`;
  // A text box drops line breaks, which a script may have written.
  const words = description.includes('\n')
    ? html`<textarea id="${box}-about" name="d_${field.key}" rows="4" cols="60">\n${description}</textarea>`
    : html`<input id="${box}-about" name="d_${field.key}" type="text" value="${description}">`;
  const about = html`<p><label for="${box}-about">What's in the picture, for someone who can't see it</label><br>${words}</p>`;
  const hint = html`<span id="${box}-format">${HINT}</span>`;
  const wrong = error === undefined ? '' : html`<br><span id="${box}-error">${error}</span>`;
  return html`<fieldset>
<legend>${field.label}</legend>
${under.lines.map((one) => html`<p>${one}</p>`)}
<input type="hidden" name="f_${field.key}" value="${shot ? id : ''}">
${
  shot
    ? html`<p><img class="shot" src="${picturePath(id)}" alt="The picture in ${field.label}" width="${shot.width}" height="${shot.height}">${
        shot.held ? html`<br>Picked, not saved yet.` : ''
      }</p>
${about}
<p><input type="checkbox" id="${box}-remove" name="r_${field.key}"${remove ? html` checked` : ''}> <label for="${box}-remove">Remove this picture</label></p>
<p><label for="${box}">Replace it</label><br>${hint}<br>${file}${wrong}</p>`
    : html`<p><label for="${box}">Pick a picture</label><br>${hint}<br>${file}${wrong}</p>
${about}`
}
${noted}
</fieldset>`;
}
