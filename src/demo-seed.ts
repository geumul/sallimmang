// Fills a new file with a small magazine, so a codespace or a laptop has something to look at (#273).
// It never touches a file that's there: a file with entries in it is somebody's, and this says so and does nothing.
//
// Run it as `node src/demo-seed.ts <file>`, or let SALLIMMANG_DB say where the file is. The codespace does this once,
// before the server starts (.devcontainer/devcontainer.json).

import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { addPerson } from './people.ts';
import { addPublished, addWaiting } from './publishing.ts';
import { shrink } from './shrink.ts';
import { openStore, type Store, type Writer } from './store.ts';
import { createType, type FieldChange } from './types.ts';

const WRITER_TYPE = 'Writer';
const WRITER_FIELDS: FieldChange[] = [{ label: 'Name', kind: 'text', required: true }];

const TYPE = 'Story';
const FIELDS: FieldChange[] = [
  { label: 'Title', kind: 'text', required: true },
  { label: 'Writer', kind: 'reference', required: true, target: 'writer' },
  {
    label: 'Section',
    kind: 'choice',
    required: false,
    choices: [{ label: 'News' }, { label: 'Features' }, { label: 'Opinion' }],
  },
  { label: 'Standfirst', kind: 'long_text', required: false },
  { label: 'Body', kind: 'rich_text', required: false },
  { label: 'Photo', kind: 'picture', required: false },
];

const WRITERS = ['Hana Sato', 'Gus Okafor', 'Ines Varga'];

// The photos are in demo/ (CC0, see demo/photos.md), shrunk already.
type Photo = { file: string; description: string };

// [title, writer, section, standfirst, body, published, photo]. The last two are not published yet, so Writing has something.
// The boat story is saved last of the published ones, so it's at the top of Writing.
const STORIES: [string, number, string, string, string, boolean, Photo | undefined][] = [
  ['The swimming pool reopens', 0, 'News', 'Eleven years after it closed.', 'The leisure centre reopened its pool on Monday with a lane for lengths and one for children.', true, { file: 'pool.jpg', description: 'An empty outdoor swimming pool behind a wire fence, under a blue sky.' }],
  ['Council votes on the library hours', 1, 'News', 'Saturday opening stays, for now.', 'After two hours of debate the council kept Saturday opening and cut Monday evenings.', true, undefined],
  ['A month in the allotments', 2, 'Features', 'What grows when nobody is watching.', 'The plots on Grange Road were let go in the spring. By August they were full of marrows.', true, { file: 'allotments.jpg', description: 'An overgrown allotment with long grass, dry stems and a green water butt.' }],
  ['Why the cafe on Mill Street shut', 0, 'Features', 'The rent went up and the regulars stayed home.', 'The owner gave three months notice. Most of the regulars had not known the rent had changed.', true, undefined],
  ['Night buses, one year on', 1, 'Features', 'Fewer complaints, same wait.', 'Night service now runs every forty minutes. Riders say the wait is the same as it was.', true, undefined],
  ['Rain cuts the harvest again', 2, 'News', 'Second wet summer for the valley farms.', 'Growers expect a smaller apple crop, and the pears have split on the lower terraces.', true, undefined],
  ['Let the trains run late', 1, 'Opinion', 'A delay is a kind of honesty.', 'Timetables that promise too much do more harm than trains that say they are late.', true, undefined],
  ['School gates and the school run', 2, 'Opinion', 'Walk it once and you will see.', 'Ten minutes of walking would clear the road outside both schools. Nobody has tried it yet.', true, undefined],
  ['The market moves indoors', 0, 'News', 'Stalls under the old bus station from October.', 'Traders voted to move under cover for the winter. The square will be empty until spring.', true, undefined],
  [
    'Nets come ashore ahead of Friday\'s storm',
    0,
    'News',
    'The quay was stacked by four o\'clock.',
    'Most of the small boats were tied up by four o\'clock, and the quay spent the evening **stacked with nets**.\n\n## What\'s shut\n\n- The north slipway, until Friday\n- The ferry ticket office, Friday only\n\nThe harbour office says it will look again at [noon on Friday](https://example.com/notice).',
    true,
    { file: 'boat.jpg', description: 'A small white fishing boat in a harbour, with yellow nets heaped on its deck.' },
  ],
  ['A new kind of cycle lane', 1, 'Features', 'Painted, then raised, then in use.', 'The Ferry Road lane was raised a few centimetres. Cyclists say they can feel the difference.', false, undefined],
  ['Notes from the bookshop', 2, 'Features', 'Three books sold by the same customer.', 'The shop keeps a list of what people ask for and not what they buy. It is a short list.', false, undefined],
];

