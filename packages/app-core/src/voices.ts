import { isMicVoiceId, YOU_ID, type FinalSpeaker, type FinalTranscript } from '@scrb/transcription';
import { errorFields, type Library, type VoiceEntry, type VoicesFile } from '@scrb/storage';
import {
  APPROVED_EMBEDDING_SHA256,
  APPROVED_PROFILE_MODEL,
  hashModel,
} from './profile-matching.ts';

export function finalVoiceEntries(speakers: FinalSpeaker[]): VoiceEntry[] {
  return speakers.flatMap((voice) => {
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
}

/** Prepare new evidence without touching the previously saved transcript or voice file. */
export async function prepareFinalVoices(
  library: Library,
  meetingId: string,
  transcript: FinalTranscript,
  modelPath: string | undefined,
  fingerprint: (path: string) => Promise<string> = hashModel,
): Promise<VoicesFile | null> {
  try {
    const enabled = (await library.getMeeting(meetingId)).buildVoiceProfiles;
    if (!enabled || !modelPath || (await fingerprint(modelPath)) !== APPROVED_EMBEDDING_SHA256) {
      return null;
    }
    return { modelId: APPROVED_PROFILE_MODEL, speakers: finalVoiceEntries(transcript.speakers) };
  } catch (error) {
    library.logger.log('warn', 'voices-not-saved', errorFields(error));
    return null;
  }
}

/** Standalone save for the existing voice-file API; turning off the setting alone preserves data. */
export async function saveFinalVoices(
  library: Library,
  meetingId: string,
  transcript: FinalTranscript,
  modelPath: string | undefined,
  fingerprint: (path: string) => Promise<string> = hashModel,
): Promise<void> {
  try {
    if (!(await library.getMeeting(meetingId)).buildVoiceProfiles) return;
    const voices = await prepareFinalVoices(library, meetingId, transcript, modelPath, fingerprint);
    if (voices) await library.saveVoices(meetingId, voices);
    else await library.deleteVoices(meetingId);
  } catch (error) {
    library.logger.log('warn', 'voices-not-saved', errorFields(error));
  }
}
