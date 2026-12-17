const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const JSZip = require('jszip');
const XLSX = require('xlsx');
const { version } = require('../package.json');
const { createReaders } = require('../server/readers');
const { createServer } = require('../server/server');
const { hashFile } = require('../src/hash-file');
const { parseFile } = require('../src/parse-file');

const MAX_FILE_SIZE = 1024 * 1024;
const LAST_MODIFIED = Date.UTC(2024, 0, 2);

let server;
let origin;
let api;

test.before(async () => {
  server = createServer({ maxFileSize: MAX_FILE_SIZE, readers: createReaders({ size: 2 }) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  api = browserApi();
});
test.after(() => new Promise((resolve) => {
  server.close(resolve);
  server.closeAllConnections();
}));

// As much of XMLHttpRequest as web-api.js uses, on top of fetch().
class Request extends EventTarget {
  upload = new EventTarget();
  headers = {};
  aborter = new AbortController();

  open(method, url) {
    Object.assign(this, { method, url });
  }

  setRequestHeader(name, value) {
    this.headers[name] = value;
  }

  abort() {
    this.aborter.abort();
  }

  async send(body) {
    try {
      const { method, headers } = this;
      const response = await fetch(this.url, { method, headers, body, signal: this.aborter.signal });
      this.status = response.status;
      this.response = await response.json().catch(() => null);
      this.dispatchEvent(new Event('load'));
    } catch {
      this.dispatchEvent(new Event(this.aborter.signal.aborted ? 'abort' : 'error'));
    }
  }
}

// The window.compareApi of a page that came from the server.
function browserApi() {
  const code = fs.readFileSync(path.join(__dirname, '../src/renderer/web-api.js'), 'utf8');
  const window = {};
  const document = { currentScript: { src: `${origin}/src/renderer/web-api.js` } };
  new Function('window', 'document', 'XMLHttpRequest', code)(window, document, Request);
  return window.compareApi;
}

const file = (name, bytes) => new File([bytes], name, { lastModified: LAST_MODIFIED });

// What the Windows app gets for the same file, less where it is on disk.
const inTheApp = (name, bytes, options = {}) =>
  parseFile({ name, bytes: new Uint8Array(bytes), lastModified: LAST_MODIFIED, ...options });

async function docx() {
  const zip = new JSZip();
  const types = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file('[Content_Types].xml', `<Types xmlns="${types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Grüße</w:t></w:r></w:p></w:body></w:document>');
  zip.file('docProps/core.xml', '<c xmlns:dcterms="t"><dcterms:created>2024-03-01T09:00:00Z</dcterms:created></c>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

function pdf() {
  const content = 'BT /F1 18 Tf 20 100 Td (Hello server) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  return Buffer.from(`%PDF-1.4\n${objects.map((object, i) => `${i + 1} 0 obj\n${object}\nendobj\n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF`);
}

function xlsx() {
  const workbook = XLSX.utils.book_new();
  const costs = XLSX.utils.aoa_to_sheet([['Item', 'Amount'], ['Rent', 1234.5], [], ['Tax', 0.3]]);
  costs['!cols'] = [{ wch: 30 }];
  XLSX.utils.book_append_sheet(workbook, costs, 'Costs');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['more']]), 'Second');
  workbook.Props = { Author: 'Ada', CreatedDate: new Date('2024-03-01T09:00:00Z') };
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

// Asks for a path as it is, where fetch() would tidy it up first.
const statusOf = (rawPath) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: server.address().port, path: rawPath }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
      .on('error', reject);
  });

