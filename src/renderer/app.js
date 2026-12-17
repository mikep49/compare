const $ = (selector) => document.querySelector(selector);

// Whether the page is in a browser, with Compare on a server, rather than in
// the Windows app; see web-api.js.
const { isWeb = false } = window.compareApi;

const compareBtn = $('#compare-btn');
const compareLabel = $('#compare-label');
const compareIcon = $('#compare-icon');
const findBtn = $('#find-btn');
const exportBtn = $('#export-btn');
const exportMenu = $('#export-menu');
const findBar = $('#find-bar');
const findInput = $('#find-input');
const findCount = $('#find-count');
const messageEl = $('#message');
const messageBtn = $('#message-action');
const optCase = $('#opt-case');
const optSpace = $('#opt-space');
const optOnly = $('#opt-only');
const optOnlySwitch = $('#opt-only-switch');
const optionsBtn = $('#options-btn');
const optionsMenu = $('#options-menu');
const viewSwitch = $('#view-switch');
const viewButtons = [...viewSwitch.querySelectorAll('button')];
const themeSwitch = $('#theme-switch');
const themeButtons = [...themeSwitch.querySelectorAll('button')];
const sidebarItems = [...document.querySelectorAll('.sidebar-item[data-kind]')];
const sidebarToggle = $('#sidebar-toggle');
// The controls for comparing texts and tables; files have no use for them.
const compareControls = [compareBtn, $('#swap-btn'), optionsBtn, optionsMenu];

const SIDES = ['left', 'right'];
// Unchanged lines kept around each change when only the differences are on
// show.
const CONTEXT = 3;
// The checksums of the files workspace, by the names they are shown with.
const CHECKSUMS = { md5: 'MD5', sha1: 'SHA-1', sha256: 'SHA-256', sha512: 'SHA-512' };
// Which checksum a number of hex digits is.
const CHECKSUM_LENGTHS = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' };
// Files Explorer hands over that belong with the spreadsheets.
const SHEET_FILE = /\.(xlsx|xlsm|xlsb|xls|ods|fods|csv|tsv|tab)$/i;

// What sets the workspaces apart. Documents are compared as text, line by
// line; spreadsheets as tables, cell by cell; code line by line as GitHub
// does; files of any kind by their checksums.
const KINDS = {
  docs: {
    label: 'Documents',
    icon: '#i-file',
    paste: { left: 'Paste the original text', right: 'Paste the changed text' },
    drop: 'or drop a file here — text, Word or PDF',
    edit: 'Edit texts',
    // The two ways to show compared documents, and the value each is
    // remembered by under `key`.
    views: {
      key: 'view',
      plain: { value: 'text', label: 'Text', icon: '#i-lines', title: 'Text: the lines of both, side by side' },
      look: {
        value: 'document',
        label: 'Document',
        icon: '#i-page',
        title: 'Document: the files as they look, pages and all',
        missing: 'Document: open a Word file or PDF to see it as it looks',
        fade: "Differences only: fades the lines that didn't change",
      },
    },
  },
  sheets: {
    label: 'Spreadsheets',
    icon: '#i-table',
    paste: { left: 'Paste the original cells', right: 'Paste the changed cells' },
    drop: 'or drop a file here — Excel, OpenDocument or CSV',
    edit: 'Edit tables',
    views: {
      key: 'sheetView',
      plain: { value: 'table', label: 'Table', icon: '#i-rows', title: 'Table: the rows of both lined up, side by side' },
      look: {
        value: 'sheet',
        label: 'Sheet',
        icon: '#i-table',
        title: 'Sheet: the spreadsheets as they look, formatting and all',
        missing: 'Sheet: open an Excel or OpenDocument spreadsheet to see it as it looks',
        fade: "Differences only: fades the rows that didn't change",
      },
    },
  },
  code: {
    label: 'Code',
    icon: '#i-code',
    paste: { left: 'Paste the original code', right: 'Paste the changed code' },
    drop: 'or drop a file here — any source code or text file',
    edit: 'Edit code',
    // Both views always apply: the code side by side, or in one column.
    views: {
      key: 'codeView',
      plain: { value: 'split', label: 'Split', icon: '#i-compare', title: 'Split: the two versions side by side' },
      look: {
        value: 'unified',
        label: 'Unified',
        icon: '#i-unified',
        title: 'Unified: the changes in one column, removed lines above added ones',
      },
    },
  },
  files: {
    label: 'Files',
    titles: { left: 'File A', right: 'File B' },
    hint: { left: 'Drop the first file here', right: 'Drop the second file here' },
    drop: 'or use Open file — any kind of file. One is enough to check it against a published checksum.',
  },
};

const MESSAGE_ICONS = { error: '#i-alert', info: '#i-info', success: '#i-check' };
// How long a message stays, unless it is an error: those stay until they
// are dismissed.
const MESSAGE_TIME = 6000;
let messageTimer = null;
// The time the message on show has left, or null when it stays; and when
// that time is up, while it runs. It stands still while the pointer is on
// the message or the focus in it.
let messageLeft = null;
let messageDue = 0;
// Where the focus was before it went to the message, to go back to when
// the message goes.
let messageReturn = null;
// What the button of the message on show does, if it has one.
let messageAction = null;
// Tells whether the side the message on show stands in for is back in
// sight; see showFileMessage().
let messageStandsIn = null;

// Texts longer than this, both sides together, are compared away from the
// page, which shows that it's being done.
const LONG_TEXT = 50000;
// The lines of the text comparison come in chunks of this many; chunks out
// of sight aren't laid out, which keeps long texts quick.
const CHUNK_ROWS = 100;
// How tall a line and a gap are, for the room a chunk takes before it has
// been laid out.
const CHUNK_LINE = 21;
const GAP_HEIGHT = 24;

// How compared documents and spreadsheets are shown: as lines of text or a
// table ('plain'), or as they look ('look') when there's a Word file, PDF or
// workbook to show. Code is split side by side ('plain') or unified in one
// column ('look'). Remembered from one start to the next.
const preferredView = { docs: 'plain', sheets: 'plain', code: 'plain' };
for (const kind of Object.keys(preferredView)) {
  try {
    const { key, look } = KINDS[kind].views;
    if (localStorage.getItem(key) === look.value) preferredView[kind] = 'look';
  } catch {
    // No storage: start with the text or the table.
  }
}

function hideMessage() {
  clearTimeout(messageTimer);
  messageTimer = null;
  messageLeft = null;
  if (messageEl.contains(document.activeElement)) messageReturn?.focus();
  messageReturn = null;
  messageEl.hidden = true;
  messageAction = null;
  messageStandsIn = null;
}

// Runs the time of the message on show, unless it stays or is held.
function runMessageTimer() {
  clearTimeout(messageTimer);
  messageTimer = null;
  if (messageLeft === null || messageEl.hidden || messageEl.matches(':hover, :focus-within')) return;
  messageDue = Date.now() + messageLeft;
  messageTimer = setTimeout(hideMessage, messageLeft);
}

function holdMessage() {
  if (messageTimer === null) return;
  clearTimeout(messageTimer);
  messageTimer = null;
  // Once let go, it stays a moment longer to be read.
  messageLeft = Math.max(messageDue - Date.now(), 2000);
}

// `kind` is error, info or success. Errors stay until dismissed; the others
// go after `duration` ms. With an `action`, { label, run }, the message has
// a button that does it.
function showMessage(text, kind = 'error', duration = kind === 'error' ? null : MESSAGE_TIME, action = null) {
  messageEl.querySelector('span').textContent = text;
  messageEl.querySelector('use').setAttribute('href', MESSAGE_ICONS[kind]);
  messageEl.dataset.kind = kind;
  messageEl.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  messageAction = action;
  messageStandsIn = null;
  messageBtn.hidden = !action;
  messageBtn.textContent = action ? action.label : '';
  messageEl.hidden = false;
  messageLeft = duration;
  runMessageTimer();
}

// A side says itself why a file couldn't be opened there. The message says
// it only while the side is out of sight, as `sideInSight` tells, and goes
// once the side is back: in a small window it would cover the side's
// buttons.
function showFileMessage(text, sideInSight) {
  if (sideInSight()) return;
  showMessage(text);
  messageStandsIn = sideInSight;
}

// Puts away the message of showFileMessage() once its side is in sight.
function settleFileMessage() {
  if (messageStandsIn?.()) hideMessage();
}

function runMessageAction() {
  const action = messageAction;
  hideMessage();
  action.run();
}

messageBtn.addEventListener('click', runMessageAction);
$('#message-close').addEventListener('click', hideMessage);
messageEl.addEventListener('mouseenter', holdMessage);
messageEl.addEventListener('mouseleave', runMessageTimer);
messageEl.addEventListener('focusin', (event) => {
  if (!messageEl.contains(event.relatedTarget)) messageReturn = event.relatedTarget;
  holdMessage();
});
messageEl.addEventListener('focusout', (event) => {
  // Once the focus has gone where it's going.
  if (!messageEl.contains(event.relatedTarget)) setTimeout(runMessageTimer);
});
messageEl.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  hideMessage();
});

const fileName = (filePath) => filePath.split(/[\\/]/).pop();
const stem = (name) => name.replace(/\.[^.]+$/, '');

