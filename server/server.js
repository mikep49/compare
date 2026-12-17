// The server version of Compare: serves the page to browsers and does for it
// what the main process does in the Windows app. Files are sent here to be
// read; they are kept in memory for that and never written to disk.
//
//   GET  /                     the page, where it is in the source (see below)
//   GET  /api/info             { version, maxFileSize }
//   POST /api/parse-file       a file's bytes, with ?name, lastModified, table
//                              and code as parse-file.js takes them
//   POST /api/highlight-code   { text, fileName, language }
//   POST /api/hash-file        a file's bytes, with ?name and lastModified
//   GET  /healthz              for Docker to see that it's up
//
// Set with PORT (8080), HOST (every address) and MAX_FILE_MB (200), the
// largest file to read. Checksums are worked out as the file comes in, for
// files of any size.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { finished } = require('node:stream/promises');
const { promisify } = require('node:util');
const zlib = require('node:zlib');
const { version } = require('../package.json');
const { fileErrorMessage } = require('../src/file-error');
const { hashFile } = require('../src/hash-file');
const { encodeDetails } = require('./encode');
const { createReaders } = require('./readers');

const gzip = promisify(zlib.gzip);

const ROOT = path.join(__dirname, '..');
const PAGE = 'src/renderer/';
// All that browsers can get. It's served under the same paths as it has
// here, so that the page finds its parts as it does in the Windows app, also
// behind a proxy that puts Compare in a folder of a site.
const SERVED = [
  'src/renderer',
  'src/code-languages.js',
  'src/table-text.js',
  'src/icon.png',
  'node_modules/diff/dist',
  'node_modules/jszip/dist',
  'node_modules/docx-preview/dist',
  'node_modules/pdfjs-dist/legacy/build',
  'node_modules/pdfjs-dist/cmaps',
  'node_modules/pdfjs-dist/standard_fonts',
  'node_modules/pdfjs-dist/wasm',
];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};
const COMPRESSED = new Set(['.html', '.css', '.js', '.mjs', '.json', '.wasm']);

const HEADERS = {
  // The page has a stricter one of its own. This one goes for its workers
  // too, of which pdf.js's uses WebAssembly for some kinds of pictures.
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

// Code to color, which the page doesn't limit itself: more than
// highlight-code.js colors, with room for the JSON around it.
const MAX_CODE_SIZE = 16 * 1024 * 1024;

// How long what's left of a request that was turned down is taken in for, in
// ms.
const DRAIN_TIME = 10 * 1000;

// An error to answer a request with, with its HTTP status.
const httpError = (status, message) => Object.assign(new Error(message), { status });

// The files browsers can get, by their path. Only these are ever served, so
// no path a browser asks for can lead anywhere else.
function listServed() {
  const served = new Map();
  const add = (name) => {
    const file = path.join(ROOT, name);
    const stat = fs.statSync(file);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(file)) add(`${name}/${entry}`);
    } else if (!name.endsWith('.map')) {
      const extension = path.extname(name);
      served.set(`/${name}`, {
        file,
        type: TYPES[extension] ?? 'application/octet-stream',
        compress: COMPRESSED.has(extension),
        etag: `W/"${version}-${stat.size}-${Math.round(stat.mtimeMs)}"`,
        // The file compressed, once someone has asked for it.
        gzipped: null,
      });
    }
  };
  for (const name of SERVED) add(name);
  served.set(`/${PAGE}`, served.get(`/${PAGE}index.html`));
  return served;
}

const takesGzip = (request) => /\bgzip\b/.test(request.headers['accept-encoding'] ?? '');

async function sendFile(request, response, entry) {
  response.setHeader('ETag', entry.etag);
  // Kept by browsers, but asked after each time, for when Compare is updated.
  response.setHeader('Cache-Control', 'no-cache');
  if (entry.compress) response.setHeader('Vary', 'Accept-Encoding');
  if (request.headers['if-none-match'] === entry.etag) {
    response.writeHead(304).end();
    return;
  }
  let body;
  if (entry.compress && takesGzip(request)) {
    entry.gzipped ??= fs.promises.readFile(entry.file).then((bytes) => gzip(bytes));
    body = await entry.gzipped;
    response.setHeader('Content-Encoding', 'gzip');
  } else {
    body = await fs.promises.readFile(entry.file);
  }
  response.writeHead(200, { 'Content-Type': entry.type, 'Content-Length': body.length });
  response.end(body);
}

// `json` is the text of it, as a string or bytes.
async function sendJson(request, response, status, json) {
  let body = Buffer.from(json);
  if (body.length > 1024 && takesGzip(request)) {
    body = await gzip(body, { level: 1 });
    response.setHeader('Content-Encoding', 'gzip');
  }
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    Vary: 'Accept-Encoding',
  });
  response.end(body);
}

const sizeText = (bytes) => `${Math.round(bytes / 1024 / 1024).toLocaleString('en')} MB`;

