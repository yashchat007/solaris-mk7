/**
 * Records the composited demo canvas to a downloadable video.
 *
 * Priority:
 *   1. Native MediaRecorder MP4 (H.264) from canvas.captureStream(60)
 *   2. WebCodecs VideoEncoder (H.264) muxed with mp4-muxer (loaded on demand)
 *   3. MediaRecorder WebM as a last resort
 */

export type DemoVideoFormat = 'mp4' | 'webm';

export interface DemoRecording {
  blob: Blob;
  format: DemoVideoFormat;
  hasAudio: boolean;
  path: 'mediarecorder' | 'webcodecs';
}

export interface DemoRecorderSink {
  readonly format: DemoVideoFormat;
  readonly path: 'mediarecorder' | 'webcodecs';
  readonly hasAudio: boolean;
  /** True when the caller must advance time in fixed 1/fps steps (frames are timestamped explicitly). */
  readonly fixedStep: boolean;
  start(): void;
  captureFrame(frameIndex: number): void;
  stop(): Promise<DemoRecording>;
  dispose(): void;
}

const NATIVE_MP4_TYPES = [
  'video/mp4;codecs=avc1.640028',
  'video/mp4;codecs=avc1.4d0028',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
];
const WEBM_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

function isRecorderTypeSupported(type: string): boolean {
  try {
    return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type);
  } catch {
    return false;
  }
}

function withAudioCodec(type: string, format: DemoVideoFormat): string {
  const audioCodec = format === 'mp4' ? 'mp4a.40.2' : 'opus';
  if (type.includes('codecs=')) return `${type},${audioCodec}`;
  return type;
}

/** Picks a MediaRecorder mime type, preferring an audio-capable variant when audio is supplied. */
function pickRecorderType(candidates: string[], format: DemoVideoFormat, wantAudio: boolean): { type: string; audio: boolean } | null {
  for (let i = 0; i < candidates.length; i++) {
    const base = candidates[i];
    if (!isRecorderTypeSupported(base)) continue;
    if (wantAudio) {
      const withAudio = withAudioCodec(base, format);
      if (withAudio !== base && isRecorderTypeSupported(withAudio)) return { type: withAudio, audio: true };
      if (withAudio === base) return { type: base, audio: true };
    }
    return { type: base, audio: false };
  }
  return null;
}

class MediaRecorderSink implements DemoRecorderSink {
  public readonly path = 'mediarecorder' as const;
  public readonly fixedStep = false;
  public readonly format: DemoVideoFormat;
  public readonly hasAudio: boolean;

  private readonly stream: MediaStream;
  private readonly recorder: MediaRecorder;
  private readonly chunks: Blob[] = [];
  private readonly mime: string;

  constructor(canvas: HTMLCanvasElement, fps: number, type: string, format: DemoVideoFormat, audio: MediaStream | null) {
    this.format = format;
    this.mime = format === 'mp4' ? 'video/mp4' : 'video/webm';
    this.stream = canvas.captureStream(fps);
    this.hasAudio = !!audio && audio.getAudioTracks().length > 0;
    if (audio && this.hasAudio) {
      const tracks = audio.getAudioTracks();
      for (let i = 0; i < tracks.length; i++) this.stream.addTrack(tracks[i]);
    }
    this.recorder = new MediaRecorder(this.stream, {
      mimeType: type,
      videoBitsPerSecond: 20_000_000,
      audioBitsPerSecond: this.hasAudio ? 160_000 : undefined,
    });
    this.recorder.ondataavailable = (e: BlobEvent): void => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
  }

  public start(): void {
    this.recorder.start(250);
  }

  public captureFrame(): void {
    // captureStream(fps) samples the canvas automatically
  }

  public stop(): Promise<DemoRecording> {
    return new Promise((resolve, reject) => {
      const finish = (): void => {
        resolve({
          blob: new Blob(this.chunks, { type: this.mime }),
          format: this.format,
          hasAudio: this.hasAudio,
          path: this.path,
        });
      };
      if (this.recorder.state === 'inactive') {
        finish();
        return;
      }
      this.recorder.onstop = finish;
      this.recorder.onerror = (): void => reject(new Error('MediaRecorder failed while finalizing.'));
      try {
        this.recorder.requestData();
      } catch {
        // requestData is optional before stop
      }
      this.recorder.stop();
    });
  }