function formatValue(value) {
  if (value instanceof Date) return value.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  if (typeof value === 'number') return value.toLocaleString();
  return value;
}

function copyButton(text, what) {
  const button = document.createElement('button');
  button.className = 'btn ghost icon-btn copy-btn';
  button.title = `Copy ${what}`;
  button.setAttribute('aria-label', `Copy ${what}`);
  button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-copy" /></svg>';
  button.addEventListener('click', () => {
    window.compareApi.copyText(text);
    showMessage(`${what} copied`, 'success', 2000);
  });
  return button;
}

// Items with `copy` set get a button that copies their value.
function renderDetails(container, details) {
  container.replaceChildren(
    ...details.map((group) => {
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = group.title;
      const list = document.createElement('dl');
      for (const { label, value, copy } of group.items) {
        const term = document.createElement('dt');
        term.textContent = label;
        const description = document.createElement('dd');
        if (copy) {
          const text = document.createElement('span');
          text.textContent = formatValue(value);
          description.classList.add('copyable');
          description.append(text, copyButton(value, label));
        } else {
          description.textContent = formatValue(value);
        }
        list.append(term, description);
      }
      section.append(heading, list);
      return section;
    })
  );
}

// Radio groups and tab lists (the theme, the view and the sheet on show)
// are one stop for Tab: the button picked, or else the first that can be
// used. Arrow keys, Home and End go from button to button, skipping the
// disabled ones, and pick the one they land on, as a click does.

const isPicked = (button) => button.getAttribute('aria-checked') === 'true' || button.getAttribute('aria-selected') === 'true';

// After the pick changed.
function setTabStop(buttons) {
  const usable = buttons.filter((button) => !button.disabled);
  const stop = usable.find(isPicked) ?? usable[0];
  for (const button of buttons) button.tabIndex = button === stop ? 0 : -1;
}

function arrowKeys(group) {
  group.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const buttons = [...group.querySelectorAll('button')].filter((button) => !button.disabled);
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    let next;
    if (['ArrowRight', 'ArrowDown'].includes(event.key)) next = (index + 1) % buttons.length;
    else if (['ArrowLeft', 'ArrowUp'].includes(event.key)) next = (index + buttons.length - 1) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else return;
    event.preventDefault();
    buttons[next].click();
    buttons[next].focus();
  });
}

// Tab stops this many characters apart line up the columns of cells written
// as text, apart from the odd long cell.
function tabStop(text) {
  const lengths = text
    .split('\n', 200)
    .flatMap((line) => line.split('\t').map((cell) => cell.length))
    .sort((a, b) => a - b);
  const typical = lengths[Math.floor(lengths.length * 0.9)] ?? 0;
  return Math.min(Math.max(typical + 2, 8), 28);
}

// A side of a row of the text comparison. A side without a line is hatched
// where the other side's line is missing from it, and left empty where it
// only has fewer blank lines (`spacing`).
function buildCell(side, sideClass, spacing) {
  const num = document.createElement('div');
  const cell = document.createElement('div');
  num.className = `num ${sideClass}`;
  cell.className = `cell ${sideClass}`;
  if (!side) {
    if (!spacing) {
      num.classList.add('filler');
      cell.classList.add('filler');
    }
    return [num, cell];
  }
  num.textContent = side.num;
  for (const segment of side.segments) {
    if (segment.changed) {
      const span = document.createElement('span');
      span.className = 'hl';
      span.textContent = segment.text;
      cell.append(span);
    } else {
      cell.append(segment.text);
    }
  }
  return [num, cell];
}

// An empty row above the first or below the last line; the centre divider
// carries on through it.
function spacerRow(className) {
  const row = document.createElement('div');
  row.className = `row ${className}`;
  for (const cellClass of ['num l', 'cell l', 'num r', 'cell r']) {
    const cell = document.createElement('div');
    cell.className = cellClass;
    row.append(cell);
  }
  return row;
}

const plural = (count, unit) => `${count.toLocaleString()} ${count === 1 ? unit : `${unit}s`}`;

const differingRows = (diff) => diff.stats.changed + diff.stats.removed + diff.stats.added;
const differingColumns = (diff) => diff.columnStats.removed + diff.columnStats.added;
// A sheet without a counterpart differs even when it is empty.
const differs = (diff) => !diff.left || !diff.right || differingRows(diff) + differingColumns(diff) > 0;

function columnSummary({ removed, added }) {
  const parts = [removed > 0 && `${plural(removed, 'column')} removed`, added > 0 && `${plural(added, 'column')} added`];
  return parts.filter(Boolean).join(', ');
}

// Every workspace starts out as a copy of the template.
function mountWorkspace(kind) {
  const root = $('#workspace').content.firstElementChild.cloneNode(true);
  root.dataset.kind = kind;
  root.setAttribute('aria-label', KINDS[kind].label);
  messageEl.before(root);
  return root;
}

// Open file and Clear in the head of one side. Returns what Open file does:
// asks for a file to open there.
function wireHead(head, side, clear) {
  const fileInput = head.querySelector('input[type="file"]');
  const chooseFile = () => fileInput.click();
  head.querySelector('.open-btn').addEventListener('click', chooseFile);
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    fileInput.value = '';
    if (file) loadFile(side, file);
  });
  head.querySelector('.clear-btn').addEventListener('click', clear);
  return chooseFile;
}

// What a side shows when a file couldn't be opened there: why, a button to
// choose another file and one that puts the message away, after which the
// focus goes to `dismissFocus`. The message stays until then, or until
// something else is opened there.
function paneError(el, chooseFile, dismissFocus) {
  const hide = () => {
    el.hidden = true;
  };
  el.querySelector('.choose-btn').addEventListener('click', chooseFile);
  el.querySelector('.dismiss-btn').addEventListener('click', () => {
    hide();
    dismissFocus.focus();
  });
  return {
    show(title, text) {
      el.querySelector('.pane-error-title').textContent = title;
      el.querySelector('.pane-error-text').textContent = text;
      el.hidden = false;
    },
    hide,
  };
}