test('the server hands out the page and every file it names', async () => {
  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  assert.equal(page.url, `${origin}/src/renderer/`);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);

  const html = await page.text();
  const named = [...html.matchAll(/<(?:script src|link rel="\w+" href)="([^"]+)"/g)].map(([, name]) => new URL(name, page.url));
  assert.ok(named.length > 15);
  const source = (name) => fs.readFileSync(path.join(__dirname, '../src/renderer', name), 'utf8');
  const [, worker] = /importScripts\(([^)]+)\)/.exec(source('diff-worker.js'));
  named.push(...[...worker.matchAll(/'([^']+)'/g)].map(([, name]) => new URL(name, page.url)));
  // The libraries doc-sources.js loads when they're needed.
  const build = `${origin}/node_modules/pdfjs-dist/legacy/build`;
  for (const [, name] of source('doc-sources.js').matchAll(/\$\{LIBS\}([\w./-]+\.js)/g)) named.push(`${origin}/node_modules/${name}`);
  for (const [, name] of source('doc-sources.js').matchAll(/\$\{PDFJS\}([\w./-]+)/g)) named.push(`${build}/${name}`);
  for (const url of named) {
    const response = await fetch(url);
    assert.equal(response.status, 200, `${url}`);
    if (/js$/.test(`${url}`)) assert.match(response.headers.get('content-type'), /^text\/javascript/);
    await response.arrayBuffer();
  }
});

test('nothing else on the server can be reached', async () => {
  for (const name of [
    '/package.json',
    '/server/server.js',
    '/src/main.js',
    '/src/renderer',
    '/node_modules/xlsx/package.json',
    '/src/renderer/../../package.json',
    '/src/renderer/..%2f..%2fpackage.json',
    '/../../../../etc/passwd',
    '/..%2f..%2f..%2f..%2fetc%2fpasswd',
    '/constructor',
    '/api/constructor',
  ]) {
    assert.equal(await statusOf(name), 404, name);
  }
});