export type SeedResult = { made: boolean; entries: number; waiting: number };

// Makes the types and the stories in an empty store. A store that has a type in it already is left alone.
// `photos` is the folder the photos are in; it's demo/ next to src/ when run as a script.
export async function seedDemo(store: Store, photos: (file: string) => Promise<Buffer> = readPhoto): Promise<SeedResult> {
  if (store.listTypes().length > 0) return { made: false, entries: 0, waiting: 0 };
  const writerType = createType(store, { label: WRITER_TYPE, fields: WRITER_FIELDS, publishing: true });
  if (!writerType.ok) throw new Error(`could not make the writer type: ${JSON.stringify(writerType)}`);
  const type = createType(store, { label: TYPE, fields: FIELDS, publishing: true });
  if (!type.ok) throw new Error(`could not make the demo type: ${JSON.stringify(type)}`);

  const writers: Writer[] = [];
  const writerIds: string[] = [];
  for (const name of WRITERS) {
    const made = addPerson(store, { name, kind: 'editor' });
    if (!made.ok) throw new Error(`could not add ${name}: ${made.reason}`);
    const by: Writer = { person: made.person.id, name };
    writers.push(by);
    const entry = addPublished(store, 'writer', { name }, undefined, by);
    if (!entry.ok) throw new Error(`could not make writer ${name}: ${JSON.stringify(entry)}`);
    writerIds.push(entry.id);
  }

  let entries = 0;
  let waiting = 0;
  for (const [title, writer, section, standfirst, body, published, photo] of STORIES) {
    const data: Record<string, unknown> = {
      title,
      writer: writerIds[writer],
      // A choice is sent as its key, which is its label in lowercase here.
      section: section.toLowerCase(),
      standfirst,
      body,
    };
    if (photo !== undefined) {
      const shrunk = await shrink(await photos(photo.file));
      if (!shrunk.ok) throw new Error(`could not shrink ${photo.file}: ${shrunk.reason}`);
      data.photo = { id: store.holdPicture('story', 'photo', shrunk), description: photo.description };
    }
    const by = writers[writer];
    if (published) {
      const done = addPublished(store, 'story', data, undefined, by);
      if (!done.ok) throw new Error(`could not publish "${title}": ${JSON.stringify(done)}`);
      entries++;
    } else {
      const done = addWaiting(store, 'story', data, undefined, by);
      if (!done.ok) throw new Error(`could not save "${title}": ${JSON.stringify(done)}`);
      waiting++;
    }
  }
  return { made: true, entries, waiting };
}

function readPhoto(file: string): Promise<Buffer> {
  return Promise.resolve(readFileSync(new URL(`../demo/${file}`, import.meta.url)));
}

// Only when run as a script, not when a test imports seedDemo.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2] ?? process.env.SALLIMMANG_DB ?? 'sallimmang.sqlite';
  if (existsSync(path)) {
    console.log(`sallimmang: ${path} is there already, so no demo stories were added.`);
  } else {
    const store = openStore(path);
    try {
      const result = await seedDemo(store);
      console.log(`sallimmang: made ${path} with ${result.entries} published and ${result.waiting} not yet published stories.`);
    } finally {
      store.close();
    }
  }
}