// A workspace holds one comparison: its two sides, their files and, while
// comparing, the result. Every kind of comparison has its own, so switching
// between them loses nothing.
function createWorkspace(kind) {
  const config = KINDS[kind];
  const root = mountWorkspace(kind);

  const find = (selector) => root.querySelector(selector);
  const editView = find('.edit-view');
  const diffView = find('.diff-view');
  const tableEl = find('.table-view');
  const sheetTabs = find('.sheet-tabs');
  const diffNote = find('.diff-note');
  const busyEl = find('.diff-busy');
  const navigatorEl = find('.navigator');
  const positionEl = find('.position');
  const statsEl = find('.stats');
  const docEl = find('.doc-view');
  const codeEl = find('.code-view');
  // Spreadsheets are shown as tables, code as GitHub shows it, documents
  // as lines of text.
  const tableView = kind === 'sheets' ? createTableView(tableEl) : null;
  const codeView = kind === 'code' ? createCodeView(codeEl, { onRender: () => refreshFind() }) : null;
  // Both can also be shown as they look: documents pages and all,
  // spreadsheets formatting and all.
  let lookView = null;
  if (kind === 'docs') lookView = createDocView(docEl, { onFindChange: () => renderFindCount() });
  else if (kind === 'sheets') lookView = createSheetView(docEl);

  let comparing = false;
  // Whether the files are on show as they look, and the comparison (texts
  // or pair of sheets) they were last shown for.
  let showingLook = false;
  let lookShownFor = null;
  // The option switches the comparison on show was made with.
  let comparedWith = '';
  let comparedOptions = {};
  // Set when the texts changed while the workspace was out of sight.
  let stale = false;
  // Runs of differing rows, for previous/next navigation: how many there are
  // and which one is current.
  let blockCount = 0;
  let currentBlock = -1;
  // First row of each run in the text diff, and where among the rows it is.
  let blocks = [];
  let blockStarts = [];
  // The rows of the text diff, in step with those of `textResult`.
  let rowEls = [];
  const differ = createDiffer();
  let comparisonBusy = false;
  // Numbers the comparisons, so that one that was called off or
  // overtaken is dropped when it comes back from the worker.
  let compareJob = 0;
  // The text comparison on show, as DiffEngine.compare() returned it, or
  // the code comparison, as CodeDiff.compare() did.
  let textResult = null;
  let codeResult = null;
  // One comparison per pair of sheets.
  let sheetDiffs = [];
  let activeSheet = 0;
  // Find in the text diff: what is looked for, the text ranges that have it
  // and the one gone to last.
  let findQuery = '';
  let findRanges = [];
  let findIndex = -1;

  const panes = {};
  for (const side of SIDES) {
    const head = find(`.pane-head[data-side="${side}"]`);
    const body = find(`.pane-body[data-side="${side}"]`);
    const pane = {
      textarea: body.querySelector('textarea'),
      loadingEl: body.querySelector('.pane-loading'),
      nameEl: head.querySelector('.pane-name'),
      infoBtn: head.querySelector('.info-btn'),
      detailsEl: head.querySelector('.details'),
      // { name, details, sheets, source } while the text is an unedited
      // loaded file; only spreadsheets have sheets, and only Word files and
      // PDFs a source.
      file: null,
      // The file being opened, by the number loadFile() gave it.
      loading: 0,
      // What brings back the text that Clear took away, while that's on
      // offer.
      undo: null,
    };
    panes[side] = pane;

    pane.textarea.setAttribute('aria-label', config.paste[side]);
    pane.textarea.classList.toggle('table-text', kind === 'sheets');
    pane.textarea.classList.toggle('code-text', kind === 'code');
    body.querySelector('.empty-hint use').setAttribute('href', config.icon);
    body.querySelector('.empty-hint strong').textContent = config.paste[side];
    body.querySelector('.empty-hint span').textContent = config.drop;

    // The details open under their own info button.
    const anchor = `--info-${kind}-${side}`;
    pane.infoBtn.style.anchorName = anchor;
    pane.detailsEl.style.positionAnchor = anchor;
    pane.infoBtn.popoverTargetElement = pane.detailsEl;

    const chooseFile = wireHead(head, side, () => clearSide(side));
    pane.error = paneError(body.querySelector('.pane-error'), chooseFile, pane.textarea);
    // Text typed or pasted over a loaded file is no longer that file.
    pane.textarea.addEventListener('input', () => {
      forgetCleared(side);
      if (pane.file) setFile(side, null);
      alignColumns(side);
    });
  }

  function setFile(side, file) {
    const pane = panes[side];
    pane.file = file;
    pane.nameEl.textContent = file ? file.name : '';
    pane.nameEl.title = file ? file.name : '';
    pane.infoBtn.hidden = !file;
    pane.detailsEl.hidePopover();
    renderDetails(pane.detailsEl, file ? file.details : []);
  }

  // Shows that file number `load` is being opened on one side, or with
  // `name` null that it's done. A later file takes over from an earlier one.
  function setLoading(side, name, load) {
    const pane = panes[side];
    if (name === null && pane.loading !== load) return;
    // A new file takes over from one that couldn't be opened.
    if (name !== null) pane.error.hide();
    pane.loading = name === null ? 0 : load;
    pane.loadingEl.hidden = name === null;
    pane.loadingEl.querySelector('.loading-text').textContent = name === null ? '' : `Opening ${name}…`;
  }

  // Lines up the columns of the cells in a spreadsheet's editor.
  function alignColumns(side) {
    const { textarea } = panes[side];
    if (tableView) textarea.style.tabSize = tabStop(textarea.value);
  }

  // Redoes the comparison after its texts changed. Out of sight that has to
  // wait: the views can only lay themselves out while they are on show.
  function refresh() {
    if (!comparing) return;
    if (root.hidden) stale = true;
    else runCompare();
  }

  // A side that has something new can't have its cleared text back.
  function forgetCleared(side) {
    const pane = panes[side];
    if (pane.undo && messageAction === pane.undo) hideMessage();
    pane.undo = null;
  }

  // Empties a side. For a few seconds the message offers to undo that, as
  // does Ctrl+Z.
  function clearSide(side) {
    const pane = panes[side];
    const text = pane.textarea.value;
    const { file } = pane;
    setText(side, '', null);
    if (text === '') return;
    pane.undo = { label: 'Undo', run: () => setText(side, text, file) };
    const what = file ? file.name : side === 'left' ? 'the original' : 'the changed version';
    showMessage(`Cleared ${what}`, 'info', 8000, pane.undo);
  }

  // Shows on one side that file `name` couldn't be opened, and why. While
  // the side has text, that stays in sight under the message: it is still
  // what gets compared.
  function showFileError(side, name, error) {
    panes[side].error.show(`Couldn't open ${name}`, error);
  }

  // Whether the sides, and what they say about files that couldn't be
  // opened, are in sight: not while comparing, nor while another workspace
  // is on show.
  const sidesInSight = () => !comparing && !root.hidden;

  function setText(side, text, file) {
    forgetCleared(side);
    panes[side].error.hide();
    panes[side].textarea.value = text;
    setFile(side, file);
    alignColumns(side);
    refresh();
    // A Word file or PDF may have come or gone, and with it the document view.
    renderTopbar();
  }

  // Whether either side holds a Word file, PDF or workbook, which can be
  // shown as it looks.
  const hasDocument = () => SIDES.some((side) => Boolean(panes[side].file?.source));
  // Whether the second of the two views can be picked: code can always be
  // unified, the rest takes a file to show as it looks.
  const canShowLook = () => Boolean(codeView) || hasDocument();

  // What the document view shows on each side: the Word file or PDF opened
  // there, or else the text, on a page of its own.
  function docInputs() {
    const inputs = {};
    for (const side of SIDES) {
      const { file, textarea } = panes[side];
      const text = textarea.value;
      inputs[side] = file?.source
        ? { key: file, name: file.name, kind: file.source.kind, bytes: file.source.bytes, text }
        : { key: text, name: file?.name ?? '', text };
    }
    return inputs;
  }

  // What the sheet view shows on each side of a pair of sheets: the sheet,
  // and how it looks when it comes from a workbook.
  function sheetInputs(diff) {
    const inputs = {};
    for (const side of SIDES) {
      const sheet = diff[side];
      const { file } = panes[side];
      const index = sheet && file?.sheets ? file.sheets.indexOf(sheet) : -1;
      inputs[side] = { sheet, look: index >= 0 ? (file.source?.looks?.[index] ?? null) : null };
    }
    return inputs;
  }

  // Shows the comparison as lines of text or a table or, when that's the
  // view asked for and there's a file to show, as the files look; code
  // split or unified. Returns whether that changed. With `keep` the files
  // stay where they are, for when only the options changed.
  function renderView(keep = false) {
    const look = Boolean(lookView) && comparing && preferredView[kind] === 'look' && hasDocument();
    // Shown as they look, the files are shown whole, with what didn't
    // change faded.
    lookView?.setFade(optOnly.checked);
    const changed = look !== showingLook;
    showingLook = look;
    root.classList.toggle('doc-mode', look);
    diffView.hidden = !comparing || Boolean(tableView || codeView) || look;
    tableEl.hidden = !comparing || !tableView || look;
    codeEl.hidden = !comparing || !codeView;
    docEl.hidden = !look;
    if (codeView) return codeView.setLayout(preferredView[kind] === 'look' ? 'unified' : 'split');
    // The comparison on show: the texts, or the pair of sheets.
    const shown = tableView ? sheetDiffs[activeSheet] : textResult;
    if (look && shown && lookShownFor !== shown) {
      lookShownFor = shown;
      if (tableView) lookView.show(sheetInputs(shown), shown, keep);
      else lookView.show(docInputs(), shown.rows);
      if (keep && currentBlock >= 0) lookView.goTo(currentBlock);
    }
    return changed;
  }

  // Scrolls the run of differences gone to last into view.
  function revealBlock() {
    if (currentBlock < 0) return;
    if (showingLook) lookView.goTo(currentBlock);
    else if (tableView) tableView.goTo(currentBlock);
    else if (codeView) codeView.goTo(currentBlock);
    else blocks[currentBlock].scrollIntoView({ block: 'center' });
  }

  // `stats` counts the changed, removed and added lines or rows (`unit`);
  // `columnStats` the removed and added columns of a table.
  function renderStats(stats, unit, columnStats = {}) {
    const stat = (type, text, title) => {
      const el = document.createElement('span');
      el.className = `stat ${type}`;
      el.textContent = text;
      if (title) el.title = title;
      return el;
    };
    const types = ['changed', 'removed', 'added'];
    statsEl.replaceChildren(
      ...types
        .filter((type) => stats[type] > 0)
        .map((type) => stat(type, `${stats[type].toLocaleString()} ${type}`, `${plural(stats[type], unit)} ${type}`)),
      ...types
        .filter((type) => columnStats[type] > 0)
        .map((type) => stat(type, `${plural(columnStats[type], 'column')} ${type}`))
    );
  }

  function renderPosition() {
    positionEl.textContent =
      currentBlock < 0
        ? `${blockCount} ${blockCount === 1 ? 'difference' : 'differences'}`
        : `${currentBlock + 1} of ${blockCount}`;
  }

  // Fills the navigator for a comparison with `count` runs of differing
  // rows; `current` is the one the reader is at, if any.
  function showSummary(count, stats, unit, columnStats, current = -1) {
    blockCount = count;
    currentBlock = current;
    renderStats(stats, unit, columnStats);
    renderPosition();
    navigatorEl.hidden = count === 0;
  }

  function showNote(text, neutral) {
    diffNote.hidden = !text;
    diffNote.classList.toggle('neutral', neutral);
    diffNote.querySelector('span').textContent = text;
  }

  // Stands in for a run of unchanged lines that "Differences only" leaves
  // out, from the row `first` on; clicking it brings them back.
  function gapRow(run, first) {
    const row = document.createElement('div');
    row.className = 'row gap';
    row.dataset.row = first;
    const button = document.createElement('button');
    button.className = 'gap-btn';
    button.title = 'Show these lines';
    button.addEventListener('click', () => {
      for (const rowEl of run) rowEl.classList.remove('far');
      row.remove();
      refreshFind();
    });
    row.append(button);
    return { row, label: () => (button.textContent = `⋯ ${plural(run.length, 'unchanged line')}`) };
  }

  // The row of the text diff from `index` on that is on show: the lines
  // far from any difference aren't when only the differences are.
  function rowOnShow(index) {
    const onlyDiff = diffView.classList.contains('only-diff');
    let i = Math.max(0, index);
    while (i < rowEls.length - 1 && onlyDiff && rowEls[i].classList.contains('far')) i++;
    return rowEls[i];
  }

  // The line at the top of the text diff and how far down it is, to keep
  // it in place when the lines around it change. Null when the diff isn't
  // on show.
  function topLine() {
    if (!textResult || diffView.hidden || rowEls.length === 0) return null;
    const box = diffView.getBoundingClientRect();
    const rowEl = document.elementFromPoint(box.left + 60, box.top + 1)?.closest('.row');
    if (!rowEl || !diffView.contains(rowEl)) return null;
    // A gap stands for the lines after it; the space above the first line
    // for that line.
    const el = rowOnShow(Number(rowEl.dataset.row ?? 0));
    return { row: textResult.rows[rowEls.indexOf(el)], offset: el.getBoundingClientRect().top - box.top };
  }

  function restoreTopLine(place) {
    const index = place ? DiffEngine.sameRow(textResult.rows, place.row) : -1;
    if (index < 0) return;
    const el = rowOnShow(index);
    // Nothing on show from that line on: the end of the text is.
    if (el.getClientRects().length === 0) diffView.scrollTop = diffView.scrollHeight;
    else diffView.scrollTop += el.getBoundingClientRect().top - diffView.getBoundingClientRect().top - place.offset;
  }

  function setBusy(busy) {
    comparisonBusy = busy;
    busyEl.hidden = !busy;
  }

  function compareInWorker(left, right, options, keep, show) {
    const job = ++compareJob;
    setBusy(true);
    differ.compare(kind, left, right, options)
      .then((result) => {
        if (job !== compareJob || result === null) return;
        setBusy(false);
        // Out of sight the views can't lay themselves out: sync() compares
        // again once the workspace is back.
        if (root.hidden) stale = true;
        else show(result, keep);
      })
      .catch((error) => {
        if (job !== compareJob) return;
        setComparing(false);
        renderTopbar();
        showMessage(`Couldn't compare: ${error.message}`);
      });
  }

  // Compares the texts: short ones here and now, long ones in a worker,
  // with a note that it's being done. With `keep` the reader stays where
  // they are, for when only the options changed.
  function compareTexts(options, keep) {
    const left = panes.left.textarea.value;
    const right = panes.right.textarea.value;
    if (left.length + right.length < LONG_TEXT) {
      cancelCompare();
      showTexts(DiffEngine.compare(left, right, options), keep);
      return;
    }
    compareInWorker(left, right, options, keep, showTexts);
  }

  // Calls off the comparison under way, if any.
  function cancelCompare() {
    compareJob++;
    differ.cancel();
    setBusy(false);
  }

  // Shows what DiffEngine.compare() made of the texts.
  function showTexts(result, keep) {
    // Where the reader is: the line at the top, and the difference gone to.
    const top = keep ? topLine() : null;
    const wasAt = keep && currentBlock >= 0 && textResult ? textResult.rows[blockStarts[currentBlock]] : null;

    textResult = result;
    const { rows, stats } = textResult;
    const hidden = DiffEngine.hiddenRows(rows, CONTEXT);

    const chunks = [];
    const gaps = [];
    let chunk = null;
    // The lines and gaps of the chunk being filled: all its lines, and
    // what is on show of it with only the differences.
    let lines = 0;
    let fewLines = 0;
    let fewGaps = 0;
    const closeChunk = () => {
      if (!chunk) return;
      chunk.style.setProperty('--all', `${lines * CHUNK_LINE}px`);
      chunk.style.setProperty('--few', `${fewLines * CHUNK_LINE + fewGaps * GAP_HEIGHT}px`);
      chunk = null;
    };
    let run = null;
    blocks = [];
    blockStarts = [];
    rowEls = [];
    let previousType = 'equal';
    rows.forEach((row, index) => {
      if (!chunk) {
        chunk = document.createElement('div');
        chunk.className = 'chunk';
        chunks.push(chunk);
        lines = 0;
        fewLines = 0;
        fewGaps = 0;
      }
      const rowEl = document.createElement('div');
      rowEl.className = `row ${row.type}`;
      rowEl.dataset.row = index;
      const spacing = row.type === 'equal';
      rowEl.append(...buildCell(row.left, 'l', spacing), ...buildCell(row.right, 'r', spacing));
      if (hidden[index]) {
        rowEl.classList.add('far');
        if (!run) {
          run = [];
          const gap = gapRow(run, index);
          gaps.push(gap);
          chunk.append(gap.row);
          fewGaps++;
        }
        run.push(rowEl);
      } else {
        run = null;
        fewLines++;
      }
      if (row.type !== 'equal' && previousType === 'equal') {
        blocks.push(rowEl);
        blockStarts.push(index);
      }
      previousType = row.type;
      chunk.append(rowEl);
      rowEls.push(rowEl);
      if (++lines === CHUNK_ROWS) closeChunk();
    });
    closeChunk();
    for (const gap of gaps) gap.label();

    diffView.replaceChildren(spacerRow('lead'), ...chunks, spacerRow('tail'));
    diffView.scrollTop = 0;
    if (rows.length === 0) showNote('Nothing to compare yet — both sides are empty.', true);
    else if (blocks.length === 0) showNote('The two texts are identical.', false);
    else showNote('', false);
    const current = DiffEngine.runAt(blockStarts, DiffEngine.sameRow(rows, wasAt));
    showSummary(blocks.length, stats, 'line', undefined, current);
    if (current >= 0) blocks[current].classList.add('current');
    renderView(keep);
    restoreTopLine(top);
    refreshFind();
  }

  function compareCode(options, keep) {
    const [left, right] = SIDES.map((side) => panes[side].textarea.value);
    compareInWorker(left, right, options, keep, showCode);
  }

  function showCode(result, keep) {
    codeResult = result;
    codeView.setLayout(preferredView[kind] === 'look' ? 'unified' : 'split');
    codeView.show(codeResult, { left: panes.left.file?.name ?? '', right: panes.right.file?.name ?? '' }, keep);
    const { rows, blocks: codeBlocks, stats } = codeResult;
    if (rows.length === 0) showNote('Nothing to compare yet — both sides are empty.', true);
    else if (codeBlocks.length === 0) showNote('The two versions are identical.', false);
    else showNote('', false);
    showSummary(codeBlocks.length, { removed: stats.deletions, added: stats.additions }, 'line', undefined, codeView.currentBlock);
    renderView();
    refreshFind();
  }

  function renderTabs() {
    sheetTabs.hidden = sheetDiffs.length < 2;
    sheetTabs.replaceChildren(
      ...sheetDiffs.map((diff, index) => {
        const tab = document.createElement('button');
        tab.className = 'sheet-tab';
        tab.setAttribute('role', 'tab');
        tab.append(diff.name || `Sheet ${index + 1}`);
        if (differs(diff)) {
          const badge = document.createElement('span');
          if (!diff.right) {
            badge.className = 'sheet-count removed';
            badge.textContent = 'removed';
          } else if (!diff.left) {
            badge.className = 'sheet-count added';
            badge.textContent = 'added';
          } else {
            const rows = differingRows(diff);
            badge.className = 'sheet-count changed';
            badge.textContent = (rows + differingColumns(diff)).toLocaleString();
            badge.title = [rows > 0 && `${plural(rows, 'row')} ${rows === 1 ? 'differs' : 'differ'}`, columnSummary(diff.columnStats)]
              .filter(Boolean)
              .join(', ');
          }
          tab.append(badge);
        }
        tab.addEventListener('click', () => showSheet(index));
        return tab;
      })
    );
  }

  // With `keep` the reader stays where they are in the sheet, for when only
  // the options changed.
  function showSheet(index, keep = false) {
    activeSheet = index;
    [...sheetTabs.children].forEach((tab, i) => tab.setAttribute('aria-selected', String(i === index)));
    setTabStop([...sheetTabs.children]);
    if (!sheetTabs.hidden) sheetTabs.children[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });

    const diff = sheetDiffs[index];
    // A sheet without a counterpart is all removed or added rows; its columns
    // aren't counted on top of that.
    const columnStats = diff.left && diff.right ? diff.columnStats : {};
    const count = tableView.show(diff, optOnly.checked, keep);
    if (!sheetDiffs.some(differs)) {
      if (sheetDiffs.every((other) => other.rows.length === 0)) showNote('Nothing to compare yet — both sides are empty.', true);
      else showNote('No differences — both spreadsheets show the same values.', false);
    } else if (!diff.right) {
      showNote('This sheet is only in the original.', true);
    } else if (!diff.left) {
      showNote('This sheet is only in the changed spreadsheet.', true);
    } else if (!differs(diff)) {
      showNote('No differences in this sheet.', false);
    } else if (count === 0) {
      showNote(`The rows are the same, but the columns differ: ${columnSummary(diff.columnStats)}.`, true);
    } else {
      showNote('', false);
    }
    showSummary(count, diff.stats, 'row', columnStats, tableView.currentBlock);
    renderView(keep);
    refreshFind();
  }

  // A loaded file brings its sheets; pasted cells are parsed in the worker.
  const sheetInput = (pane) => pane.file?.sheets ? { sheets: pane.file.sheets } : { text: pane.textarea.value };

  function compareSheets(options, keepSheet) {
    const left = sheetInput(panes.left);
    const right = sheetInput(panes.right);
    compareInWorker(left, right, options, keepSheet, (diffs, keep) => {
      // Keep each loaded sheet's identity for sheetInputs() and its styling.
      for (const diff of diffs) {
        if (left.sheets) diff.left = left.sheets[diff.leftIndex] ?? null;
        if (right.sheets) diff.right = right.sheets[diff.rightIndex] ?? null;
      }
      showSheets(diffs, keep);
    });
  }

  function showSheets(diffs, keepSheet) {
    sheetDiffs = diffs;
    // Opens on the first sheet that has something to show.
    const firstDifferent = sheetDiffs.findIndex(differs);
    const kept = keepSheet && activeSheet < sheetDiffs.length;
    renderTabs();
    showSheet(kept ? activeSheet : Math.max(0, firstDifferent), kept);
  }

  const optionsKey = () => `${optCase.checked}|${optSpace.checked}`;

  // `keep` stays on the sheet and at the place being looked at, for when
  // only the options changed.
  function runCompare(keep = false) {
    const options = { ignoreCase: optCase.checked, ignoreWhitespace: optSpace.checked };
    comparedWith = optionsKey();
    comparedOptions = options;
    stale = false;
    if (tableView) {
      compareSheets(options, keep);
    } else if (codeView) {
      compareCode(options, keep);
    } else {
      compareTexts(options, keep);
    }
  }

  function setComparing(value) {
    comparing = value;
    root.classList.toggle('comparing', comparing);
    editView.hidden = comparing;
    tableEl.hidden = !comparing || !tableView;
    if (comparing) {
      runCompare();
      return;
    }
    cancelCompare();
    clearFind();
    renderView();
    diffView.replaceChildren();
    if (lookView) lookView.clear();
    lookShownFor = null;
    if (tableView) tableView.clear();
    if (codeView) codeView.clear();
    sheetTabs.hidden = true;
    showNote('', false);
    navigatorEl.hidden = true;
    blocks = [];
    blockStarts = [];
    rowEls = [];
    blockCount = 0;
    textResult = null;
    codeResult = null;
    sheetDiffs = [];
  }

  // Brings the comparison up to date with its texts and the option switches;
  // either may have changed while another workspace was on show.
  function sync() {
    // The line at the top stays there when the lines far from any
    // difference come or go.
    const top = diffView.classList.contains('only-diff') === optOnly.checked ? null : topLine();
    diffView.classList.toggle('only-diff', optOnly.checked);
    restoreTopLine(top);
    if (comparing && stale) runCompare();
    else if (comparing && comparedWith !== optionsKey()) runCompare(true);
    // The view asked for may have changed: what was gone to stays in view.
    else if (renderView()) revealBlock();
    if (tableView) tableView.setOnlyDifferences(optOnly.checked);
    refreshFind();
  }

  function goToBlock(step) {
    if (blockCount === 0) return;
    const previous = currentBlock;
    if (currentBlock < 0) currentBlock = step > 0 ? 0 : blockCount - 1;
    else currentBlock = (currentBlock + step + blockCount) % blockCount;
    if (!tableView && !codeView) {
      // The lines keep up even while the documents are on show.
      if (previous >= 0) blocks[previous].classList.remove('current');
      blocks[currentBlock].classList.add('current');
    }
    // So does the table while the sheets are on show as they look.
    if (tableView && showingLook) tableView.mark(currentBlock);
    revealBlock();
    renderPosition();
  }

  function swap() {
    const { left, right } = panes;
    [left.textarea.value, right.textarea.value] = [right.textarea.value, left.textarea.value];
    const leftFile = left.file;
    setFile('left', right.file);
    setFile('right', leftFile);
    SIDES.forEach(alignColumns);
    refresh();
  }

  // Find. Spreadsheets are searched by their table or sheet view, which only
  // have the rows in sight in the DOM, documents shown as they look by the
  // document view, and code by the code view; the text diff is searched on
  // the page and its matches painted with the CSS Custom Highlight API.

  // The view that does its own finding, if that's the one on show.
  const finder = () => (showingLook ? lookView : (tableView ?? codeView));

  // The text of each line on show, both sides in turn, searched for `query`.
  function textMatches(query) {
    const hideFar = diffView.classList.contains('only-diff');
    const rowsOnShow = rowEls.filter((rowEl) => !(hideFar && rowEl.classList.contains('far')));
    return FindText.ranges(
      rowsOnShow.flatMap((rowEl) => [...rowEl.querySelectorAll('.cell')]),
      query
    );
  }

  const paintFind = () => FindText.paint(findRanges, findIndex);

  // Looks for `query`, whatever its case. With `go`, goes to the first match.
  function search(query, go = true) {
    findQuery = query;
    const view = finder();
    if (view) {
      const count = view.search(query);
      if (go && count > 0) view.goToMatch(0);
      return;
    }
    findRanges = query ? textMatches(query) : [];
    findIndex = -1;
    if (go && findRanges.length > 0) findStep(1);
    else paintFind();
  }

  function findStep(step) {
    const view = finder();
    if (view) {
      const { index, count } = view.searchState();
      if (count === 0) return;
      view.goToMatch(index < 0 ? (step > 0 ? 0 : count - 1) : (index + step + count) % count);
      return;
    }
    const count = findRanges.length;
    if (count === 0) return;
    findIndex = findIndex < 0 ? (step > 0 ? 0 : count - 1) : (findIndex + step + count) % count;
    paintFind();
    findRanges[findIndex].startContainer.parentElement.closest('.row').scrollIntoView({ block: 'center' });
  }

  const findState = () => finder()?.searchState() ?? { index: findIndex, count: findRanges.length };

  // Finds again after the view changed, without moving.
  function refreshFind() {
    if (!findQuery || !comparing) return;
    search(findQuery, false);
    renderFindCount();
  }

  function clearFind() {
    search('', false);
    // The document view, out of sight, would otherwise find it again once
    // its documents open.
    if (lookView && !showingLook) lookView.search('');
  }

  // The comparison on show as a file to save, in `format` (html, patch or
  // csv): { name, filters, content }. `empty` instead when there is nothing
  // to put in it.
  function exportResult(format) {
    if (!comparing || comparisonBusy) return null;
    const leftName = panes.left.file?.name ?? 'Original';
    const rightName = panes.right.file?.name ?? 'Changed';
    const base = panes.left.file || panes.right.file ? `${stem(leftName)} vs ${stem(rightName)}` : 'Comparison';
    const created = new Date().toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
    const names = { leftName, rightName, options: comparedOptions, created };
    if (format === 'patch' && (textResult || codeResult)) {
      const content = codeResult
        ? CodeDiff.patch(codeResult, { leftName, rightName })
        : Report.textPatch({ rows: textResult.rows, leftName, rightName });
      if (!content) return { empty: true };
      return { name: `${base}.patch`, filters: [{ name: 'Patch file', extensions: ['patch', 'diff'] }], content };
    }
    if (format === 'csv' && tableView) {
      return { name: `${base}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }], content: Report.sheetCsv({ diffs: sheetDiffs }) };
    }
    let content;
    if (tableView) content = Report.sheetReport({ diffs: sheetDiffs, ...names });
    else if (codeResult) content = Report.codeReport({ diff: codeResult, ...codeView.exportState(), ...names });
    else content = Report.textReport({ ...textResult, ...names, onlyDifferences: optOnly.checked });
    return { name: `${base}.html`, filters: [{ name: 'Web page', extensions: ['html'] }], content };
  }

  find('.prev-btn').addEventListener('click', () => goToBlock(-1));
  find('.next-btn').addEventListener('click', () => goToBlock(1));
  arrowKeys(sheetTabs);

  return {
    kind,
    root,
    panes,
    get comparing() {
      return comparing;
    },
    get showingLook() {
      return showingLook;
    },
    canShowLook,
    // A step in (1) or out (-1).
    zoomDocuments: (step) => lookView?.zoomStep(step),
    isEmpty: (side) => panes[side].textarea.value === '' && !panes[side].loading,
    setComparing,
    setText,
    setLoading,
    showFileError,
    sidesInSight,
    sync,
    goToBlock,
    swap,
    search,
    findStep,
    findState,
    clearFind,
    exportResult,
  };
}

// The workspace for files of any kind. Two files are identical when their
// SHA-256 checksums are, so there is no text to edit and nothing to set off:
// the verdict is there as soon as both checksums are. A single file can be
// checked against a checksum pasted in.
function createFilesWorkspace() {
  const kind = 'files';
  const config = KINDS[kind];
  const root = mountWorkspace(kind);

  const find = (selector) => root.querySelector(selector);
  const note = find('.diff-note');
  find('.edit-view').hidden = true;
  find('.files-view').hidden = false;

  // Numbers the checksums asked for, so that one can be called off.
  let lastJob = 0;

  const panes = {};
  for (const side of SIDES) {
    const head = find(`.pane-head[data-side="${side}"]`);
    const body = find(`.file-pane[data-side="${side}"]`);
    const verifyEl = body.querySelector('.verify');
    panes[side] = {
      card: body.querySelector('.file-card'),
      hint: body.querySelector('.empty-hint'),
      verifyEl,
      verifyInput: verifyEl.querySelector('input'),
      verifyResult: verifyEl.querySelector('.verify-result'),
      // The checksum being worked out, if any.
      job: 0,
      // { checksums, size, details } once it is there.
      file: null,
    };
    head.querySelector('.pane-title').textContent = config.titles[side];
    const chooseFile = wireHead(head, side, () => clear(side));
    panes[side].error = paneError(body.querySelector('.pane-error'), chooseFile, head.querySelector('.open-btn'));
    panes[side].verifyInput.addEventListener('input', () => verify(side));
    showHint(side, config.hint[side], config.drop);
  }

  // Stands in for the details of a side that has none yet.
  function showHint(side, title, text) {
    const { card, hint, verifyEl } = panes[side];
    card.hidden = true;
    verifyEl.hidden = true;
    hint.hidden = false;
    hint.querySelector('strong').textContent = title;
    hint.querySelector('span').textContent = text;
  }

  function renderVerdict() {
    const { left, right } = panes;
    const both = Boolean(left.file && right.file);
    const identical = both && left.file.checksums.sha256 === right.file.checksums.sha256;
    root.dataset.verdict = both ? (identical ? 'identical' : 'different') : '';
    note.hidden = !both;
    if (!both) return;
    let text = 'The files are identical — same size, same SHA-256 checksum.';
    if (!identical) {
      text =
        left.file.size === right.file.size
          ? "The files are different — same size, but the SHA-256 checksums don't match."
          : 'The files are different — neither the sizes nor the SHA-256 checksums match.';
    }
    note.classList.toggle('different', !identical);
    note.querySelector('use').setAttribute('href', identical ? '#i-check' : '#i-cross');
    note.querySelector('span').textContent = text;
  }

  // Compares the checksum pasted on one side with the file's own. It may
  // come with more, such as a line of a .sha256 file ("<checksum>  name");
  // its length tells which kind it is.
  function verify(side) {
    const pane = panes[side];
    const result = pane.verifyResult;
    const input = pane.verifyInput.value.trim();
    result.hidden = input === '' || !pane.file;
    if (result.hidden) return;
    const tokens = input.match(/\b[0-9a-f]+\b/gi) || [];
    const expected = tokens.find((token) => CHECKSUM_LENGTHS[token.length])?.toLowerCase();
    let state = 'neutral';
    let text = "That isn't a checksum: they're 32, 40, 64 or 128 characters of 0–9 and a–f.";
    if (expected) {
      const algorithm = CHECKSUM_LENGTHS[expected.length];
      const matches = pane.file.checksums[algorithm] === expected;
      state = matches ? 'match' : 'mismatch';
      text = matches
        ? `Matches — the file's ${CHECKSUMS[algorithm]} checksum is the same.`
        : `Doesn't match the file's ${CHECKSUMS[algorithm]} checksum. The file isn't the one the checksum is for, or it's damaged.`;
    }
    result.dataset.state = state;
    result.querySelector('use').setAttribute('href', { match: '#i-check', mismatch: '#i-cross', neutral: '#i-info' }[state]);
    result.querySelector('span').textContent = text;
  }

  function clear(side) {
    const pane = panes[side];
    if (pane.job) window.compareApi.cancelHash(pane.job);
    pane.job = 0;
    pane.file = null;
    pane.error.hide();
    showHint(side, config.hint[side], config.drop);
    renderVerdict();
  }

  async function load(side, file) {
    const pane = panes[side];
    clear(side);
    const job = ++lastJob;
    pane.job = job;
    const working = 'Working out the checksums…';
    showHint(side, file.name, working);
    const result = await window.compareApi.hashFile(job, file, (read, total) => {
      if (pane.job === job && total > 0) showHint(side, file.name, `${working} ${Math.floor((read / total) * 100)}%`);
    });
    // Cleared or replaced in the meantime.
    if (pane.job !== job) return;
    pane.job = 0;
    if (!result.ok) {
      clear(side);
      pane.error.show(`Couldn't read ${file.name}`, result.error);
      showFileMessage(`Couldn't read ${file.name}: ${result.error}`, () => !root.hidden);
      return;
    }
    pane.file = result;
    const checksums = Object.entries(CHECKSUMS).map(([algorithm, label]) => ({
      label,
      value: result.checksums[algorithm],
      copy: true,
    }));
    renderDetails(pane.card, [...result.details, { title: 'Checksums', items: checksums }]);
    pane.hint.hidden = true;
    pane.card.hidden = false;
    pane.verifyEl.hidden = false;
    verify(side);
    renderVerdict();
  }

  // The rest is what the top bar and the keyboard ask of the workspace on
  // show; none of it applies here.
  return {
    kind,
    root,
    load,
    comparing: false,
    isEmpty: (side) => !panes[side].file && !panes[side].job,
    setComparing() {},
    sync() {},
    goToBlock() {},
    swap() {},
  };
}