test('files that did not change are not sent again', async () => {
  const first = await fetch(`${origin}/src/renderer/app.js`);
  await first.arrayBuffer();
  const etag = first.headers.get('etag');
  const again = await fetch(`${origin}/src/renderer/app.js`, { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 304);
});

test('the page learns the version', async () => {
  assert.equal(await api.getVersion(), version);
});

for (const [name, make, options] of [
  ['notes.txt', () => Buffer.from('Hello\r\nworld\r\n')],
  ['Grüße & more.docx', docx],
  ['paper.pdf', pdf],
  ['costs.xlsx', xlsx],
  ['cells.csv', () => Buffer.from('a;b\n1;2\n')],
  ['cells.csv', () => Buffer.from('a;b\n1;2\n'), { code: true }],
  ['cells.txt', () => Buffer.from('a\tb\n1\t2\n'), { table: true }],
]) {
  test(`${name} is read as in the Windows app${options ? ` with ${Object.keys(options)}` : ''}`, async () => {
    const bytes = await make();
    const { ok, ...result } = await api.parseFile(file(name, bytes), options);
    assert.equal(ok, true, result.error);
    const expected = await inTheApp(name, bytes, options);
    if (expected.source?.bytes) expected.source.bytes = new Uint8Array(expected.source.bytes);
    // Where cells are missing from a row, or rows from a sheet, only `null`
    // gets across.
    for (const look of expected.source?.looks ?? []) look.cells = Array.from(look.cells, (row) => row ?? null);
    for (const key of Object.keys(expected)) if (expected[key] === undefined) delete expected[key];
    assert.deepEqual(result, expected);
  });
}

test('the sheets of a workbook still share their styles', async () => {
  const { source } = await api.parseFile(file('costs.xlsx', xlsx()));
  assert.equal(source.looks.length, 2);
  assert.equal(source.looks[0].styles, source.looks[1].styles);
});

test('files that can not be read say why', async () => {
  const old = await api.parseFile(file('old.doc', 'x'));
  assert.equal(old.ok, false);
  // The page checks these by their checksum instead.
  assert.equal(old.code, 'UNSUPPORTED');
  assert.match(old.error, /\.doc files aren't supported/);

  const folder = { name: 'folder', size: 0, arrayBuffer: () => Promise.reject(new Error('NotFoundError')), slice: () => folder };
  assert.match((await api.parseFile(folder)).error, /Folders can't be compared/);
  assert.match((await api.hashFile(1, folder)).error, /Folders can't be compared/);
});

test('files over the limit are turned down, by the page and by the server', async () => {
  const bytes = new Uint8Array(MAX_FILE_SIZE + 1);
  assert.match((await api.parseFile(file('large.txt', bytes))).error, /too large. This server reads files of up to 1 MB/);
  // The answer has to get across although there's a lot more to come when
  // the server has seen enough: right away when the size is given, else once
  // it has counted that far.
  const given = new Uint8Array(16 * MAX_FILE_SIZE);
  const counted = () => {
    let left = 16;
    return new ReadableStream({
      pull(controller) {
        if (left-- > 0) controller.enqueue(new Uint8Array(MAX_FILE_SIZE));
        else controller.close();
      },
    });
  };
  for (const body of [given, counted()]) {
    const response = await fetch(`${origin}/api/parse-file?name=a.txt`, { method: 'POST', body, duplex: 'half' });
    assert.equal(response.status, 413);
    assert.match((await response.json()).error, /too large/);
  }
});

test('the answer waits for a browser that sends the whole file before it reads', async () => {
  const size = 16 * MAX_FILE_SIZE;
  const socket = net.connect(server.address().port, '127.0.0.1');
  // Not reading anything yet.
  socket.pause();
  const send = (data) => new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.write(data, (error) => (error ? reject(error) : resolve()));
  });
  await send(`POST /api/parse-file?name=a.txt HTTP/1.1\r\nHost: localhost\r\nContent-Length: ${size}\r\nConnection: close\r\n\r\n`);
  for (let sent = 0; sent < size; sent += MAX_FILE_SIZE / 4) await send(new Uint8Array(MAX_FILE_SIZE / 4));
  let answer = '';
  for await (const chunk of socket) answer += chunk;
  assert.match(answer, /^HTTP\/1\.1 413 /);
  assert.match(answer, /The file is too large/);
});

test('checksums are worked out for files over the limit too', async () => {
  const bytes = crypto.randomBytes(3 * MAX_FILE_SIZE);
  const { ok, ...result } = await api.hashFile(2, file('large.bin', bytes));
  assert.equal(ok, true);
  assert.deepEqual(result, await hashFile({ name: 'large.bin', bytes, lastModified: LAST_MODIFIED }));
});

test('a request can not have the server read its own files', async () => {
  const query = new URLSearchParams({ name: 'a.txt', filePath: __filename, path: __filename });
  const parsed = await (await fetch(`${origin}/api/parse-file?${query}`, { method: 'POST', body: 'sent' })).json();
  assert.equal(parsed.text, 'sent');
  const hashed = await (await fetch(`${origin}/api/hash-file?${query}`, { method: 'POST', body: 'sent' })).json();
  assert.equal(hashed.size, 4);
});

test('code is colored', async () => {
  const reply = await api.highlightCode('const a = 1;\n', { fileName: 'a.js' });
  assert.equal(reply.ok, true);
  assert.equal(reply.name, 'JavaScript');
  assert.match(reply.html, /hljs-keyword/);
  const invalid = await fetch(`${origin}/api/highlight-code`, { method: 'POST', body: '{' });
  assert.equal(invalid.status, 400);
});

test('more files than there are threads all get read', async () => {
  const texts = Array.from({ length: 12 }, (_, i) => `file ${i}`);
  const results = await Promise.all(texts.map((text) => api.parseFile(file('a.txt', text))));
  assert.deepEqual(results.map((result) => result.text), texts);
});

const job = (text) => ({ file: { name: 'a.txt', lastModified: 0, bytes: new TextEncoder().encode(text) } });
const answer = (json) => JSON.parse(Buffer.from(json).toString());

test('a file that takes too much memory fails alone', async (t) => {
  const readers = createReaders({ size: 1, resourceLimits: { maxOldGenerationSizeMb: 48 } });
  t.after(() => readers.close());
  const [large, small] = await Promise.all([readers.run(job('a '.repeat(12e6))), readers.run(job('fine'))]);
  assert.match(answer(large).error, /may be too large/);
  assert.equal(answer(small).text, 'fine');
});

test('a file that takes too long is given up on', async (t) => {
  const readers = createReaders({ size: 1, timeout: 1 });
  t.after(() => readers.close());
  assert.match(answer(await readers.run(job('slow'))).error, /took too long/);
});
