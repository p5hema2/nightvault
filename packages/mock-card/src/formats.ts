/**
 * Tiny but well-formed media files that carry a recorded file's tags, built byte by byte so the mock
 * needs no tool and no dependency to write them. Each builder answers to how ExifTool READS the
 * format (lib/Image/ExifTool/*.pm), because ExifTool's reading is the contract the recorded rows
 * were taken with.
 *
 * Every file also carries a `note` (the card and the path) in a place no recorded tag comes from,
 * so no two mock files share their bytes: the importer's hash checks would otherwise see the two
 * tracks of one X8 take as duplicates.
 */

import type { TagValue } from './card.ts';

type Tags = Record<string, TagValue>;

const ascii = (s: string) => Buffer.from(s, 'latin1');

function u16be(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
}

function u32be(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

/** `2026:09:27 01:53:58.558+02:00` -> its stamp, sub-seconds and zone. */
function splitStamp(value: TagValue | undefined) {
  const m = /^(\d{4}:\d\d:\d\d \d\d:\d\d:\d\d)(?:\.(\d+))?([+-]\d\d:\d\d)?$/.exec(
    String(value ?? ''),
  );
  return m ? { stamp: m[1]!, subSec: m[2], zone: m[3] } : undefined;
}

// ---------------------------------------------------------------------------------------------
// EXIF (a little-endian TIFF block): IFD0 with Make and Model, an Exif IFD with the time tags.

interface IfdEntry {
  tag: number;
  value: string | number;
}

function tiff(ifd0: IfdEntry[], exif: IfdEntry[]): Buffer {
  const ifdSize = (n: number) => 2 + n * 12 + 4;
  // IFD0 also holds the pointer to the Exif IFD.
  const ifd0Offset = 8;
  const exifOffset = ifd0Offset + ifdSize(ifd0.length + 1);
  let dataOffset = exifOffset + ifdSize(exif.length);
  const data: Buffer[] = [];

  const ifd = (entries: IfdEntry[], next: number) => {
    const b = Buffer.alloc(ifdSize(entries.length));
    b.writeUInt16LE(entries.length, 0);
    [...entries]
      .sort((a, c) => a.tag - c.tag)
      .forEach((e, i) => {
        const at = 2 + i * 12;
        b.writeUInt16LE(e.tag, at);
        if (typeof e.value === 'number') {
          b.writeUInt16LE(4, at + 2); // LONG
          b.writeUInt32LE(1, at + 4);
          b.writeUInt32LE(e.value, at + 8);
          return;
        }
        const bytes = Buffer.concat([ascii(e.value), Buffer.from([0])]);
        b.writeUInt16LE(2, at + 2); // ASCII
        b.writeUInt32LE(bytes.length, at + 4);
        if (bytes.length <= 4) {
          bytes.copy(b, at + 8);
        } else {
          b.writeUInt32LE(dataOffset, at + 8);
          const padded = bytes.length % 2 ? Buffer.concat([bytes, Buffer.from([0])]) : bytes;
          data.push(padded);
          dataOffset += padded.length;
        }
      });
    b.writeUInt32LE(next, b.length - 4);
    return b;
  };

  const header = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]);
  const first = ifd([...ifd0, { tag: 0x8769, value: exifOffset }], 0);
  const second = ifd(exif, 0);
  return Buffer.concat([header, first, second, ...data]);
}