// In the order of the sidebar.
const workspaces = {
  docs: createWorkspace('docs'),
  sheets: createWorkspace('sheets'),
  code: createWorkspace('code'),
  files: createFilesWorkspace(),
};
// The workspace on show.
let active = workspaces.docs;

// Pages and sheets shown as they look are white paper or, with Dark pages
// on, dark. It's switched by the moon button of the document and sheet
// views and in Settings. theme.js puts the choice back when the app starts.
const paperButtons = [...document.querySelectorAll('.doc-paper')];
const paperSwitch = $('#paper-switch');

function renderPaper() {
  const dark = document.documentElement.dataset.paper === 'dark';
  for (const button of paperButtons) button.setAttribute('aria-pressed', String(dark));
  paperSwitch.checked = dark;
}

function setPaper(dark) {
  document.documentElement.dataset.paper = dark ? 'dark' : 'light';
  saveSetting('paper', dark ? 'dark' : 'light');
  renderPaper();
}

for (const button of paperButtons) {
  button.addEventListener('click', () => setPaper(document.documentElement.dataset.paper !== 'dark'));
}
paperSwitch.addEventListener('change', () => setPaper(paperSwitch.checked));
renderPaper();

// The buttons of the top bar that depend on the workspace and on whether it
// is comparing.
function renderTopbar() {
  compareLabel.textContent = active.comparing ? KINDS[active.kind].edit : 'Compare';
  compareIcon.setAttribute('href', active.comparing ? '#i-edit' : '#i-compare');
  findBtn.hidden = !active.comparing;
  exportBtn.hidden = !active.comparing;
  for (const item of exportMenu.querySelectorAll('button')) {
    item.hidden = !item.dataset.kinds.split(' ').includes(active.kind);
  }

  // Text or document, table or sheet, for documents or spreadsheets being
  // compared. Plain text and CSV look the same either way, so it takes a
  // Word file, PDF or workbook to show one as it looks.
  const { views } = KINDS[active.kind];
  const choosing = Boolean(views) && active.comparing;
  viewSwitch.hidden = !choosing;
  if (choosing) {
    const canShowLook = active.canShowLook();
    const view = canShowLook ? preferredView[active.kind] : 'plain';
    for (const button of viewButtons) {
      const option = views[button.dataset.view];
      button.setAttribute('aria-checked', String(button.dataset.view === view));
      button.querySelector('span').textContent = option.label;
      button.querySelector('use').setAttribute('href', option.icon);
      button.title = option.title;
    }
    const lookButton = viewSwitch.querySelector('[data-view="look"]');
    lookButton.disabled = !canShowLook;
    if (!canShowLook) lookButton.title = views.look.missing;
    setTabStop(viewButtons);
  }

  // The files shown as they look stay whole: what didn't change is faded.
  optOnlySwitch.title = active.showingLook ? views.look.fade : 'Differences only';
  renderOptionsButton();
}

