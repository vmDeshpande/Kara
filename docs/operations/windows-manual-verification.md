# Windows 11 manual hardware verification

Use this checklist only on a trusted development machine. Do not disable antivirus or endpoint security.

## Screen capture

- Enable native capture only with `KARA_SCREEN_CAPTURE_ENABLED=true`.
- Verify display enumeration, primary display, selected display, and metadata.
- Verify one-shot PNG/JPEG capture.
- Test region capture if the PowerShell/.NET environment permits it.
- Verify cancellation and cleanup.
- Record the exact antivirus or policy error if capture is blocked.

## Microphone

- Start Kara's desktop Voice view.
- Verify permission prompt and visible recording indicator.
- Enumerate microphones and select a non-default device.
- Start, stop, and cancel push-to-talk recording.
- Unplug or disable the selected microphone and verify graceful device-disconnection handling.

## STT, TTS, and playback

- Verify a browser recognition provider if available.
- Verify browser TTS voice selection and speech speed.
- Verify Kokoro startup with `npm run install:kokoro` and `npm run dev:kokoro`; check `/health` and five voices, then synthesize a short phrase and verify 24 kHz mono PCM16 audio.
- Verify Kokoro/browser switching: stop the sidecar and confirm fallback, then restart it and confirm the desktop returns to Kokoro if that engine is preferred.
- Verify stop-speaking interrupts playback and cancel/abort stops in-flight synthesis.
- Verify a configured compatible STT/TTS endpoint only in a trusted network.
- Confirm that remote provider data transmission is understood and configured.

## Active model, workflows, and reminders

- Select an available model in Settings and restart the backend to verify persistence.
- Try selecting an unavailable or inadmissible model and confirm the rejection leaves the prior selection intact.
- Create a reminder and a workflow through the desktop, verify timezone/recurrence/status, then restart and verify due-state and interrupted-workflow behavior.
- Request a reminder/workflow by natural language, review the proposal, confirm it, and verify persistence; then let a proposal expire and verify it is not executed.
- Trigger an interruption (stop the backend or kill a workflow) and verify acknowledgment/safe-rerun rules rather than automatic side-effect replay.
- Verify workflow execution history, approval-required states, and notification summaries.

## Cleanup

- Verify microphone tracks stop after stop/cancel.
- Verify no continuous recording occurs after switching sections or conversations.
- Verify speech playback stops on cancellation.
- Verify proposal expiration, workflow interruption recovery, and notification read/dismiss behavior.
- Verify database contains no screenshot, audio, transcript, or full-prompt payload.
