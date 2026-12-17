// Puts what parse-file.js and hash-file.js return in a form that survives
// JSON; src/renderer/web-api.js turns it back.

// Dates, the only values that aren't text or numbers, become { label, date }.
const encodeDetails = (details) =>
  details.map(({ title, items }) => ({
    title,
    items: items.map(({ label, value }) => (value instanceof Date ? { label, date: value.toISOString() } : { label, value })),
  }));

// The sheets of a workbook share their styles, which the page tells by them
// being the same array: they are sent once each, and named by their number.
function encodeLooks(looks) {
  const styles = [...new Set(looks.map((look) => look.styles))];
  return {
    styles,
    looks: looks.map((look) => ({
      ...look,
      styles: styles.indexOf(look.styles),
      cells: Array.from(look.cells, (row) => (row ? Array.from(row) : null)),
    })),
  };
}

// `file` is what parseFile() returned. The bytes of Word files and PDFs stay
// behind, as the browser has them already.
function encodeFile({ source, details, ...file }) {
  return {
    ...file,
    details: encodeDetails(details),
    source: source && { kind: source.kind, ...(source.looks && encodeLooks(source.looks)) },
  };
}

module.exports = { encodeDetails, encodeFile };