// Options stands in for the option switches when the top bar has no room
// for them, and has a dot on it while any of those that apply is on.
const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

function renderOptionsButton() {
  const on = [...optionsMenu.querySelectorAll('.switch')]
    .filter((option) => !option.hidden && option.querySelector('input').checked)
    .map((option) => option.textContent.trim());
  optionsBtn.classList.toggle('has-on', on.length > 0);
  if (on.length === 0) {
    optionsBtn.title = 'Comparison options';
    optionsBtn.removeAttribute('aria-label');
  } else {
    const label = `Options: ${listFormat.format(on)} ${on.length === 1 ? 'is' : 'are'} on`;
    optionsBtn.title = label;
    optionsBtn.setAttribute('aria-label', label);
  }
}

optionsBtn.style.anchorName = '--options';
optionsMenu.style.positionAnchor = '--options';
// The menu has nothing to do once the switches are back in the top bar.
new ResizeObserver(() => {
  if (optionsMenu.matches(':popover-open') && !optionsBtn.checkVisibility()) optionsMenu.hidePopover();
}).observe($('.topbar'));

function selectView(view) {
  const { views } = KINDS[active.kind];
  if (!views) return;
  preferredView[active.kind] = view;
  try {
    localStorage.setItem(views.key, views[view].value);
  } catch {
    // Remembering the view is a convenience only.
  }
  active.sync();
  renderTopbar();
}