/** The EXIF block of a Lumix or GoPro photo or a Lumix video, from its recorded row. */
function exifFor(tags: Tags, size?: { width: number; height: number }, serial?: string): Buffer {
  const ifd0: IfdEntry[] = [];
  if (tags.Make !== undefined) ifd0.push({ tag: 0x010f, value: String(tags.Make) });
  if (tags.Model !== undefined) ifd0.push({ tag: 0x0110, value: String(tags.Model) });

  const exif: IfdEntry[] = [];
  // The composites SubSecDateTimeOriginal and SubSecCreateDate are rebuilt by ExifTool from a plain
  // date, a sub-second tag and an offset tag; the recorded composite is where the latter two come from.
  const original = splitStamp(tags.SubSecDateTimeOriginal);
  const created = splitStamp(tags.SubSecCreateDate);
  const dto = tags.DateTimeOriginal ?? original?.stamp;
  const cd = tags.CreateDate ?? created?.stamp;
  const offsetOriginal = tags.OffsetTimeOriginal ?? original?.zone;
  if (dto !== undefined) exif.push({ tag: 0x9003, value: String(dto) });
  if (cd !== undefined) exif.push({ tag: 0x9004, value: String(cd) });
  if (offsetOriginal !== undefined) exif.push({ tag: 0x9011, value: String(offsetOriginal) });
  if (created?.zone) exif.push({ tag: 0x9012, value: created.zone });
  if (original?.subSec) exif.push({ tag: 0x9291, value: original.subSec });
  if (created?.subSec) exif.push({ tag: 0x9292, value: created.subSec });
  if (size) {
    exif.push({ tag: 0xa002, value: size.width });
    exif.push({ tag: 0xa003, value: size.height });
  }
  if (serial !== undefined) exif.push({ tag: 0xa431, value: serial }); // SerialNumber
  return tiff(ifd0, exif);
}

function imageSize(tags: Tags): { width: number; height: number } | undefined {
  const m = /^(\d+)x(\d+)$/.exec(String(tags.ImageSize ?? ''));
  return m ? { width: Number(m[1]), height: Number(m[2]) } : undefined;
}

// ---------------------------------------------------------------------------------------------
// JPEG

function segment(marker: number, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from([0xff, marker]), u16be(payload.length + 2), payload]);
}

/**
 * A mid-grey baseline greyscale JPEG at the recorded pixel size, because ExifTool's `ImageSize` for
 * a JPEG is the frame header's, not an EXIF tag. It stays small by giving both Huffman tables ONE
 * one-bit code — DC "no change" and AC "end of block" — so each 8x8 block costs two zero bits:
 * 6000x4000 is 375 000 blocks, about 94 kB, and decodes everywhere.
 */
export function jpeg(tags: Tags, note: string, serial?: string): Buffer {
  const size = imageSize(tags) ?? { width: 8, height: 8 };
  const dqt = Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1)]);
  const sof = Buffer.concat([
    Buffer.from([8]),
    u16be(size.height),
    u16be(size.width),
    Buffer.from([1, 1, 0x11, 0]),
  ]);
  const oneCodeTable = (tableClass: number) =>
    Buffer.concat([
      Buffer.from([tableClass << 4]),
      Buffer.from([1]),
      Buffer.alloc(15),
      Buffer.from([0]),
    ]);
  const dht = Buffer.concat([oneCodeTable(0), oneCodeTable(1)]);
  const sos = Buffer.from([1, 1, 0x00, 0, 63, 0]);
  const blocks = Math.ceil(size.width / 8) * Math.ceil(size.height / 8);
  const bits = blocks * 2;
  const scan = Buffer.alloc(Math.ceil(bits / 8));
  // The last byte is padded with one bits, as the standard asks.
  if (bits % 8) scan[scan.length - 1] = (1 << (8 - (bits % 8))) - 1;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe1, Buffer.concat([ascii('Exif\0\0'), exifFor(tags, size, serial)])),
    segment(0xfe, ascii(note)),
    segment(0xdb, dqt),
    segment(0xc0, sof),
    segment(0xc4, dht),
    segment(0xda, sos),
    scan,
    Buffer.from([0xff, 0xd9]),
  ]);
}

// ---------------------------------------------------------------------------------------------
// MP4

