// Minimal zip writer for synthetic test fixtures (no zip64, no extra fields).
// Every entry gets the same fixed DOS date so the output is byte-identical on every run.
import { crc32, deflateRawSync } from 'node:zlib';

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const VERSION = 20;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const MAX_ENTRIES = 0xffff;
// 2019-01-01 00:00:00 in MS-DOS format.
const DOS_TIME = 0;
const DOS_DATE = ((2019 - 1980) << 9) | (1 << 5) | 1;
const DOS_DIRECTORY = 0x10;

function localHeader(name, method, crc, compressedSize, size) {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(LOCAL_SIGNATURE, 0);
  header.writeUInt16LE(VERSION, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(method, 8);
  header.writeUInt16LE(DOS_TIME, 10);
  header.writeUInt16LE(DOS_DATE, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(compressedSize, 18);
  header.writeUInt32LE(size, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, name]);
}

function centralHeader(name, method, crc, compressedSize, size, offset, isDirectory) {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(CENTRAL_SIGNATURE, 0);
  header.writeUInt16LE(VERSION, 4);
  header.writeUInt16LE(VERSION, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt16LE(method, 10);
  header.writeUInt16LE(DOS_TIME, 12);
  header.writeUInt16LE(DOS_DATE, 14);
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(compressedSize, 20);
  header.writeUInt32LE(size, 24);
  header.writeUInt16LE(name.length, 28);
  // Extra length, comment length, disk number and internal attributes stay 0.
  header.writeUInt32LE(isDirectory ? DOS_DIRECTORY : 0, 38);
  header.writeUInt32LE(offset, 42);
  return Buffer.concat([header, name]);
}

function endRecord(count, centralSize, centralOffset) {
  const record = Buffer.alloc(22);
  record.writeUInt32LE(END_SIGNATURE, 0);
  record.writeUInt16LE(count, 8);
  record.writeUInt16LE(count, 10);
  record.writeUInt32LE(centralSize, 12);
  record.writeUInt32LE(centralOffset, 16);
  return record;
}

/**
 * Builds a zip archive in memory.
 * @param {{ name: string, data?: Uint8Array, deflate?: boolean }[]} entries
 *   A name ending in "/" is a directory entry. Names are written as given, so unsafe
 *   names such as "../evil.fit" are kept on purpose.
 * @returns {Buffer}
 */
export function makeZip(entries) {
  if (entries.length > MAX_ENTRIES) throw new Error('Too many entries for a zip without zip64');
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.data ?? []);
    const method = entry.deflate === true ? METHOD_DEFLATE : METHOD_STORE;
    const body = method === METHOD_DEFLATE ? deflateRawSync(raw, { level: 9 }) : raw;
    const crc = crc32(raw);
    const local = localHeader(name, method, crc, body.length, raw.length);
    const isDirectory = entry.name.endsWith('/');
    centrals.push(centralHeader(name, method, crc, body.length, raw.length, offset, isDirectory));
    locals.push(local, body);
    offset += local.length + body.length;
  }
  const central = Buffer.concat(centrals);
  return Buffer.concat([...locals, central, endRecord(entries.length, central.length, offset)]);
}