for (const button of viewButtons) {
  button.addEventListener('click', () => selectView(button.dataset.view));
}
arrowKeys(viewSwitch);

function activate(kind) {
  closeFind();
  active = workspaces[kind];
  for (const workspace of Object.values(workspaces)) workspace.root.hidden = workspace !== active;
  for (const item of sidebarItems) item.setAttribute('aria-current', String(item.dataset.kind === kind));
  if (kind === 'files') optionsMenu.hidePopover();
  for (const control of compareControls) control.hidden = kind === 'files';
  // Code always shows its changes in hunks, which open up where asked.
  optOnlySwitch.hidden = kind === 'code';
  try {
    localStorage.setItem('workspace', kind);
  } catch {
    // Remembering the workspace is a convenience only.
  }
  active.sync();
  renderTopbar();
  settleFileMessage();
}

function toggleComparing() {
  if (active.comparing) closeFind();
  active.setComparing(!active.comparing);
  renderTopbar();
  settleFileMessage();
}

// Opens a file on one side of the workspace it belongs in, which need not be
// the one on show: spreadsheets go to theirs, Word documents and PDFs to the
// documents. Plain text stays where it was opened and is read accordingly;
// in the code workspace, CSV files count as plain text too. Among the files
// everything stays, to be compared as it is.
//
// Files from Explorer (`fromExplorer`) go where their type says, source
// code to the code workspace; those that can't be read as text at all have
// their checksums compared instead. Without a `side` a file takes the first
// free side.

