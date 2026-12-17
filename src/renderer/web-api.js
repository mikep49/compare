// What preload.js does in the Windows app, for browsers: gives the page its
// window.compareApi, here on top of the server in server/server.js. In the
// app it's there already and this does nothing.
(() => {
  if (window.compareApi) return;

  // Found from where this script is, for when Compare is in a folder of a
  // site.
  const API = new URL('../../api/', document.currentScript.src);
  const UNREACHABLE = "The server couldn't be reached. Check your connection, or reload the page, and try again.";
  const UNREADABLE = "It couldn't be read. Folders can't be compared, only files.";

  const failure = (error) => ({ ok: false, error });

  // Why there's no answer that makes sense, by the HTTP status. Such ones
  // come from a proxy in front of the server.
  function statusError(status) {
    if (status === 413) return 'The file is too large for the server, or for a proxy in front of it.';
    if (status === 401 || status === 403) return "The server didn't allow it. Reload the page and try again.";
    return `The server couldn't do it (HTTP ${status}). Try again in a moment.`;
  }

  // Sends `body` to the server and returns its answer, which is always an
  // { ok } one. XMLHttpRequest, unlike fetch(), tells how far it has got.
  // `onStart` gets the request, to be able to call it off.
  function post(name, query, body, { onStart, onProgress } = {}) {
    return new Promise((resolve) => {
      const url = new URL(name, API);
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
      const request = new XMLHttpRequest();
      request.open('POST', url);
      request.setRequestHeader('Content-Type', typeof body === 'string' ? 'application/json' : 'application/octet-stream');
      request.responseType = 'json';
      if (onProgress) request.upload.addEventListener('progress', (event) => onProgress(event.loaded, event.total));
      request.addEventListener('load', () => resolve(request.response ?? failure(statusError(request.status))));
      request.addEventListener('error', () => resolve(failure(UNREACHABLE)));
      request.addEventListener('abort', () => resolve(failure('It was called off.')));
      onStart?.(request);
      request.send(body);
    });
  }

  // { version, maxFileSize }, asked for once.
  let info = null;
  function serverInfo() {
    info ??= fetch(new URL('info', API)).then((response) => {
      if (!response.ok) throw new Error(statusError(response.status));
      return response.json();
    });
    info.catch(() => {
      info = null;
    });
    return info;
  }

  // Turn back what server/encode.js did.

  const decodeDetails = (details) =>
    details.map(({ title, items }) => ({
      title,
      items: items.map(({ label, value, date }) => ({ label, value: date === undefined ? value : new Date(date) })),
    }));

  const decodeLooks = ({ styles, looks }) =>
    looks.map((look) => ({
      ...look,
      styles: styles[look.styles],
      cells: look.cells.map((row) => row && Uint16Array.from(row)),
    }));

  // The bytes of Word files and PDFs, for the document view, are the ones
  // the browser has.
  function decodeFile(result, bytes) {
    const { source } = result;
    if (source?.looks) result.source = { kind: source.kind, looks: decodeLooks(source) };
    else if (source) result.source = { kind: source.kind, bytes };
    return { ...result, details: decodeDetails(result.details) };
  }

  async function parseFile(file, { table = false, code = false } = {}) {
    // Without an answer, reading the file will tell what's wrong.
    const { maxFileSize = Infinity } = await serverInfo().catch(() => ({}));
    if (file.size > maxFileSize) {
      const megabytes = Math.round(maxFileSize / 1024 / 1024).toLocaleString();
      return failure(`The file is too large. This server reads files of up to ${megabytes} MB.`);
    }
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      return failure(UNREADABLE);
    }
    const result = await post('parse-file', { name: file.name, lastModified: file.lastModified, table, code }, bytes);
    return result.ok ? decodeFile(result, bytes) : result;
  }

  // Files being sent for their checksums, by the id the page gave them.
  const hashJobs = new Map();

  async function hashFile(id, file, onProgress) {
    hashJobs.set(id, null);
    try {
      // Sending a folder fails as if the server couldn't be reached.
      await file.slice(0, 1).arrayBuffer();
    } catch {
      hashJobs.delete(id);
      return failure(UNREADABLE);
    }
    // Called off already.
    if (!hashJobs.has(id)) return failure('It was called off.');
    const result = await post('hash-file', { name: file.name, lastModified: file.lastModified }, file, {
      onStart: (request) => hashJobs.set(id, request),
      onProgress,
    });
    hashJobs.delete(id);
    return result.ok ? { ...result, details: decodeDetails(result.details) } : result;
  }

  function cancelHash(id) {
    const request = hashJobs.get(id);
    hashJobs.delete(id);
    request?.abort();
  }

  // Browsers only have a clipboard for pages that come over HTTPS, which a
  // server at home often doesn't have. The old way works everywhere.
  function copyTheOldWay(text) {
    const focused = document.activeElement;
    const area = document.createElement('textarea');
    area.value = text;
    area.className = 'copy-area';
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    focused?.focus();
  }

  function copyText(text) {
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => copyTheOldWay(text));
    else copyTheOldWay(text);
  }

  // Exports go where the browser puts downloads.
  async function saveFile({ name, content }) {
    const filePath = String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 180);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([content]));
    link.download = filePath;
    link.click();
    // Once the download has surely started.
    setTimeout(() => URL.revokeObjectURL(link.href), 60 * 1000);
    return { ok: true, filePath };
  }

  window.compareApi = {
    // Tells the page that it's in a browser, where zooming, the window and
    // updates aren't up to it.
    isWeb: true,
    hasMaterial: false,
    parseFile,
    highlightCode: (text, { fileName = '', language = null } = {}) =>
      post('highlight-code', {}, JSON.stringify({ text, fileName, language })),
    hashFile,
    cancelHash,
    copyText,
    saveFile,
    getVersion: () => serverInfo().then(({ version }) => version),
    setTheme() {},
  };
})();
