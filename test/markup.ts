// For "this isn't on the page". A pattern that spells out a whole tag, like `<button>Delete entry`, stops matching when
// the tag gets a class or wraps its words, and then a `doesNotMatch` passes whatever the page shows. This one still misses
// words split by a tag: `<span>Delete</span> entry`.

/** A `tag` element that starts with `words`, whatever its attributes and whatever tags sit between. */
export const element = (tag: string, words: string): RegExp => new RegExp(`<${tag}\\b[^>]*>\\s*(?:<[^>]*>\\s*)*${words}`);