// Counts the files opened in each destination workspace and side, so that a
// slow one doesn't land on top of one opened after it in the same pane.
const loads = Object.fromEntries(Object.keys(workspaces).map((kind) => [kind, { left: 0, right: 0 }]));

async function loadFile(side, file, { fromExplorer = false } = {}) {
  let from = active.kind;
  if (fromExplorer) {
    if (SHEET_FILE.test(file.name)) from = 'sheets';
    else from = CodeLanguages.isCode(file.name) ? 'code' : 'docs';
  } else if (from === 'files') {
    active.load(side, file);
    return;
  }
  // Route before reserving a pane: a workbook dropped in Documents and one
  // opened in Spreadsheets must share the same loading counter. Delimited
  // files deliberately remain plain text when opened in Code.
  if (/\.(docx|pdf)$/i.test(file.name)) from = 'docs';
  else if (SHEET_FILE.test(file.name) && !(from === 'code' && /\.(csv|tsv|tab)$/i.test(file.name))) from = 'sheets';
  const origin = workspaces[from];
  // So that the file can be seen opening.
  if (origin !== active) activate(from);
  side ??= origin.isEmpty('left') ? 'left' : 'right';
  const load = ++loads[from][side];
  origin.setLoading(side, file.name, load);
  let result;
  try {
    result = await window.compareApi.parseFile(file, { table: from === 'sheets', code: from === 'code' });
  } catch (error) {
    // Folders, for one, can't be read at all.
    result = { ok: false, error: error.message };
  }
  origin.setLoading(side, null, load);
  if (load !== loads[from][side]) return;
  if (!result.ok) {
    if (fromExplorer && result.code === 'UNSUPPORTED') {
      workspaces.files.load(side, file);
      if (active.kind !== 'files') activate('files');
      return;
    }
    origin.showFileError(side, file.name, result.error);
    showFileMessage(`Couldn't open ${file.name}: ${result.error}`, origin.sidesInSight);
    return;
  }
  let kind = 'docs';
  if (result.sheets) kind = 'sheets';
  else if (from === 'code' && !result.source) kind = 'code';
  const opened = { name: file.name, details: result.details, sheets: result.sheets, source: result.source };
  workspaces[kind].setText(side, result.text, opened);
  if (kind !== active.kind) activate(kind);
  if (result.warning) showMessage(`${file.name}: ${result.warning}`, 'info');
}

// Files passed on by Explorer: two fill both sides, one takes a free side.
function openPaths(paths) {
  const files = paths.map((filePath) => ({ path: filePath, name: fileName(filePath) }));
  if (files.length >= 2) {
    loadFile('left', files[0], { fromExplorer: true });
    loadFile('right', files[1], { fromExplorer: true });
  } else if (files.length === 1) {
    loadFile(null, files[0], { fromExplorer: true });
  }
}

// Find bar: searches the comparison on show.

let findTimer;

function renderFindCount() {
  if (findBar.hidden) return;
  const { index, count } = active.findState?.() ?? { index: -1, count: 0 };
  const query = findInput.value;
  findBar.classList.toggle('no-results', query !== '' && count === 0);
  if (query === '') findCount.textContent = '';
  else if (count === 0) findCount.textContent = 'No results';
  else if (index < 0) findCount.textContent = `${count.toLocaleString()} ${count === 1 ? 'match' : 'matches'}`;
  else findCount.textContent = `${(index + 1).toLocaleString()} of ${count.toLocaleString()}`;
}

function openFind() {
  if (active.kind === 'files') return;
  if (!active.comparing) {
    showMessage('Find searches the comparison. Press Ctrl+Enter to compare first.', 'info', 4000);
    return;
  }
  findBar.hidden = false;
  findInput.focus();
  findInput.select();
  if (findInput.value) active.search(findInput.value);
  renderFindCount();
}

function closeFind() {
  if (findBar.hidden) return;
  findBar.hidden = true;
  clearTimeout(findTimer);
  findTimer = null;
  active.clearFind?.();
}

function findStep(step) {
  if (findBar.hidden) return;
  active.findStep(step);
  renderFindCount();
}

function searchNow() {
  clearTimeout(findTimer);
  findTimer = null;
  active.search(findInput.value);
  renderFindCount();
}

// Searches once typing pauses; Enter goes through the matches.
findInput.addEventListener('input', () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(searchNow, 150);
});
findInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (findTimer) searchNow();
  else findStep(event.shiftKey ? -1 : 1);
});
findBtn.addEventListener('click', openFind);
$('#find-prev').addEventListener('click', () => findStep(-1));
$('#find-next').addEventListener('click', () => findStep(1));
$('#find-close').addEventListener('click', closeFind);

// Export

async function exportAs(format) {
  exportMenu.hidePopover();
  const file = active.exportResult?.(format);
  if (!file) return;
  if (file.empty) {
    showMessage('There are no differences to put in a patch.', 'info');
    return;
  }
  const result = await window.compareApi.saveFile(file);
  if (result.ok) showMessage(`Saved ${fileName(result.filePath)}`, 'success', 3000);
  else if (result.error) showMessage(`Couldn't save the file: ${result.error}`);
}

exportBtn.style.anchorName = '--export';
exportMenu.style.positionAnchor = '--export';
for (const item of exportMenu.querySelectorAll('button')) {
  item.addEventListener('click', () => exportAs(item.dataset.format));
}

// Marks the theme picked in Settings; theme.js shows it.
function selectTheme(theme) {
  for (const button of themeButtons) button.setAttribute('aria-checked', String(button.dataset.theme === theme));
  setTabStop(themeButtons);
}

compareBtn.addEventListener('click', toggleComparing);
$('#swap-btn').addEventListener('click', () => active.swap());

// The option switches are remembered from one start to the next.
const OPTIONS = { ignoreCase: optCase, ignoreWhitespace: optSpace, onlyDifferences: optOnly };
try {
  const saved = JSON.parse(localStorage.getItem('options')) || {};
  for (const [name, input] of Object.entries(OPTIONS)) input.checked = saved[name] === true;
} catch {
  // Nothing saved, or no storage: the switches start off.
}

for (const option of Object.values(OPTIONS)) {
  option.addEventListener('change', () => {
    try {
      const values = Object.fromEntries(Object.entries(OPTIONS).map(([name, input]) => [name, input.checked]));
      localStorage.setItem('options', JSON.stringify(values));
    } catch {
      // As above.
    }
    active.sync();
    renderOptionsButton();
  });
}

for (const item of sidebarItems) {
  item.addEventListener('click', () => activate(item.dataset.kind));
}

// theme.js restores the sidebar's state when the app starts.
const sidebarCollapsed = () => document.documentElement.classList.contains('sidebar-collapsed');

function renderSidebarToggle() {
  const label = `${sidebarCollapsed() ? 'Expand' : 'Collapse'} sidebar`;
  sidebarToggle.title = `${label} (Ctrl+B)`;
  sidebarToggle.setAttribute('aria-label', label);
  sidebarToggle.setAttribute('aria-expanded', String(!sidebarCollapsed()));
}

function toggleSidebar() {
  const collapsed = document.documentElement.classList.toggle('sidebar-collapsed');
  saveSetting('sidebar', collapsed ? 'collapsed' : 'expanded');
  renderSidebarToggle();
}

sidebarToggle.addEventListener('click', toggleSidebar);
renderSidebarToggle();

for (const button of themeButtons) {
  button.addEventListener('click', () => {
    const { theme } = button.dataset;
    applyTheme(theme);
    saveSetting('theme', theme);
    selectTheme(theme);
  });
}
arrowKeys(themeSwitch);
selectTheme(themeChoice);

