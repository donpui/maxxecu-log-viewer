// Parser for MaxxECU log packages.
//
// .MaxxECU-Zip-log  = ZIP archive containing:
//   *.maxxlog          LZ4 frame wrapping the binary log (format below)
//   *.LogMetaData      "Key=Value" lines, e.g. LogRate=0.02 (seconds per row)
//   *.MaxxECU-save     UTF-16 XML of the tune embedded at log time
//
// Decompressed .maxxlog:
//   u32 channelCount, u32 rowCount
//   channelCount × { u8 nameLen, nameLen bytes "Name [id]", f32 scale }
//   channelCount × rowCount × i16   (column-major, little-endian; value = raw × scale)

import { unzipSync, zipSync } from 'fflate';
import { decompressLz4Frame, isLz4Frame } from './lz4.ts';
import { channelInfo } from './channels.ts';

export interface Channel {
  name: string; // without the "[id]" suffix
  id: number | null; // MaxxECU internal channel id
  label: string; // original label
  scale: number;
  data: Float32Array;
  unit: string;
  decimals: number;
}

export interface TuneInfo {
  softwareVersion?: string;
  firmware?: string;
  hardware?: string;
  serial?: string;
  editTime?: string;
}

export interface MaxxLog {
  fileName: string;
  rows: number;
  logRate: number; // seconds per row
  time: Float64Array; // seconds from start
  channels: Channel[];
  meta: Record<string, string>;
  tune: TuneInfo | null;
  source?: File; // the file it came from, kept for sharing
}

const LABEL_RE = /^(.*?)\s*\[(\d+)\]\s*$/;

export function parseMaxxlogBinary(
  raw: Uint8Array,
  fileName = 'log',
  meta: Record<string, string> = {},
  tune: TuneInfo | null = null,
): MaxxLog {
  if (isLz4Frame(raw)) raw = decompressLz4Frame(raw);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw.length < 8) throw new Error('File too short to be a MaxxECU log');
  const nc = dv.getUint32(0, true);
  const nr = dv.getUint32(4, true);
  if (nc === 0 || nc > 4096) throw new Error(`Implausible channel count ${nc}`);

  let p = 8;
  const headers: { label: string; scale: number }[] = [];
  const latin1 = new TextDecoder('latin1');
  for (let i = 0; i < nc; i++) {
    const len = raw[p++];
    const label = latin1.decode(raw.subarray(p, p + len));
    p += len;
    headers.push({ label, scale: dv.getFloat32(p, true) });
    p += 4;
  }
  const expected = p + nc * nr * 2;
  if (raw.length < expected) {
    throw new Error(`Log truncated: expected ${expected} bytes, got ${raw.length}`);
  }

  const channels: Channel[] = headers.map((h, ci) => {
    const data = new Float32Array(nr);
    const base = p + ci * nr * 2;
    // Round to the precision implied by scale to kill float noise (0.1 → 0.10000000149).
    const decimals = decimalsFor(h.scale);
    const k = 10 ** decimals;
    for (let r = 0; r < nr; r++) {
      data[r] = Math.round(dv.getInt16(base + r * 2, true) * h.scale * k) / k;
    }
    const m = LABEL_RE.exec(h.label);
    const name = m ? m[1] : h.label;
    return {
      name,
      id: m ? Number(m[2]) : null,
      label: h.label,
      scale: h.scale,
      data,
      unit: channelInfo(name) ? (channelInfo(name)!.unit ?? '') : guessUnit(name),
      decimals,
    };
  });

  const logRate = Number(meta.LogRate) > 0 ? Number(meta.LogRate) : 0.02;
  const time = buildTime(channels, nr, logRate);

  return { fileName, rows: nr, logRate, time, channels, meta, tune };
}

/** Time axis: cumulative "Log Timestamp" (per-row delta in ms) if sane, else rows × logRate. */
function buildTime(channels: Channel[], nr: number, logRate: number): Float64Array {
  const time = new Float64Array(nr);
  const ts = channels.find((c) => c.name.toLowerCase() === 'log timestamp');
  if (ts && nr > 1) {
    let sum = 0;
    let ok = true;
    for (let r = 1; r < nr; r++) {
      const d = ts.data[r];
      if (!(d > 0 && d < logRate * 1000 * 20)) {
        ok = false;
        break;
      }
      sum += d / 1000;
      time[r] = sum;
    }
    if (ok) return time;
  }
  for (let r = 0; r < nr; r++) time[r] = r * logRate;
  return time;
}

