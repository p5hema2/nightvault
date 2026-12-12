// @vitest-environment node
import { describe, it, expect, afterAll, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * The import view's preview reads only what the last read of a source found: `isReadMedia`, and
 * `app://preview/…`, which streams an audio take by its byte ranges as it does a video.
 */

type Handler = (request: { url: string; headers: Headers }) => Promise<Response>;
const handlers = new Map<string, Handler>();
vi.mock('electron', () => ({
  app: { isPackaged: false },
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    handle: vi.fn((scheme: string, handler: Handler) => handlers.set(scheme, handler)),
  },
  net: { fetch: vi.fn(async () => new Response('whole', { status: 200 })) },
}));

const { readCard, isReadMedia } = await import('../import');
const { registerProtocolHandlers } = await import('../protocol');
const { endExifTool } = await import('../exiftool');
/** The renderer's end of the format, by a path `tsc` does not follow (the node project stops at main). */
const APP_URL = path.resolve(__dirname, '../../renderer/src/lib/app-url.ts');
const { appUrlFor, previewUrlFor } = (await import(/* @vite-ignore */ APP_URL)) as {
  appUrlFor: (filePath: string) => string;
  previewUrlFor: (filePath: string) => string;
};

const roots: string[] = [];
afterAll(async () => {
  await endExifTool();
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
});

/** A card of one photo and one take, with a camera's database beside them, read. */
async function readMockCard(): Promise<{ card: string; photo: string; take: string }> {
  const root = await mkdtemp(path.join(tmpdir(), 'import-preview-'));
  roots.push(root);
  const card = path.join(root, 'card');
  const photo = path.join(card, 'DCIM', '100_PANA', 'P1000001.JPG');
  const take = path.join(card, 'SOUND', '261114_0050_MIX.wav');
  await mkdir(path.dirname(photo), { recursive: true });
  await mkdir(path.dirname(take), { recursive: true });
  await mkdir(path.join(card, 'PRIVATE'), { recursive: true });
  await writeFile(photo, 'not really a jpeg');
  await writeFile(take, Buffer.alloc(1000, 7));
  await writeFile(path.join(card, 'PRIVATE', 'FILEINFO.TBL'), 'database');
  const read = await readCard(card, () => undefined);
  expect(read.files.map((f) => f.path).sort()).toEqual([photo, take]);
  return { card, photo, take };
}

const get = (url: string, headers: Record<string, string> = {}): Promise<Response> => {
  registerProtocolHandlers();
  return handlers.get('app')!({ url, headers: new Headers(headers) });
};

describe('the preview of a read', () => {
  it('admits the media the read found and nothing else', async () => {
    const { card, photo, take } = await readMockCard();
    expect(isReadMedia(photo)).toBe(true);
    expect(isReadMedia(take)).toBe(true);
    expect(isReadMedia(path.join(card, 'PRIVATE', 'FILEINFO.TBL'))).toBe(false);
    expect(isReadMedia(path.join(tmpdir(), 'elsewhere.jpg'))).toBe(false);
  });

  it('serves app://preview only for those, and a take by its byte ranges', async () => {
    const { card, photo, take } = await readMockCard();
    expect((await get(previewUrlFor(photo))).status).toBe(200);
    expect((await get(previewUrlFor(path.join(card, 'PRIVATE', 'FILEINFO.TBL')))).status).toBe(403);
    expect((await get(previewUrlFor(path.join(tmpdir(), 'elsewhere.jpg')))).status).toBe(403);

    const whole = await get(previewUrlFor(take));
    expect(whole.headers.get('Accept-Ranges')).toBe('bytes');
    expect(whole.headers.get('Content-Type')).toBe('audio/wav');
    const part = await get(previewUrlFor(take), { range: 'bytes=500-' });
    expect(part.status).toBe(206);
    expect(part.headers.get('Content-Range')).toBe('bytes 500-999/1000');
    expect((await part.arrayBuffer()).byteLength).toBe(500);

    // The culler's own host stays as it was: any path.
    expect((await get(appUrlFor(path.join(tmpdir(), 'elsewhere.jpg')))).status).toBe(200);
  });
});