// Ctrl+Plus, Ctrl+Minus and Ctrl+0, on the main keyboard or the number pad.
const ZOOM_KEYS = { '=': 'in', '+': 'in', NumpadAdd: 'in', '-': 'out', NumpadSubtract: 'out', 0: 'reset', Numpad0: 'reset' };

document.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  // Ctrl+1 to Ctrl+4: the workspaces in the order of the sidebar. Browsers
  // go to their tabs with those, so there it's Alt, by the place of the key
  // as Alt changes what it types on a Mac.
  let digit = event.ctrlKey ? event.key : '';
  if (isWeb) digit = event.altKey && !event.ctrlKey ? event.code.replace('Digit', '') : '';
  const kind = Object.keys(workspaces)[Number(digit) - 1];
  // Browsers zoom by themselves.
  const zoom = !isWeb && event.ctrlKey && !event.altKey && ZOOM_KEYS[event.code.startsWith('Numpad') ? event.code : event.key];
  if (zoom) {
    event.preventDefault();
    window.compareApi.zoom(zoom);
  } else if (event.key === 'Enter' && event.ctrlKey) {
    event.preventDefault();
    toggleComparing();
  } else if (event.key === 'F8') {
    event.preventDefault();
    active.goToBlock(event.shiftKey ? -1 : 1);
  } else if (event.key === 'F3' || (event.ctrlKey && key === 'g')) {
    event.preventDefault();
    if (findBar.hidden) openFind();
    else findStep(event.shiftKey ? -1 : 1);
  } else if (event.ctrlKey && key === 'f') {
    event.preventDefault();
    openFind();
  } else if (event.ctrlKey && key === 's') {
    event.preventDefault();
    if (active.comparing) exportAs('html');
  } else if (event.key === 'Escape' && settingsPanel.matches(':popover-open')) {
    // Let the popover close itself and return focus to the Settings button.
    return;
  } else if (event.key === 'Escape' && !findBar.hidden) {
    event.preventDefault();
    closeFind();
  } else if (event.ctrlKey && key === 'z' && messageAction) {
    // Takes back what the message offers to undo, such as Clear.
    event.preventDefault();
    runMessageAction();
  } else if (event.ctrlKey && key === 'b') {
    event.preventDefault();
    toggleSidebar();
  } else if (kind) {
    event.preventDefault();
    activate(kind);
  }
});

// Files can be dropped anywhere; the half of the workspace decides the side.
const dropSide = (event) => {
  const { left, width } = active.root.getBoundingClientRect();
  return event.clientX < left + width / 2 ? 'left' : 'right';
};
const hasFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes('Files');

// Marks the side a dragged file would land on; no side clears the mark.
function setDropHint(side) {
  active.root.classList.remove('drop-left', 'drop-right');
  if (side) active.root.classList.add(`drop-${side}`);
}

window.addEventListener('dragover', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  setDropHint(dropSide(event));
});
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) setDropHint(null);
});
window.addEventListener('drop', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  setDropHint(null);
  const files = [...event.dataTransfer.files];
  if (files.length >= 2) {
    // Two files dropped together fill both sides.
    loadFile('left', files[0]);
    loadFile('right', files[1]);
  } else if (files.length === 1) {
    loadFile(dropSide(event), files[0]);
  }
});

window.compareApi.onZoom?.((factor) => showMessage(`Zoom ${Math.round(factor * 100)}% · Ctrl+0 resets`, 'info', 1800));

// Ctrl and the mouse wheel zoom the window a step per notch or, over
// documents shown as they look, the documents. Wheels report how far they
// turned in pixels, lines or pages.
const WHEEL_NOTCH = 100;
const WHEEL_UNITS = [1, 40, 800];
let wheelZoom = 0;
window.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey) return;
    const overDocuments = Boolean(event.target.closest?.('.doc-view'));
    if (isWeb) {
      // The browser zooms the page, but not along with the documents.
      if (!overDocuments) return;
      event.preventDefault();
    }
    wheelZoom += event.deltaY * (WHEEL_UNITS[event.deltaMode] ?? 1);
    if (Math.abs(wheelZoom) < WHEEL_NOTCH / 2) return;
    const step = wheelZoom < 0 ? 1 : -1;
    wheelZoom = 0;
    if (overDocuments) active.zoomDocuments?.(step);
    else window.compareApi.zoom(step > 0 ? 'in' : 'out');
  },
  { passive: !isWeb }
);
window.compareApi.onOpenPaths?.(openPaths);

// The update button at the bottom of the sidebar, shown once a newer version
// is out. See updater.js.
const updateBtn = $('#update-btn');
const settingsPanel = $('#settings-panel');
const checkUpdateBtn = $('#check-update-btn');
const settingsUpdateBtn = $('#settings-update-btn');
const updateMessage = $('#update-message');
let updateStatus = 'none';
let checkingForUpdate = false;

settingsPanel.addEventListener('toggle', (event) => {
  $('#settings-btn').setAttribute('aria-expanded', String(event.newState === 'open'));
});
window.compareApi.getVersion().then((version) => {
  $('#app-version').textContent = version;
}).catch(() => {
  $('#app-version').textContent = 'Unavailable';
});

function showUpdate({ status, version, percent = 0, manual }) {
  if (status === 'ready' && updateStatus === 'downloading') {
    showMessage(`Compare ${version} is downloaded. Restart to update now, or it updates when you close it.`, 'success');
  }
  updateStatus = status;
  const looks = {
    available: [
      '#i-update',
      `Update to ${version}`,
      manual ? `Compare ${version} is out. Opens the download page.` : `Compare ${version} is out. Downloads it.`,
    ],
    downloading: ['#i-update', `Downloading ${percent}%`, `Downloading Compare ${version}`],
    ready: ['#i-restart', 'Restart to update', `Restarts Compare on version ${version}`],
    restarting: ['#i-restart', 'Restarting…', `Restarting Compare on version ${version}`],
  }[status];
  updateBtn.hidden = !looks;
  settingsUpdateBtn.hidden = !looks;
  const busy = status === 'downloading' || status === 'restarting';
  checkUpdateBtn.disabled = checkingForUpdate || busy || status === 'ready';
  settingsUpdateBtn.disabled = busy;
  if (!looks) {
    if (!checkingForUpdate) updateMessage.textContent = 'Compare checks for updates automatically.';
    return;
  }
  const [icon, label, title] = looks;
  settingsUpdateBtn.textContent = status === 'available' && manual ? 'Open download page' : label;
  settingsUpdateBtn.title = title;
  updateMessage.textContent = {
    available: `Compare ${version} is available.`,
    downloading: `Downloading Compare ${version}: ${percent}%.`,
    ready: `Compare ${version} is ready. Restart now, or it updates when you close Compare.`,
    restarting: `Restarting Compare on version ${version}…`,
  }[status];
  updateBtn.dataset.status = status;
  updateBtn.querySelector('use').setAttribute('href', icon);
  updateBtn.querySelector('span').textContent = label;
  updateBtn.title = title;
  updateBtn.style.setProperty('--progress', status === 'downloading' ? `${percent}%` : '100%');
}

async function runUpdate() {
  try {
    const result = await window.compareApi.update();
    if (!result.ok) throw new Error(result.error);
  } catch (error) {
    updateMessage.textContent = error.message;
    showMessage(error.message);
  }
}

updateBtn.addEventListener('click', runUpdate);
settingsUpdateBtn.addEventListener('click', runUpdate);
checkUpdateBtn.addEventListener('click', async () => {
  checkingForUpdate = true;
  checkUpdateBtn.disabled = true;
  checkUpdateBtn.setAttribute('aria-busy', 'true');
  checkUpdateBtn.querySelector('span').textContent = 'Checking…';
  updateMessage.textContent = 'Checking for updates…';
  try {
    const result = await window.compareApi.checkForUpdates();
    if (!result.ok) throw new Error(result.error);
    showUpdate(result.state);
    if (result.state.status === 'none') updateMessage.textContent = "You're up to date.";
  } catch (error) {
    updateMessage.textContent = error.message;
  } finally {
    checkingForUpdate = false;
    checkUpdateBtn.disabled = ['downloading', 'ready', 'restarting'].includes(updateStatus);
    checkUpdateBtn.removeAttribute('aria-busy');
    checkUpdateBtn.querySelector('span').textContent = 'Check for updates';
  }
});
if (isWeb) {
  // The server is updated, not the page.
  checkUpdateBtn.hidden = true;
  for (const el of document.querySelectorAll('[data-web]')) el.textContent = el.dataset.web;
  for (const el of document.querySelectorAll('[data-web-title]')) el.title = el.dataset.webTitle;
} else {
  window.compareApi.onUpdateState(showUpdate);
  window.compareApi.getUpdateState().then(showUpdate).catch(() => {
    updateMessage.textContent = 'Update information is unavailable. Try checking again.';
  });
}

let savedWorkspace = null;
try {
  savedWorkspace = localStorage.getItem('workspace');
} catch {
  // No storage: start on the documents.
}
activate(Object.hasOwn(workspaces, savedWorkspace) ? savedWorkspace : 'docs');
window.compareApi.takeLaunchPaths?.().then(openPaths);