export function parseZipLog(bytes: Uint8Array, fileName: string): MaxxLog[] {
  const files = unzipSync(bytes, {
    // Skip giant tune file body only if not needed; we do read its header.
    filter: () => true,
  });
  const names = Object.keys(files);
  const metaName = names.find((n) => n.toLowerCase().endsWith('.logmetadata'));
  const meta = metaName ? parseMeta(new TextDecoder().decode(files[metaName])) : {};
  const tuneName = names.find(isTuneFile);
  const tune = tuneName ? parseTuneInfo(files[tuneName]) : null;

  const logs = names.filter((n) => n.toLowerCase().endsWith('.maxxlog'));
  if (logs.length === 0) throw new Error('No .maxxlog found inside archive');
  return logs.map((n) =>
    parseMaxxlogBinary(files[n], logs.length > 1 ? n : fileName, meta, tune),
  );
}

export function parseAnyLog(bytes: Uint8Array, fileName: string): MaxxLog[] {
  if (isZip(bytes)) return parseZipLog(bytes, fileName);
  return [parseMaxxlogBinary(bytes, fileName)];
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;
const isTuneFile = (name: string) => name.toLowerCase().endsWith('.maxxecu-save');

/** Whether the file embeds the ECU tune, which also holds the ECU serial. */
export function hasTune(bytes: Uint8Array): boolean {
  let found = false;
  if (isZip(bytes)) {
    unzipSync(bytes, {
      filter: (f) => {
        found ||= isTuneFile(f.name);
        return false; // only the names matter, so unpack nothing
      },
    });
  }
  return found;
}

/** The same log package with the embedded tune left out. */
export function withoutTune(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (!hasTune(bytes)) return bytes;
  return zipSync(unzipSync(bytes, { filter: (f) => !isTuneFile(f.name) }));
}

function parseMeta(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function parseTuneInfo(bytes: Uint8Array): TuneInfo | null {
  // Only the <Fileinfo> block near the top matters; decode the first few KB.
  const head = bytes.subarray(0, 8192);
  const utf16 = head[0] === 0x3c && head[1] === 0x00;
  const bomLE = head[0] === 0xff && head[1] === 0xfe;
  const text = new TextDecoder(utf16 || bomLE ? 'utf-16le' : 'utf-8').decode(head);
  const tag = (t: string) => new RegExp(`<${t}>([^<]*)</${t}>`, 'i').exec(text)?.[1]?.trim();
  const info: TuneInfo = {
    softwareVersion: tag('Softwareversion'),
    firmware: tag('ECUFWVersion'),
    hardware: tag('EcuHWType'),
    serial: tag('ECUSerial'),
    editTime: tag('Edittime'),
  };
  return Object.values(info).some(Boolean) ? info : null;
}

function decimalsFor(scale: number): number {
  if (!(scale > 0) || scale >= 1) return 0;
  return Math.min(6, Math.max(0, Math.ceil(-Math.log10(scale) - 1e-9)));
}

function guessUnit(name: string): string {
  const n = name.toLowerCase();
  if (n === 'rpm') return 'rpm';
  if (n.includes('lambda')) return 'λ';
  if (n.startsWith('afr')) return 'AFR';
  if (n.includes('temp')) return '°C';
  if (n.includes('voltage')) return 'V';
  if (n === 'map' || n.includes('pressure')) return 'kPa';
  if (n.includes('timestamp')) return 'ms';
  if (n.includes('runtime')) return 's';
  if (n.includes('ignition') || n.includes('angle')) return '°';
  if (n.includes('tps rate')) return '%/s';
  if (
    n.includes('throttle') ||
    n.includes('duty') ||
    n.includes('trim') ||
    n.includes('correction') ||
    n.includes('enrichment') ||
    n.includes('ve') ||
    n.includes('error')
  )
    return '%';
  return '';
}

export function toCsv(log: MaxxLog, from = 0, to = log.rows - 1): string {
  const head = ['Time (s)', ...log.channels.map((c) => c.label)].join(',');
  const lines = [head];
  for (let r = from; r <= to; r++) {
    const row = [log.time[r].toFixed(3)];
    for (const c of log.channels) row.push(c.data[r].toFixed(c.decimals));
    lines.push(row.join(','));
  }
  return lines.join('\n');
}
