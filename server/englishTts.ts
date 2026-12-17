import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export interface SynthesizedVoiceResult {
  buffer: Buffer;
  mimeType: 'audio/ogg' | 'audio/mpeg';
  filename: string;
  engine: 'msedge-tts' | 'edge-tts-cli';
  voice: string;
}

const DEFAULT_ENGLISH_VOICE = 'en-US-AndrewMultilingualNeural';
const DEFAULT_SPEECH_RATE = '-5%';
const TTS_TIMEOUT_MS = 22_000;

/**
 * Очищает текст перед озвучкой: убирает Markdown, эмодзи и лишние символы,
 * чтобы edge-tts читал чистую разговорную речь.
 */
export function sanitizeTextForTts(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`~#>]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);
}

function convertAudioToTelegramOgg(
  inputBuffer: Buffer,
  inputFormat?: string
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      ...(inputFormat ? ['-f', inputFormat] : []),
      '-i',
      'pipe:0',
      '-vn',
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-vbr',
      'on',
      '-application',
      'voip',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-f',
      'ogg',
      'pipe:1',
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        proc.kill('SIGKILL');
        reject(new Error('ffmpeg conversion timed out'));
      }
    }, TTS_TIMEOUT_MS);

    proc.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code !== 0) {
        const stderr = Buffer.concat(errChunks).toString('utf8').trim();
        reject(new Error(`ffmpeg exited with code ${code}${stderr ? `: ${stderr}` : ''}`));
        return;
      }
      const oggBuffer = Buffer.concat(outChunks);
      if (oggBuffer.length < 64) {
        reject(new Error('ffmpeg produced empty OGG output'));
        return;
      }
      resolve(oggBuffer);
    });

    proc.stdin.on('error', () => {
      // Ignore EPIPE if ffmpeg closed stdin early
    });
    proc.stdin.end(inputBuffer);
  });
}

async function synthesizeWithMsEdgeNode(
  text: string,
  voice: string,
  rate: string
): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const work = async (): Promise<Buffer> => {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text, { rate });
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    if (buf.length < 64) {
      throw new Error('msedge-tts returned empty audio stream');
    }
    return buf;
  };

  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('msedge-tts timed out')), TTS_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    try {
      tts.close();
    } catch {
      // ignore close error
    }
  }
}

function synthesizeWithEdgeTtsCli(
  text: string,
  voice: string,
  rate: string
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tmpFile = path.join(
      os.tmpdir(),
      `en-tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp3`
    );

    const args = [
      '--voice',
      voice,
      '--rate',
      rate,
      '--text',
      text,
      '--write-media',
      tmpFile,
    ];

    const proc = spawn('edge-tts', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const errChunks: Buffer[] = [];
    let settled = false;

    const cleanup = () => {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        proc.kill('SIGKILL');
        cleanup();
        reject(new Error('edge-tts CLI timed out'));
      }
    }, TTS_TIMEOUT_MS);

    proc.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));

    proc.on('error', (err) => {
      clearTimeout(timer);
      cleanup();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      try {
        if (code !== 0 || !fs.existsSync(tmpFile)) {
          const stderr = Buffer.concat(errChunks).toString('utf8').trim();
          reject(new Error(`edge-tts CLI exited with ${code}${stderr ? `: ${stderr}` : ''}`));
          return;
        }
        const buf = fs.readFileSync(tmpFile);
        if (buf.length < 64) {
          reject(new Error('edge-tts CLI produced empty file'));
          return;
        }
        resolve(buf);
      } finally {
        cleanup();
      }
    });
  });
}

/**
 * Бесплатная озвучка ответа через edge-tts (Node msedge-tts с резервным CLI edge-tts)
 * + лёгкая конвертация через ffmpeg в нативный Telegram Voice (.ogg / Opus).
 * Не требует платных API и не нагружает ОЗУ локальными нейросетями.
 */
export async function synthesizeEnglishVoiceOgg(
  rawText: string,
  options?: { voice?: string; rate?: string }
): Promise<SynthesizedVoiceResult | null> {
  const text = sanitizeTextForTts(rawText);
  if (!text) return null;

  const voice = (options?.voice || process.env.ENGLISH_TTS_VOICE || DEFAULT_ENGLISH_VOICE).trim();
  const rate = (options?.rate || process.env.ENGLISH_TTS_RATE || DEFAULT_SPEECH_RATE).trim();
  const preferredEngine = (process.env.ENGLISH_TTS_ENGINE || 'auto').trim().toLowerCase();

  let mp3Buffer: Buffer | null = null;
  let engineUsed: 'msedge-tts' | 'edge-tts-cli' = 'msedge-tts';

  if (preferredEngine === 'cli') {
    try {
      mp3Buffer = await synthesizeWithEdgeTtsCli(text, voice, rate);
      engineUsed = 'edge-tts-cli';
    } catch (cliErr) {
      console.warn('[english-tts] edge-tts CLI failed, falling back to msedge-tts:', cliErr);
      mp3Buffer = await synthesizeWithMsEdgeNode(text, voice, rate);
      engineUsed = 'msedge-tts';
    }
  } else {
    try {
      mp3Buffer = await synthesizeWithMsEdgeNode(text, voice, rate);
      engineUsed = 'msedge-tts';
    } catch (nodeErr) {
      console.warn('[english-tts] msedge-tts failed, trying edge-tts CLI fallback:', nodeErr);
      mp3Buffer = await synthesizeWithEdgeTtsCli(text, voice, rate);
      engineUsed = 'edge-tts-cli';
    }
  }

  try {
    const oggBuffer = await convertAudioToTelegramOgg(mp3Buffer, 'mp3');
    return {
      buffer: oggBuffer,
      mimeType: 'audio/ogg',
      filename: 'english-reply.ogg',
      engine: engineUsed,
      voice,
    };
  } catch (ffmpegErr) {
    console.warn('[english-tts] ffmpeg OGG conversion failed, returning MP3 fallback:', ffmpegErr);
    return {
      buffer: mp3Buffer,
      mimeType: 'audio/mpeg',
      filename: 'english-reply.mp3',
      engine: engineUsed,
      voice,
    };
  }
}
