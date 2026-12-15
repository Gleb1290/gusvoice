import { createReadStream, existsSync, openAsBlob, readdirSync, statSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

// The same location relative to src/ under tsx and dist/ in the container.
const directory = fileURLToPath(new URL('../year-review/', import.meta.url));
const scenes = new Set(['outside', 'inside', 'chart', 'gears', 'lamp', 'pass', 'clock', 'cape', 'luck', 'ending', 'effects']);
const types = new Map([['.png', 'image/png'], ['.webp', 'image/webp'], ['.mp3', 'audio/mpeg']]);

function mediaFile(path: string, type: string) {
  return { type, length: statSync(path).size, stream: createReadStream(path) };
}

export function reviewLibrary(root: string) {
  const film = join(root, 'home', 'film.mp4');
  const song = join(root, 'home', 'song.mp3');
  const full = existsSync(film) && existsSync(song);
  return {
    full,
    async open(pack: string) {
      if (pack === 'score') return mediaFile(join(root, 'score.mp3'), 'audio/mpeg');
      if (full && pack === 'film') return mediaFile(film, 'video/mp4');
      if (full && pack === 'song') return mediaFile(song, 'audio/mpeg');
      if (!scenes.has(pack)) return null;

      // One standard multipart response per scene. Files stay on disk while streaming.
      const folder = join(root, pack);
      const data = new FormData();
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const ext = extname(entry.name);
        const type = types.get(ext);
        if (!entry.isFile() || !type || (pack === 'effects') !== (ext === '.mp3')) continue;
        data.set(basename(entry.name, ext), await openAsBlob(join(folder, entry.name), { type }), entry.name);
      }
      const response = new Response(data);
      return { type: response.headers.get('content-type')!, stream: Readable.fromWeb(response.body!) };
    },
  };
}

export const yearReviewMedia = reviewLibrary(directory);
export const hasYearReviewMedia = yearReviewMedia.full;