// The whole body of a request, as a Uint8Array of its own.
async function readBody(request, limit) {
  const tooLarge = () => httpError(413, `The file is too large. This server reads files of up to ${sizeText(limit)}.`);
  if (Number(request.headers['content-length']) > limit) throw tooLarge();
  const chunks = [];
  let size = 0;
  // Giving up on it must not end the connection, which the answer needs.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw tooLarge();
    chunks.push(chunk);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.length;
  }
  return body;
}

// Takes in and drops what's left of a request. Closing the connection while
// the browser is still sending would lose the answer along with it.
async function drain(request) {
  if (request.complete) return;
  await finished(request.resume(), { signal: AbortSignal.timeout(DRAIN_TIME) }).catch(() => {});
}

// `readers` and `maxFileSize` are for the tests to set.
function createServer({ maxFileSize = 200 * 1024 * 1024, readers = createReaders() } = {}) {
  const served = listServed();

  // A file as hash-file.js and parse-file.js take them. It never gets a
  // `filePath`: that would have them read it from the server's disk.
  const fileFrom = (query) => ({
    name: query.get('name') || 'file',
    lastModified: Number(query.get('lastModified')) || 0,
  });

  const api = {
    async 'parse-file'(request, query) {
      const file = { ...fileFrom(query), table: query.get('table') === 'true', code: query.get('code') === 'true' };
      return readers.run({ file: { ...file, bytes: await readBody(request, maxFileSize) } });
    },
    async 'highlight-code'(request) {
      const body = await readBody(request, MAX_CODE_SIZE);
      let code;
      try {
        code = JSON.parse(Buffer.from(body).toString());
      } catch {
        // Turned down below.
      }
      if (typeof code?.text !== 'string') throw httpError(400, "The request isn't valid.");
      const { text, fileName, language } = code;
      return readers.run({ code: { text, fileName: String(fileName ?? ''), language: language ? String(language) : null } });
    },
    async 'hash-file'(request, query) {
      const size = Number(request.headers['content-length']) || 0;
      const result = await hashFile({ ...fileFrom(query), stream: request, size });
      return JSON.stringify({ ok: true, ...result, details: encodeDetails(result.details) });
    },
  };

  async function handle(request, response) {
    for (const [name, value] of Object.entries(HEADERS)) response.setHeader(name, value);
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      throw httpError(400, "The request isn't valid.");
    }
    const { pathname, searchParams } = url;
    const name = pathname.startsWith('/api/') ? pathname.slice('/api/'.length) : '';

    if (Object.hasOwn(api, name)) {
      if (request.method !== 'POST') throw httpError(405, 'Only POST is allowed here.');
      await sendJson(request, response, 200, await api[name](request, searchParams));
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') throw httpError(405, 'Only GET is allowed here.');
    if (pathname === '/') {
      // Relative, so that it also works in a folder of a site.
      response.writeHead(302, { Location: PAGE, 'Cache-Control': 'no-cache' }).end();
    } else if (pathname === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
    } else if (name === 'info') {
      await sendJson(request, response, 200, JSON.stringify({ version, maxFileSize }));
    } else if (served.has(pathname)) {
      await sendFile(request, response, served.get(pathname));
    } else {
      throw httpError(404, 'Not found.');
    }
  }

  const server = http.createServer((request, response) => {
    handle(request, response).catch(async (error) => {
      // The browser went away, or had part of an answer already.
      if (response.destroyed || response.headersSent) {
        response.destroy();
        return;
      }
      if (!error.status) console.error(error);
      await drain(request);
      // There's too much of it to wait for.
      if (!request.complete) response.setHeader('Connection', 'close');
      const message = error.status ? error.message : fileErrorMessage(error);
      await sendJson(request, response, error.status ?? 500, JSON.stringify({ ok: false, error: message }));
    });
  });
  // Node gives a request five minutes to come in, which isn't enough for a
  // large file over a slow connection. One that stops coming in still ends.
  server.requestTimeout = 0;
  server.setTimeout(5 * 60 * 1000);
  server.on('close', () => readers.close());
  return server;
}

function start() {
  const { PORT = '8080', HOST, MAX_FILE_MB = '200' } = process.env;
  const maxFileSize = Number(MAX_FILE_MB) * 1024 * 1024;
  if (!(maxFileSize > 0)) {
    console.error(`MAX_FILE_MB has to be a number above 0, not "${MAX_FILE_MB}".`);
    process.exit(1);
  }
  const server = createServer({ maxFileSize });
  server.on('error', (error) => {
    console.error(`Compare couldn't start: ${error.message}`);
    process.exit(1);
  });
  server.listen(Number(PORT), HOST, () => console.log(`Compare ${version} is listening on port ${server.address().port}.`));
  // Docker stops a container with SIGTERM, which a container's first process
  // has to act on by itself.
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      server.close(() => process.exit(0));
      // What's still under way gets a moment to finish.
      setTimeout(() => process.exit(0), 5000).unref();
    });
  }
}

if (require.main === module) start();

module.exports = { createServer };