function box(type: string, ...payload: Buffer[]): Buffer {
  const body = Buffer.concat(payload);
  return Buffer.concat([u32be(body.length + 8), ascii(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...payload: Buffer[]): Buffer {
  return box(type, u32be((version << 24) | flags), ...payload);
}

/** Seconds between 1904-01-01 (QuickTime's epoch) and 1970-01-01. */
const QUICKTIME_EPOCH = 2082844800;

/** A QuickTime date: the recorded value IS UTC, as the camera wrote it, so it is not converted. */
function quickTimeSeconds(value: TagValue | undefined): number {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(String(value ?? ''));
  if (!m) return 0;
  const [, y, mo, d, h, mi, s] = m;
  return Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!) / 1000 + QUICKTIME_EPOCH;
}

/**
 * The first movie timescale that holds `seconds` exactly, as the camera's did: a Lumix counts in
 * 1/1000 s, a GoPro in 1/90000 (`9.94326666666667` is 894894 ticks), an Osmo 360 finer still.
 */
function timescaleFor(seconds: number): number {
  for (const scale of [1000, 90_000, 100_000]) {
    if (Math.abs(seconds * scale - Math.round(seconds * scale)) < 1e-4) return scale;
  }
  return 100_000;
}

const MATRIX = Buffer.concat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32be));

/** Panasonic's `udta/PANA` atom, where ExifTool's Panasonic::PANA table finds a JPEG-like
 * `FFD8 FFE1 … Exif` at offset 0x10: the EXIF block with local time, `Make`, `Model`, the serial. */
function pana(tags: Tags, serial?: string): Buffer {
  const exif = Buffer.concat([ascii('Exif\0\0'), exifFor(tags, undefined, serial)]);
  const head = Buffer.concat([
    Buffer.alloc(0x10),
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    u16be(exif.length + 2),
    exif,
  ]);
  // The table also reads 0x600 bytes at 0x40 to look for a thumbnail, and warns on a shorter
  // atom; the camera's is far longer, so pad to where that read ends.
  return box('PANA', head, Buffer.alloc(Math.max(0, 0x640 - head.length)));
}

/** One GPMF entry: a four-character key, a type, the size of one sample, the count, padded to 4. */
function gpmf(key: string, type: string, payload: Buffer, sampleSize = 1): Buffer {
  const header = Buffer.concat([ascii(key), ascii(type), Buffer.from([sampleSize])]);
  const count = u16be(payload.length / sampleSize);
  const pad = Buffer.alloc((4 - (payload.length % 4)) % 4);
  return Buffer.concat([header, count, payload, pad]);
}

/** A GoPro clip's `udta/GPMF`: its device entry with `MINF` (the model) and `CASN` (the serial). */
function goproGpmf(tags: Tags, serial?: string): Buffer {
  const entries = [gpmf('MINF', 'c', ascii(String(tags.Model ?? '')))];
  if (serial !== undefined) entries.push(gpmf('CASN', 'c', ascii(serial)));
  return box('GPMF', gpmf('DEVC', '\0', Buffer.concat(entries)));
}

/** A DJI clip's `udta/meta/ilst`, where ExifTool reads `Encoder` from the `©too` item. */
function djiItems(tags: Tags): Buffer {
  const encoder = Buffer.concat([u32be(1), u32be(0), Buffer.from(String(tags.Encoder), 'utf8')]);
  return fullBox(
    'meta',
    0,
    0,
    fullBox('hdlr', 0, 0, u32be(0), ascii('mdir'), ascii('appl'), Buffer.alloc(9)),
    box('ilst', box('\xa9too', box('data', encoder))),
  );
}

/** A protobuf string field. */
const protoString = (field: number, text: string): Buffer =>
  Buffer.concat([Buffer.from([(field << 3) | 2, text.length]), ascii(text)]);

/**
 * DJI's own record at the start of `mdat`, which ExifTool does not decode: a protobuf message
 * named by its schema (field 1), with versions (2, 3), the serial number (5), the firmware (6) and
 * the model (10), as the Pocket 3 and the Osmo 360 write it. The versions and the firmware are
 * made up, as the serial is.
 */
