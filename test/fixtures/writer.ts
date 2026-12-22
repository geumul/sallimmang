// Used by store.test.ts: writes a few saves, reports that they're committed, then waits to be killed.
import { openStore } from '../../src/store.ts';

const store = openStore(process.argv[2]!);
store.createType({ key: 'recipe', label: 'Recipe', fields: [{ key: 'name', label: 'Name', kind: 'text', required: true, hidden: false }] });
const first = store.createEntry('recipe', { name: 'Dal' });
store.createEntry('recipe', { name: 'Kimchi jjigae' });
store.updateEntry('recipe', first.id, first.version, { name: 'Dal, lentil' });
console.log('saved');
setInterval(() => {}, 1_000);