  public dispose(): void {
    try {
      if (this.recorder.state !== 'inactive') this.recorder.stop();
    } catch {
      // already stopped
    }
    // Only stop the canvas video track; audio tracks belong to the shared AudioContext destination.
    const videoTracks = this.stream.getVideoTracks();
    for (let i = 0; i < videoTracks.length; i++) videoTracks[i].stop();
  }
}

interface MuxerLike {
  addVideoChunk(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void;
  finalize(): void;
}

class WebCodecsMp4Sink implements DemoRecorderSink {
  public readonly path = 'webcodecs' as const;
  public readonly fixedStep = true;
  public readonly format = 'mp4' as const;
  public readonly hasAudio = false;

  private readonly canvas: HTMLCanvasElement;
  private readonly fps: number;
  private readonly encoder: VideoEncoder;
  private readonly muxer: MuxerLike;
  private readonly getBuffer: () => ArrayBuffer;
  private encodeError: Error | null = null;
  private closed = false;

  constructor(
    canvas: HTMLCanvasElement,
    fps: number,
    config: VideoEncoderConfig,
    muxer: MuxerLike,
    getBuffer: () => ArrayBuffer
  ) {
    this.canvas = canvas;
    this.fps = fps;
    this.muxer = muxer;
    this.getBuffer = getBuffer;
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => this.muxer.addVideoChunk(chunk, meta),
      error: (e) => {
        this.encodeError = e instanceof Error ? e : new Error(String(e));
      },
    });
    this.encoder.configure(config);
  }

  public start(): void {
    // Encoder is configured in the constructor; frames are pushed explicitly.
  }

  public captureFrame(frameIndex: number): void {
    if (this.closed || this.encodeError || this.encoder.state !== 'configured') return;
    const frameDuration = Math.round(1_000_000 / this.fps);
    const frame = new VideoFrame(this.canvas, {
      timestamp: frameIndex * frameDuration,
      duration: frameDuration,
    });
    try {
      this.encoder.encode(frame, { keyFrame: frameIndex % this.fps === 0 });
    } finally {
      frame.close();
    }
  }

  public async stop(): Promise<DemoRecording> {
    if (this.encodeError) throw this.encodeError;
    await this.encoder.flush();
    if (this.encodeError) throw this.encodeError;
    this.muxer.finalize();
    this.closed = true;
    try {
      this.encoder.close();
    } catch {
      // already closed
    }
    return {
      blob: new Blob([this.getBuffer()], { type: 'video/mp4' }),
      format: 'mp4',
      hasAudio: false,
      path: this.path,
    };
  }

  public dispose(): void {
    this.closed = true;
    try {
      if (this.encoder.state !== 'closed') this.encoder.close();
    } catch {
      // already closed
    }
  }
}

async function pickWebCodecsConfig(width: number, height: number, fps: number): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const codecs =
    width * height > 1280 * 720
      ? ['avc1.640028', 'avc1.4d0028', 'avc1.42002a', 'avc1.42001f']
      : ['avc1.42001f', 'avc1.42e020', 'avc1.4d0020', 'avc1.640020'];
  for (let i = 0; i < codecs.length; i++) {
    const config: VideoEncoderConfig = {
      codec: codecs[i],
      width,
      height,
      bitrate: 20_000_000,
      framerate: fps,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return config;
    } catch {
      // try the next profile
    }
  }
  return null;
}

/** Creates the best available sink. Throws when the browser cannot record at all. */
export async function createDemoRecorder(
  canvas: HTMLCanvasElement,
  fps: number,
  audio: MediaStream | null
): Promise<DemoRecorderSink> {
  const wantAudio = !!audio && audio.getAudioTracks().length > 0;

  const nativeMp4 = pickRecorderType(NATIVE_MP4_TYPES, 'mp4', wantAudio);
  if (nativeMp4) {
    return new MediaRecorderSink(canvas, fps, nativeMp4.type, 'mp4', nativeMp4.audio ? audio : null);
  }

  const config = await pickWebCodecsConfig(canvas.width, canvas.height, fps);
  if (config) {
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'avc', width: canvas.width, height: canvas.height, frameRate: fps },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    return new WebCodecsMp4Sink(canvas, fps, config, muxer, () => target.buffer);
  }

  const webm = pickRecorderType(WEBM_TYPES, 'webm', wantAudio);
  if (webm) {
    return new MediaRecorderSink(canvas, fps, webm.type, 'webm', webm.audio ? audio : null);
  }

  throw new Error('This browser cannot record canvas video (no MediaRecorder or WebCodecs support).');
}
