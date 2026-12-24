/**
 * The part of the You screen about the diary file: where it is, saving a copy, and
 * opening one, your own or somebody else's.
 */
import { $, el, fill, fmt, openSheet, closeSheet, toast, on } from './ui.js';
import {
  allowFile, canChooseFile, chooseFile, diaryFile, fileStatus, forgetFile, importDiary, markCopied, readDiary,
} from './diary-file.js';
import { listMeals, dateKey } from './db.js';

const when = (ts) => (dateKey(new Date(ts)) === dateKey() ? `today at ${fmt.time(ts)}` : fmt.date(dateKey(new Date(ts))));

/** Save the file somewhere the person can see it. */
export async function saveCopy() {
  const file = await diaryFile();
  // An app on the iOS Home Screen cannot download; the share sheet has "Save to Files".
  if (navigator.standalone && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (err) { if (err.name !== 'AbortError') throw err; return; }
  } else {
    const url = URL.createObjectURL(file);
    const a = el('a', { href: url, download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('Saved to your downloads');
  }
  markCopied();
}

const attempt = (fn) => () => fn().catch((err) => { if (err.name !== 'AbortError') toast(err.message, { ms: 6000 }); });

export function renderYourFile() {
  const host = $('file-root');
  const s = fileStatus();
  const where = s.needsPermission ? 'Your browser needs your OK to keep using it.'
    : s.chosen ? `In your files. Saved ${s.savedAt ? when(s.savedAt) : 'just now'}.`
      : `On this phone only. ${s.copiedAt ? `Last copy ${when(s.copiedAt)}.` : 'Save a copy to be safe.'}`;
  fill(host,
    el('h3', null, 'Your diary is one file'),
    el('p.muted', { id: 'file-where' }, el('b', null, s.name), el('br'), where),
    s.needsPermission
      ? el('button.primary.wide', { id: 'file-allow', onclick: attempt(allowFile) }, `Keep using ${s.name}`)
      : el('div.row2', null,
        el('button.primary', { id: 'file-save', onclick: attempt(saveCopy) }, 'Save a copy'),
        el('button', { id: 'file-open', onclick: () => $('diary-file').click() }, 'Open a file')),
    canChooseFile() && !s.needsPermission && el('button.link', { id: 'file-choose', onclick: attempt(s.chosen ? forgetFile : chooseFile) },
      s.chosen ? 'Stop keeping it in my files' : 'Keep it in my files, always up to date'));
}
on('file', () => { if (!$('view-more').hidden) renderYourFile(); });

/** Say what is in the file before anything happens to this diary. */
export async function openDiaryText(name, text) {
  let file;
  try { file = readDiary(text); } catch (err) {
    openSheet({ title: 'Cannot open this', body: el('div.stack', null, el('p', null, err.message), el('button.primary.wide', { onclick: () => closeSheet() }, 'OK')) });
    return;
  }
  const { history } = file.stores;
  const days = [...new Set(history.map((e) => e.date))].sort();
  const span = !days.length ? '' : days.length === 1 ? fmt.date(days[0]) : `${fmt.date(days[0])} to ${fmt.date(days.at(-1))}`;
  const empty = !(await listMeals(1)).length;
  const go = (merge) => attempt(async () => {
    const undo = await importDiary(text, { merge });
    closeSheet({ all: true });
    toast(`${history.length.toLocaleString()} foods opened`, { ms: 8000, action: 'Undo', onAction: undo });
  });
  openSheet({
    title: name,
    body: el('div.stack', { id: 'import-preview' },
      el('div', null, el('div.big-figure', null, days.length.toLocaleString()),
        el('p.figure-note', null, `${days.length === 1 ? 'day' : 'days'}, ${history.length.toLocaleString()} foods${span ? `. ${span}` : ''}`)),
      file.skipped.length > 0 && el('p.muted.tiny', null, `${file.skipped.length} ${file.skipped.length === 1 ? 'line' : 'lines'} left out. Line ${file.skipped[0].line}: ${file.skipped[0].why}.`),
      empty
        ? el('button.primary.wide', { id: 'import-replace', onclick: go(false) }, 'Open this diary')
        : [
          el('button.primary.wide', { id: 'import-merge', onclick: go(true) }, 'Add to my diary'),
          el('button.wide', { id: 'import-replace', onclick: go(false) }, 'Use this instead of mine')]),
  });
}
