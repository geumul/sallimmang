// What a preview token reads (#248): an entry as apps would get it if everything saved on it were published. It's made
// here each time and stored nowhere. Everything that reads for a preview token goes through this, pictures too.

import { valueMark } from './marks.ts';
import type { Data, Entry, Store, TypeRecord } from './store.ts';
import { isPicture } from './validate.ts';

// `unpublished`: it differs from what apps get.
export type Previewed = { entry: Entry; unpublished: boolean };

export function previewOf(store: Store, type: TypeRecord, id: string): Previewed | undefined {
  const published = store.getEntry(type.key, id);
  const waiting = store.getWaiting(type.key, id);
  // Never published. A deleted one isn't found: what waits for it is put away until it's brought back.
  const entry = published ?? (waiting?.isNew ? store.getNewEntry(type.key, id) : undefined);
  if (!entry) return undefined;
  if (!waiting) return { entry, unpublished: false };

  const data: Data = { ...entry.data, ...waiting.data };
  let unpublished = !published;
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
  return isPicture(value) && value.id === id ? store.pictureBytes(id) : undefined;
}
