/**
 * Records the live 60fps Air String Canvas + full Stereo Web Audio mix
 * directly into a downloadable .webm video file.
 */
export class VideoRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private recording = false;
  private startTime = 0;

  public isRecording(): boolean {
    return this.recording;
  }

  public getElapsedSec(): number {
    if (!this.recording) return 0;
    return (performance.now() - this.startTime) / 1000;
  }

  public start(canvas: HTMLCanvasElement, audioStream: MediaStream | null): boolean {
    if (this.recording) return false;
    try {
      const videoStream = canvas.captureStream(60);
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
      if (audioStream) {
        tracks.push(...audioStream.getAudioTracks());
      }
      const combined = new MediaStream(tracks);

      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

      this.chunks = [];
      this.recorder = new MediaRecorder(
        combined,
        mimeType ? { mimeType, videoBitsPerSecond: 6_500_000 } : undefined
      );

      this.recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          this.chunks.push(e.data);
        }
      };

      this.recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        a.href = url;
        a.download = `air-string-studio-${ts}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 5000);
        this.chunks = [];
      };

      this.recorder.start(250);
      this.recording = true;
      this.startTime = performance.now();
      return true;
    } catch {
      this.recording = false;
      return false;
    }
  }

  public stop(): void {
    if (!this.recording || !this.recorder) return;
    this.recording = false;
    try {
      this.recorder.stop();
    } catch {
      // ignore
    }
    this.recorder = null;
  }
}
