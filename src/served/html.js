// Made from ../html.ts, see ../script.ts. Change it there.
// The one place HTML is built. Anything interpolated into a template is escaped,
// unless it is already an Html value from this module. Strings are never concatenated into markup.

class Html {
           value        ;

  constructor(value        ) {
    this.value = value;
  }

  toString()         {
    return this.value;
  }
}

// A page with a part that isn't known where it's written, only where it's sent.
export class LatePage    extends Html {
           with                   ;

  constructor(write                   , otherwise   ) {
    super(write(otherwise).value);
    this.with = write;
  }
}

export function escapeHtml(text        )         {
  // Most of what comes by has none of them, and formatted text comes in many small pieces.
  if (!/[&<>"']/.test(text)) return text;
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function render(value         )         {
  if (value instanceof Html) return value.value;
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(render).join('');
  return escapeHtml(String(value));
}

export function html(strings                      , ...values           )       {
  let out = strings[0] ?? '';
  for (let i = 0; i < values.length; i++) {
    out += render(values[i]) + (strings[i + 1] ?? '');
  }
  return new Html(out);
}


