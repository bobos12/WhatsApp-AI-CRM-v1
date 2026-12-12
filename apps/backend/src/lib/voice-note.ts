import { spawn } from 'child_process';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { logger } from './logger';
import { HttpError } from '../auth/authorize';

/** Audio types the Cloud API accepts. Browsers record webm (Chrome, Android) or mp4 (Safari). */
const META_AUDIO = new Set(['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg']);

const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG_BIN, args);
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`))));
  });
}

async function toOggOpus(buffer: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wa-voice-'));
  const input = path.join(dir, 'input');
  const output = path.join(dir, 'output.ogg');
  try {
    await writeFile(input, buffer);
    // Mono Opus in an Ogg container is what WhatsApp shows as a voice message
    // (with the waveform and mic icon) rather than as an audio file.
    await runFfmpeg(['-y', '-i', input, '-vn', '-map_metadata', '-1', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', output]);
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Make browser-recorded audio sendable on WhatsApp.
 *
 * The Cloud API refuses webm outright, and that is what Chrome and Android
 * record — the reason voice notes recorded fine but never sent. Voice notes are
 * always re-encoded to clean Ogg/Opus (browser-made Ogg too); other audio only
 * when Meta would refuse it.
 */
export async function prepareOutboundAudio(file: {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  isVoiceNote: boolean;
}): Promise<{ buffer: Buffer; mimetype: string; originalname: string }> {
  const mime = file.mimetype.split(';')[0].trim().toLowerCase();
  if (!mime.startsWith('audio/') && !(file.isVoiceNote && mime === 'video/webm')) return file;
  const accepted = META_AUDIO.has(mime);
  if (accepted && !file.isVoiceNote) {
    return { ...file, mimetype: mime };
  }

  try {
    const buffer = await toOggOpus(file.buffer);
    const base = path.basename(file.originalname, path.extname(file.originalname)) || 'voice-note';
    return { buffer, mimetype: 'audio/ogg', originalname: `${base}.ogg` };
  } catch (err) {
    logger.warn('voice_note.transcode_failed', {
      mime,
      error: err instanceof Error ? err.message : String(err),
    });
    // Safari's mp4 is still a valid WhatsApp audio message, just not a "voice" one.
    if (accepted) return { ...file, mimetype: mime };
    throw new HttpError(422, 'This voice note could not be prepared for WhatsApp. Please try recording again.', 'VOICE_TRANSCODE_FAILED');
  }
}
