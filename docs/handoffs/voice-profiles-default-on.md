# Voice-profile UI follow-up

The import dialog still initializes its voice-profile checkbox to `false`. Its current `useImports` hook does not expose settings, and the dialog has no synchronous settings value to seed the checkbox from. The UI slice should load `getSettings().voiceProfiles` before presenting the import choice.

The backend job is exported as `rebuildVoiceProfilesFromStoredAudio` from `@scrb/app-core`. A later, explicitly user-triggered UI action can call it through the approved backend boundary. It is never started automatically. Adding an IPC or contract call is outside this change and requires its normal approval path.
