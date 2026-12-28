// Sharing a log through Magic Wormhole: the sender's tab waits while the other person opens the
// link, then the file goes across end-to-end encrypted. The code is in the link's #fragment, which
// browsers never send to a web server. Each link works once.
import type { Client } from 'wormhole-send';
import { hasTune, withoutTune } from './parser.ts';

// Both sides must use the same servers. They only ever see encrypted data.
const MAILBOX = import.meta.env.VITE_WORMHOLE_MAILBOX ?? 'wss://mailbox.mw.leastauthority.com/v1';
const RELAY = import.meta.env.VITE_WORMHOLE_RELAY ?? 'wss://relay.mw.leastauthority.com';
const RELAY_TCP = 'relay.mw.leastauthority.com:4001';

const CODE_RE = /^\d{1,40}(-[\p{L}\p{N}]+)+$/u;
const MAX_BYTES = 100 * 1024 * 1024;
const SLOW_AFTER = 15_000;

interface Hooks {
  /** The original file of the log on screen. */
  currentFile(): File | undefined;
  /** Opens a received file; false if it isn't a readable log. */
  openFile(file: File): Promise<boolean>;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let hooks: Hooks;
let file: File | undefined; // what the card offers to share
let active: AbortController | null = null; // the running transfer

export function setupShare(h: Hooks) {
  hooks = h;
  $('shareBtn').addEventListener('click', openCard);
  $('shareClose').addEventListener('click', closeCard);
  $('shareCreate').addEventListener('click', send);
  $('shareCopy').addEventListener('click', copyLink);
  $<HTMLInputElement>('shareLink').addEventListener('focus', (e) => (e.target as HTMLInputElement).select());
  window.addEventListener('beforeunload', (e) => {
    if (active) e.preventDefault();
  });
  window.addEventListener('hashchange', readLink);
  readLink();
}

// ---------------------------------------------------------------- card

/** Shows the card with a title and message, and only the named controls. */
function show(title: string, text: string, ...controls: ('shareTuneRow' | 'shareLinkRow' | 'shareCreate')[]) {
  $('shareCard').hidden = false;
  $('shareTitle').textContent = title;
  $('shareText').textContent = text;
  for (const id of ['shareTuneRow', 'shareLinkRow', 'shareCreate'] as const) $(id).hidden = !controls.includes(id);
  $('shareClose').textContent = active ? 'Cancel' : 'Close';
}

async function openCard() {
  if (active) return; // the card is already showing that transfer
  file = hooks.currentFile();
  if (!file) return;
  const tune = hasTune(new Uint8Array(await file.arrayBuffer()));
  $<HTMLInputElement>('shareTune').checked = false;
  $('shareCreate').textContent = 'Create link';
  const text = `${file.name} goes straight to the first person who opens the link, end-to-end encrypted.`;
  if (tune) show('Share this log', text, 'shareTuneRow', 'shareCreate');
  else show('Share this log', text, 'shareCreate');
}

function closeCard() {
  active?.abort(new Error('cancelled'));
  active = null;
  $('shareCard').hidden = true;
}

async function copyLink() {
  const btn = $('shareCopy');
  try {
    await navigator.clipboard.writeText($<HTMLInputElement>('shareLink').value);
    btn.textContent = 'Copied';
  } catch {
    $<HTMLInputElement>('shareLink').select();
    btn.textContent = 'Press Ctrl/⌘+C';
  }
  setTimeout(() => (btn.textContent = 'Copy'), 2000);
}

// ---------------------------------------------------------------- transfers

async function load() {
  const [lib, { keepAwake }] = await Promise.all([import('wormhole-send'), import('wormhole-send/web/awake.js')]);
  const client: Client = new lib.Client({
    rendezvousURL: MAILBOX,
    transitRelayURL: RELAY,
    transitRelayAddress: import.meta.env.VITE_WORMHOLE_RELAY ? undefined : RELAY_TCP,
    passPhraseComponentLength: 4, // nobody types these codes, so they can be longer than usual
  });
  return { ...lib, client, keepAwake };
}

/** Runs one transfer at a time, showing its failure unless the user cancelled it. */
async function run(title: string, retry: boolean, transfer: (signal: AbortSignal) => Promise<void>) {
  const ctl = new AbortController();
  active = ctl;
  let awake: ((on: boolean) => void) | undefined;
  try {
    show(title, 'Connecting…');
    awake = (await import('wormhole-send/web/awake.js')).keepAwake;
    if (ctl.signal.aborted) return;
    awake(true);
    await transfer(ctl.signal);
  } catch (e) {
    if (ctl.signal.aborted) return;
    active = null;
    $('shareCreate').textContent = 'Create a new link';
    if (retry) show(title, explain(e as Error), 'shareCreate');
    else show(title, explain(e as Error));
  } finally {
    // After a cancel, a newer transfer may already be running and own the wake lock.
    if (active === ctl || !active) {
      active = null;
      awake?.(false);
    }
  }
}

async function send() {
  const source = file;
  if (active || !source) return;
  const keepTune = $<HTMLInputElement>('shareTune').checked;
  await run('Share this log', true, async (signal) => {
    const { client, sendFile } = await load();
    signal.throwIfAborted();
    const outgoing = keepTune
      ? source
      : new File([withoutTune(new Uint8Array(await source.arrayBuffer()))], source.name);
    const { result } = await sendFile(client, outgoing, {
      signal,
      onCode(code) {
        if (signal.aborted) return;
        $<HTMLInputElement>('shareLink').value = shareUrl(code);
        show(
          'Waiting for the other person',
          'Send them this link and keep this tab open until they have the log. The link works once.',
          'shareLinkRow',
        );
      },
      progressFunc(sent, total) {
        if (!signal.aborted) show('Sending', percent(Number(sent), Number(total)));
      },
    });
    signal.throwIfAborted();
    if (!result.OK) throw result.Error;
    active = null;
    $('shareCreate').textContent = 'Share again';
    show('Sent', `${source.name} has arrived. The link no longer works.`, 'shareCreate');
  });
}

async function receiveLog(code: string) {
  const title = 'Receiving a shared log';
  await run(title, false, async (signal) => {
    const { client, receive, TransferType } = await load();
    signal.throwIfAborted();
    const slow = setTimeout(() => {
      if (!signal.aborted)
        show(title, 'Still waiting. The sender may have closed their tab, or the link was already used. If so, ask for a new link.');
    }, SLOW_AFTER);
    let offer;
    try {
      offer = await receive(client, code, { signal });
    } finally {
      clearTimeout(slow);
    }
    if (offer.Type !== TransferType.TransferFile) throw new Error('not a log');
    if (offer.TransferBytes > MAX_BYTES) {
      await offer.reject();
      throw new Error('too large');
    }
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let got = 0;
    await offer.save(async (stream) => {
      for await (const chunk of stream) {
        chunks.push(chunk);
        got += chunk.length;
        if (!signal.aborted) show(title, percent(got, offer.TransferBytes));
      }
    });
    signal.throwIfAborted();
    const received = new File(chunks, safeName(offer.Name));
    // Only a file that really is a log gets saved to this device.
    if (!(await hooks.openFile(received))) throw new Error('not a log');
    download(received);
    active = null;
    show('Log received', `${received.name} is open here and was saved to your downloads.`);
  });
}

// ---------------------------------------------------------------- links

function shareUrl(code: string): string {
  return new URL(`share/#${code}`, location.origin + rootPath()).href;
}

/** The app's own path. The dev server also answers at /share/, so drop that. */
function rootPath(): string {
  return location.pathname.replace(/share\/$/, '').replace(/[^/]*$/, '');
}

/** Starts receiving when the page was opened through a share link (public/share/ forwards here). */
function readLink() {
  let code = location.hash.slice(1);
  try {
    code = decodeURIComponent(code);
  } catch {
    /* not one of our links */
  }
  if (!CODE_RE.test(code) || active) return;
  history.replaceState(null, '', rootPath() + location.search); // a reload must not reuse the code
  whenVisible(() => {
    if (!active) receiveLog(code);
  });
}

/** A tab opened in the background must not use the link up before anyone looks at it. */
function whenVisible(action: () => void) {
  if (document.visibilityState === 'visible') return action();
  document.addEventListener('visibilitychange', () => whenVisible(action), { once: true });
}

// ---------------------------------------------------------------- helpers

/** The sender picks the name: drop invisible characters and paths, and insist on a log extension. */
function safeName(name: string): string {
  const clean = name
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .trim()
    .slice(-150);
  return /\.(MaxxECU-Zip-log|maxxlog|zip)$/i.test(clean) ? clean : `${clean || 'shared'}.MaxxECU-Zip-log`;
}

function download(f: File) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([f], { type: 'application/octet-stream' }));
  link.download = f.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function percent(done: number, total: number): string {
  return `${total ? Math.floor((done / total) * 100) : 100}%`;
}

function explain(e: Error): string {
  const m = e?.message ?? String(e);
  if (/not a log/.test(m)) return 'What arrived is not a MaxxECU log, so it was not saved.';
  if (/too large/.test(m)) return 'The file is too large to be a MaxxECU log, so it was declined.';
  if (/decrypt message failed/.test(m)) return "The link didn't match. Each link works once, so a new one is needed.";
  if (/crowded/.test(m)) return 'This link was already used. Ask for a new one.';
  if (/transfer (cancelled|rejected)/.test(m)) return 'The other person cancelled.';
  if (/mailbox connection|rendezvous connection|connection timeout/.test(m))
    return "Can't reach the sharing server. Check your connection and try again.";
  if (/transit relay|timeout waiting/.test(m)) return 'The connection dropped before the log arrived. A new link is needed.';
  return `Something went wrong: ${m.slice(0, 200)}`;
}
