// Minimal LZ4 frame decoder (https://github.com/lz4/lz4/blob/dev/doc/lz4_Frame_format.md).
// Handles independent and linked blocks; checksums are skipped, not verified.

const MAGIC = 0x184d2204;

export function isLz4Frame(buf: Uint8Array): boolean {
  return buf.length >= 4 && readU32(buf, 0) === MAGIC;
}

class Output {
  buf: Uint8Array;
  pos = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(size);
  }
  reserve(n: number) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
  }
}

export function decompressLz4Frame(src: Uint8Array): Uint8Array {
  if (!isLz4Frame(src)) throw new Error('Not an LZ4 frame');
  let p = 4;
  const flg = src[p++];
  p++; // BD byte
  if (flg >> 6 !== 1) throw new Error(`Unsupported LZ4 frame version ${flg >> 6}`);
  const blockChecksum = (flg >> 4) & 1;
  const hasContentSize = (flg >> 3) & 1;
  const hasDictId = flg & 1;

  let contentSize = 0;
  if (hasContentSize) {
    contentSize = readU32(src, p) + readU32(src, p + 4) * 2 ** 32;
    p += 8;
  }
  if (hasDictId) p += 4;
  p += 1; // header checksum

  const out = new Output(contentSize || src.length * 4 + 1024);

  while (p + 4 <= src.length) {
    const word = readU32(src, p);
    p += 4;
    if (word === 0) break; // EndMark
    const size = word & 0x7fffffff;
    if (word >>> 31) {
      out.reserve(size);
      out.buf.set(src.subarray(p, p + size), out.pos);
      out.pos += size;
    } else {
      decodeBlock(src, p, p + size, out);
    }
    p += size;
    if (blockChecksum) p += 4;
  }
  return out.buf.subarray(0, out.pos);
}

function decodeBlock(src: Uint8Array, start: number, end: number, out: Output) {
  let p = start;
  while (p < end) {
    const token = src[p++];
    let litLen = token >> 4;
    if (litLen === 15) {
      let b: number;
      do litLen += b = src[p++];
      while (b === 255);
    }
    out.reserve(litLen);
    out.buf.set(src.subarray(p, p + litLen), out.pos);
    out.pos += litLen;
    p += litLen;
    if (p >= end) break; // final sequence carries literals only

    const offset = src[p] | (src[p + 1] << 8);
    p += 2;
    let matchLen = token & 15;
    if (matchLen === 15) {
      let b: number;
      do matchLen += b = src[p++];
      while (b === 255);
    }
    matchLen += 4;
    let m = out.pos - offset;
    if (offset === 0 || m < 0) throw new Error('Corrupt LZ4 block');
    out.reserve(matchLen);
    const buf = out.buf;
    let o = out.pos;
    for (let i = 0; i < matchLen; i++) buf[o++] = buf[m++]; // overlap-safe
    out.pos = o;
  }
}

function readU32(b: Uint8Array, p: number): number {
  return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
}
