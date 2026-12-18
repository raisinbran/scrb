import { isMicVoiceId, YOU_ID, type FinalTranscript } from '@scrb/transcription';
import { errorFields, type Library, type VoiceEntry, type VoicesFile } from '@scrb/storage';
import {
  APPROVED_EMBEDDING_SHA256,
  APPROVED_PROFILE_MODEL,
  hashModel,
} from './profile-matching.ts';

/**
 * Keeps every speaker's voice from a finished pass in the meeting folder (`voices.json`), but
 * only when the meeting opted in and the embedding model is the approved one. Optional: any
 * failure is logged and the pass carries on. Call after the transcript is applied, then repair
 * speaker contributions against the new file. A re-run replaces the file.
 */
export async function saveFinalVoices(
  library: Library,
  meetingId: string,
  transcript: FinalTranscript,
  modelPath: string | undefined,
  fingerprint: (path: string, signal?: AbortSignal) => Promise<string> = hashModel,
): Promise<void> {
  try {
    const enabled = (await library.getMeeting(meetingId)).buildVoiceProfiles;
    if (!enabled) return;
    const qualifies =
      modelPath !== undefined && (await fingerprint(modelPath)) === APPROVED_EMBEDDING_SHA256;
    if (!qualifies) {
      // A re-run replaces the old file, so a pass that no longer qualifies must not leave it.
      await library.deleteVoices(meetingId);
      return;
    }
    const voices = finalVoicesFile(transcript);
    if (voices === null) {
      await library.deleteVoices(meetingId);
      return;
    }
    await library.saveVoices(meetingId, voices);
  } catch (error) {
    library.logger.log('warn', 'voices-not-saved', errorFields(error));
  }
}

export function finalVoicesFile(transcript: Pick<FinalTranscript, 'speakers'>): VoicesFile | null {
  const speakers: VoiceEntry[] = transcript.speakers.flatMap((voice) => {
    const vector = voice.embedding ?? [];
    const norm = Math.hypot(...vector);
    if (
      voice.id === YOU_ID ||
      isMicVoiceId(voice.id) ||
      vector.length === 0 ||
      !(norm > 0) ||
      !Number.isFinite(norm) ||
      !Number.isInteger(voice.embeddingSegments) ||
      voice.embeddingSegments < 1
    ) {
      return [];
    }
    return [
      {
        speakerId: voice.id,
        embedding: Float32Array.from(vector, (value) => value / norm),
        segments: voice.embeddingSegments,
      },
    ];
  });
  return speakers.length > 0 ? { modelId: APPROVED_PROFILE_MODEL, speakers } : null;
}
