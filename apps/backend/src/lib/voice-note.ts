import { spawn } from 'child_process';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { logger } from './logger';
import { HttpError } from '../auth/authorize';

/** Audio types the Cloud API accepts. Browsers record webm (Chrome, Android) or mp4 (Safari). */
const META_AUDIO = new Set(['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg']);

const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';

function runFfmpeg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG_BIN, args);
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(stderr) : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`))));
  });
}

async function toOggOpus(buffer: Buffer): Promise<{ buffer: Buffer; seconds: number; maxVolumeDb: number | null }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wa-voice-'));
  const input = path.join(dir, 'input');
  const output = path.join(dir, 'output.ogg');
  try {
    await writeFile(input, buffer);
    // Mono Opus in an Ogg container is what WhatsApp shows as a voice message
    // (with the waveform and mic icon) rather than as an audio file.
    // asetpts restarts the clock at 0. Browser webm starts a few ms before zero; carried into
    // the Ogg, that makes the first page's granule smaller than its samples (invalid under
    // RFC 7845), and Meta refuses the file: 131053 "media file scrutiny failed".
    const log = await runFfmpeg(['-nostdin', '-y', '-i', input, '-vn', '-map_metadata', '-1', '-af', 'asetpts=N/SR/TB,volumedetect', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', output]);
    const times = [...log.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const last = times[times.length - 1];
    const seconds = last ? Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]) : 0;
    const vol = log.match(/max_volume:\s*(-?[\d.]+) dB/);
    return { buffer: await readFile(output), seconds, maxVolumeDb: vol ? Number(vol[1]) : null };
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

  let converted: Awaited<ReturnType<typeof toOggOpus>>;
  try {
    converted = await toOggOpus(file.buffer);
  } catch (err) {
    logger.warn('voice_note.transcode_failed', {
      mime,
      bytes: file.buffer.length,
      error: err instanceof Error ? err.message : String(err),
    });
    // Safari's mp4 is still a valid WhatsApp audio message, just not a "voice" one.
    if (accepted) return { ...file, mimetype: mime };
    throw new HttpError(422, 'This voice note could not be prepared for WhatsApp. Please try recording again.', 'VOICE_TRANSCODE_FAILED');
  }

  logger.info('voice_note.prepared', {
    mime,
    inBytes: file.buffer.length,
    outBytes: converted.buffer.length,
    seconds: converted.seconds,
    maxVolumeDb: converted.maxVolumeDb,
  });
  // An empty recording would reach the customer as a silent note, or be refused by Meta (131053).
  if (converted.seconds < 0.3) {
    throw new HttpError(422, 'The recording was empty. Check the microphone and record again.', 'VOICE_EMPTY');
  }
  if (converted.maxVolumeDb !== null && converted.maxVolumeDb <= -90) {
    throw new HttpError(422, 'The microphone picked up no sound. Check it is not muted and record again.', 'VOICE_SILENT');
  }
  const base = path.basename(file.originalname, path.extname(file.originalname)) || 'voice-note';
  return { buffer: converted.buffer, mimetype: 'audio/ogg', originalname: `${base}.ogg` };
}
