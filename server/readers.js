// The background threads that read files and color code (see read-worker.js):
// a few, so that one person's large workbook doesn't hold up everyone else.
// They're started when needed and stopped again once they have been idle, as
// a large file leaves a lot of memory behind.

const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const failure = (error) => JSON.stringify({ ok: false, error });

// `timeout` is how long a job may take and `idle` how long a thread without
// one stays, in ms. `resourceLimits` are those of worker_threads.
function createReaders({
  size = Math.min(4, Math.max(1, os.availableParallelism() - 1)),
  timeout = 2 * 60 * 1000,
  idle = 60 * 1000,
  resourceLimits,
} = {}) {
  // { worker, job, timer }, with the job being done, if any.
  const readers = new Set();
  // Jobs waiting for a thread.
  const queue = [];

  function startReader() {
    const reader = { worker: new Worker(path.join(__dirname, 'read-worker.js'), { resourceLimits }), job: null, timer: null };
    readers.add(reader);
    // Gives the answer to the job being done, and takes up the next.
    const finish = (json) => {
      clearTimeout(reader.timer);
      reader.job?.resolve(json);
      reader.job = null;
    };
    // A thread that failed, say out of memory on a huge file, is replaced
    // by a new one for the next job.
    const stop = (error) => {
      if (!readers.delete(reader)) return;
      finish(failure(error));
      reader.worker.terminate();
      next();
    };
    reader.stop = stop;
    reader.worker.on('message', (json) => {
      finish(json);
      reader.timer = setTimeout(stop, idle);
      reader.timer.unref();
      next();
    });
    reader.worker.on('error', () => stop("The file couldn't be read. It may be too large."));
    reader.worker.on('exit', () => stop("The file couldn't be read. It may be too large."));
    return reader;
  }

  function next() {
    if (queue.length === 0) return;
    const free = [...readers].find((reader) => !reader.job) ?? (readers.size < size ? startReader() : null);
    if (!free) return;
    free.job = queue.shift();
    clearTimeout(free.timer);
    free.timer = setTimeout(() => free.stop('Reading the file took too long, so the server gave up on it.'), timeout);
    const { job } = free.job;
    // The bytes of a file are handed over rather than copied.
    free.worker.postMessage(job, job.file ? [job.file.bytes.buffer] : []);
  }

  return {
    // `job` is { file } or { code }; see read-worker.js. Returns the result
    // as JSON, which says so when it failed.
    run: (job) =>
      new Promise((resolve) => {
        queue.push({ job, resolve });
        next();
      }),
    close() {
      for (const { resolve } of queue.splice(0)) resolve(failure('The server is stopping.'));
      for (const reader of readers) reader.stop('The server is stopping.');
    },
  };
}

module.exports = { createReaders };
