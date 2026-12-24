/** Conditions during a recording that the capture helper reports only as raw levels, or not at all. */

/** Digital silence must last this long, so a pause or a quiet room never warns. */
export const MIC_SILENT_MS = 10_000;
/** The helpers report exact zeros as -100 dB (macOS) or -120 dB (Windows); 16-bit noise is above -100. */
const DIGITAL_SILENCE_DB = -100;

/** Finishing an 8-hour meeting takes about 2 GB of scratch space; recording itself needs far less. */
export const LOW_DISK_BYTES = 2_000_000_000;
/** The warning clears only here, so it does not flicker around the limit. */
export const DISK_OK_BYTES = 2_500_000_000;
export const DISK_CHECK_MS = 10_000;

/** Times how long the microphone has delivered nothing but zeros. */
export class MicSilenceTimer {
  private since: number | null = null;

  /** True once the silence has lasted `MIC_SILENT_MS`. */
  sample(micDb: number, now: number): boolean {
    if (micDb > DIGITAL_SILENCE_DB) this.since = null;
    else this.since ??= now;
    return this.since !== null && now - this.since >= MIC_SILENT_MS;
  }

  reset(): void {
    this.since = null;
  }
}

/** False only when every process is certainly gone; one we may not signal still exists. */
export function anyAlive(
  pids: readonly number[],
  signal: (pid: number, signal: 0) => unknown = (pid, zero) => process.kill(pid, zero),
): boolean {
  return pids.some((pid) => {
    try {
      signal(pid, 0);
      return true;
    } catch (error) {
      return (error as { code?: unknown }).code !== 'ESRCH';
    }
  });
}
