// Reads a file or colors code, in a thread of its own (see readers.js): the
// server's counterpart of src/parse-worker.js. Gets { file } or { code } and
// answers with the result as JSON, in bytes, so that even putting that
// together doesn't hold up the server.
const { parentPort } = require('node:worker_threads');
const { parseFile } = require('../src/parse-file');
const { highlightCode } = require('../src/highlight-code');
const { fileErrorMessage } = require('../src/file-error');
const { encodeFile } = require('./encode');

const toBytes = (result) => new TextEncoder().encode(JSON.stringify(result));

parentPort.on('message', async ({ file, code }) => {
  let bytes;
  try {
    bytes = toBytes({ ok: true, ...(code ? highlightCode(code) : encodeFile(await parseFile(file))) });
  } catch (error) {
    // Such as "Invalid string length".
    const tooLarge = error instanceof RangeError;
    bytes = toBytes({
      ok: false,
      error: tooLarge ? "The file couldn't be read. It may be too large." : fileErrorMessage(error),
      code: error.code,
    });
  }
  parentPort.postMessage(bytes, [bytes.buffer]);
});