function djiRecord(tags: Tags, serial: string): Buffer {
  const pocket = /pocket/i.test(String(tags.Encoder));
  const message = Buffer.concat([
    protoString(1, pocket ? 'dvtm_PP-101.proto' : 'dvtm_oq101.proto'),
    protoString(2, '01.00.00'),
    protoString(3, '1.0.0'),
    protoString(5, serial),
    protoString(6, '01.00.00.00'),
    protoString(10, String(tags.Encoder)),
  ]);
  return Buffer.concat([Buffer.from([0x0a, message.length + 2, 0x0a, message.length]), message]);
}

/**
 * An MP4 as ExifTool reads one: `CreateDate` from `mvhd` and `MediaCreateDate` from the track's
 * `mdhd` (both UTC, as recorded), `Duration` from `mvhd`, `ImageSize` from `tkhd`,
 * `VideoFrameRate` from the time-to-sample table — and in `udta` what its device writes there: a
 * Lumix the EXIF block of Panasonic's `PANA` atom, a GoPro its `GPMF` (`Model`, the serial), a DJI
 * camera its `Encoder` item, with its serial in DJI's own record at the start of `mdat`.
 *
 * It holds no video frames: there is no encoder here (no ffmpeg, a legal decision — CLAUDE.md), so
 * it does not play. The importer reads, sorts, names and copies it, which is all it is for.
 */
export function mp4(tags: Tags, note: string, serial?: string): Buffer {
  const created = quickTimeSeconds(tags.MediaCreateDate);
  const duration = Number(tags.Duration ?? 0);
  const fps = Number(tags.VideoFrameRate ?? 25);
  const size = imageSize(tags) ?? { width: 0, height: 0 };
  const movieScale = timescaleFor(duration);
  // The frame rate is samples * mediaScale / total delta: one sample of delta `frameDelta`.
  const frameDelta = Math.abs(fps * 1000 - Math.round(fps * 1000)) < 1e-6 ? 1000 : 1001;
  const mediaScale = Math.round(fps * frameDelta);

  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32be(created),
    u32be(created),
    u32be(movieScale),
    u32be(Math.round(duration * movieScale)),
    u32be(0x10000),
    u16be(0x100),
    Buffer.alloc(10),
    MATRIX,
    Buffer.alloc(24),
    u32be(2),
  );
  const tkhd = fullBox(
    'tkhd',
    0,
    3,
    u32be(created),
    u32be(created),
    u32be(1),
    Buffer.alloc(4),
    u32be(Math.round(duration * movieScale)),
    Buffer.alloc(8),
    Buffer.alloc(8), // layer, alternate group, volume, reserved
    MATRIX,
    u32be(size.width * 0x10000),
    u32be(size.height * 0x10000),
  );
  const mdhd = fullBox(
    'mdhd',
    0,
    0,
    u32be(created),
    u32be(created),
    u32be(mediaScale),
    u32be(Math.round(duration * mediaScale)),
    u16be(0x55c4), // 'und'
    u16be(0),
  );
  const hdlr = fullBox('hdlr', 0, 0, u32be(0), ascii('vide'), Buffer.alloc(12), ascii('Video\0'));
  const stbl = box(
    'stbl',
    fullBox('stsd', 0, 0, u32be(0)),
    fullBox('stts', 0, 0, u32be(1), u32be(1), u32be(frameDelta)),
    fullBox('stsc', 0, 0, u32be(0)),
    fullBox('stsz', 0, 0, u32be(0), u32be(0)),
    fullBox('stco', 0, 0, u32be(0)),
  );
  const minf = box(
    'minf',
    fullBox('vmhd', 0, 1, Buffer.alloc(8)),
    box('dinf', fullBox('dref', 0, 0, u32be(1), fullBox('url ', 0, 1))),
    stbl,
  );
  const dji = tags.Encoder !== undefined;
  const gopro = !dji && /^HERO\d/i.test(String(tags.Model ?? ''));
  const udta = dji ? djiItems(tags) : gopro ? goproGpmf(tags, serial) : pana(tags, serial);
  const moov = box(
    'moov',
    mvhd,
    box('trak', tkhd, box('mdia', mdhd, hdlr, minf)),
    box('udta', udta),
  );
  const mdat = box('mdat', dji && serial !== undefined ? djiRecord(tags, serial) : Buffer.alloc(0));
  const ftyp = box('ftyp', ascii('mp42'), u32be(0), ascii('mp42isom'));
  // As the cameras lay them out: a Lumix writes `moov` first, a DJI or GoPro camera `mdat` first,
  // with `moov` after the frames — where ExifTool's `-fast2` no longer looks.
  return Buffer.concat(
    dji || gopro
      ? [ftyp, mdat, box('free', ascii(note)), moov]
      : [ftyp, moov, box('free', ascii(note)), mdat],
  );
}

