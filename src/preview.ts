// What a preview token reads (#248): an entry as apps would get it if everything saved on it were published. It's made
// here each time and stored nowhere. Everything that reads for a preview token goes through this, pictures too.

import { valueMark } from './marks.ts';
import type { Data, Entry, Store, TypeRecord } from './store.ts';
import { picturesIn } from './rich-text.ts';
import { isPicture } from './validate.ts';

// `unpublished`: it differs from what apps get, which for one that's taken off the site (#295) is anything at all.
export type Previewed = { entry: Entry; unpublished: boolean };

export function previewOf(store: Store, type: TypeRecord, id: string): Previewed | undefined {
  const published = store.getEntry(type.key, id);
  const waiting = store.getWaiting(type.key, id);
  // Never published. A deleted one isn't found: what waits for it is put away until it's brought back.
  const entry = published ?? (waiting?.isNew ? store.getNewEntry(type.key, id) : undefined);
  if (!entry) return undefined;
  const off = store.getUnpublished(id) !== undefined;
  if (!waiting) return { entry, unpublished: off };

  const data: Data = { ...entry.data, ...waiting.data };
  let unpublished = !published || off;
  for (const { key, kind, target, hidden } of type.fields) {
    // `hasOwn`, because `constructor` is a legal key.
    if (hidden || !Object.hasOwn(waiting.data, key)) continue;
    const value = data[key];
    // Something waiting can point at what's been deleted since (rule 18). Publish refuses that, and here it's empty:
    // never an id that reading would answer 404 to.
    if (kind === 'reference' && typeof value === 'string' && !store.getEntry(target!, value) && !store.getNewEntry(target!, value)) {
      data[key] = null;
    }
    if (published && valueMark(data[key]) !== valueMark(Object.hasOwn(published.data, key) ? published.data[key] : null)) {
      unpublished = true;
    }
  }
  // The version and the times stay those of what's out: nothing says what publishing would make them.
  return { entry: { ...entry, data }, unpublished };
}

// The bytes of a picture that what this type previews is holding, published or not. The same rule as `publicPicture`,
// asked of the preview.
export function previewPicture(store: Store, id: string, opens: (type: string) => boolean): { mime: string; bytes: Buffer } | undefined {
  const info = store.pictureInfo(id);
  if (!info || info.entry === null || !opens(info.type)) return undefined;
  const type = store.getType(info.type);
  const field = type?.fields.find((one) => one.key === info.field);
  if (!type || !field || field.hidden) return undefined;
  const data = previewOf(store, type, info.entry)?.entry.data;
  const value = data && Object.hasOwn(data, field.key) ? data[field.key] : null;
  const held = field.kind === 'rich_text' ? typeof value === 'string' && picturesIn(value).includes(id) : isPicture(value) && value.id === id;
  return held ? store.pictureBytes(id) : undefined;
}

// The address of a type's preview page (#248), typed by an owner. `{id}` is where an entry's id goes, once. The address is
// the owner's own site, so only web addresses are taken: a link on the form is the only thing it's ever used for.
export function previewAddressProblem(text: string): string | undefined {
  const address = text.trim();
  if (address === '') return undefined;
  const example = 'like https://preview.example.com/preview?id={id}';
  // Letters, as the database counts them: the column is CHECKed at the same length.
  if ([...address].length > 2048) {
    return `The preview page address is over 2048 letters. Make it shorter, ${example}.`;
  }
  if (address.split('{id}').length !== 2) {
    return `The preview page address needs {id} once, where the entry's id goes, ${example}.`;
  }
  let web: URL;
  try {
    web = new URL(address.replace('{id}', '00000000-0000-0000-0000-000000000000'));
  } catch {
    return `The preview page address isn't a web address. Start it with https://, ${example}.`;
  }
  if (web.protocol !== 'https:' && web.protocol !== 'http:') {
    return `The preview page address has to start with https:// (or http:// on this computer), ${example}.`;
  }
  // `new URL` forgives https:/x, and on an https admin that link would go to the admin itself.
  if (!/^https?:\/\//i.test(address)) {
    return `The preview page address isn't a web address. Start it with https://, ${example}.`;
  }
  return undefined;
}

// The link for one entry, from a type's address. The id is a UUID, so it needs no escaping, but it's escaped anyway.
export function previewLinkOf(address: string, id: string): string {
  return address.trim().replace('{id}', encodeURIComponent(id));
}