// ---------------------------------------------------------------------------------------------
// WAV

function chunk(id: string, body: Buffer, declaredLength = body.length): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 'latin1');
  header.writeUInt32LE(declaredLength, 4);
  const pad = body.length % 2 ? Buffer.from([0]) : Buffer.alloc(0);
  return Buffer.concat([header, body, pad]);
}

function fixed(s: string, length: number): Buffer {
  const b = Buffer.alloc(length);
  b.write(s, 0, 'latin1');
  return b;
}

/** How much real silence a mock WAV holds. */
const WAV_SECONDS = 0.1;

/**
 * A BWF WAV as the X8 writes one: `fmt ` with the recorded rate, channels and bits, and a `bext`
 * chunk whose origination date and time are the take's END and whose `TimeReference` is its start
 * in samples since midnight of the day the set began (it runs past 24 h, and past 2^32).
 *
 * The `data` chunk DECLARES the recorded length but holds only a tenth of a second of silence.
 * ExifTool's `Duration` for a WAV is that declared length / bytes per second (RIFF.pm, `Duration2`,
 * `RIFFDataLen`), and the X8's start date is `DateTimeOriginal − Duration`, so a short declared
 * length would move takes that began before midnight onto the wrong day. A reader takes the file
 * for a recording cut short, which every player tolerates.
 */
export function wav(tags: Tags, note: string): Buffer {
  const rate = Number(tags.SampleRate ?? 48000);
  const channels = Number(tags.NumChannels ?? 2);
  const bits = Number(tags.BitsPerSample ?? 24);
  const blockAlign = channels * (bits / 8);

  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // PCM
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE(rate * blockAlign, 8);
  fmt.writeUInt16LE(blockAlign, 12);
  fmt.writeUInt16LE(bits, 14);

  const end = splitStamp(tags.DateTimeOriginal);
  const [date = '', time = ''] = end ? end.stamp.split(' ') : [];
  const timeReference = Number(tags.TimeReference ?? 0);
  const bext = Buffer.concat([
    fixed('', 256), // Description
    fixed(String(tags.Originator ?? ''), 32),
    fixed('', 32), // OriginatorReference
    fixed(date.replaceAll(':', '-'), 10),
    fixed(time, 8),
    Buffer.alloc(8),
    Buffer.alloc(2 + 64 + 10 + 180), // version, UMID, loudness, reserved
  ]);
  bext.writeUInt32LE(timeReference % 2 ** 32, 338);
  bext.writeUInt32LE(Math.floor(timeReference / 2 ** 32), 342);
  bext.writeUInt16LE(1, 346); // BWF version

  const declared = Math.round(Number(tags.Duration ?? 0) * rate) * blockAlign;
  const silence = Buffer.alloc(Math.round(WAV_SECONDS * rate) * blockAlign);
  const body = Buffer.concat([
    ascii('WAVE'),
    chunk('fmt ', fmt),
    chunk('bext', bext),
    chunk('JUNK', ascii(note)),
    chunk('data', silence, Math.max(declared, silence.length)),
  ]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(body.length - silence.length + Math.max(declared, silence.length), 4);
  return Buffer.concat([riff, body]);
}

/** Content for a file that is not media: it only has to exist, with its name and mtime. */
export function filler(note: string): Buffer {
  return ascii(`${note}\n`);
}
