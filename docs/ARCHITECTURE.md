# Architecture

## Processes

- **Main** (`src/main`): file dialogs, project files, ffmpeg/ffprobe (ffmpeg-static), transcription, analysis, TTS,
  AI adapters (spawning the user's `claude` / `codex`), meme library, export. One folder per area, each with an `ipc.ts`.
- **Preload** (`src/preload`): exposes `window.api`, generated from `IPC_CHANNELS` in `src/shared/ipc.ts`.
- **Renderer** (`src/renderer/src`): React UI, zustand store, compositor (canvas), preview.
- **Shared** (`src/shared`): zod schemas, pure engine (edit ops, undo, captions), pure analysis detectors, AI prompt/schema.
  No Node or DOM imports, so it runs in both processes and in unit tests.

## Data model (src/shared/schema)

`Project` = settings (aspect, size, fps) + `media[]` + `tracks[]` (video/audio/text, drawn bottom→top) + `transitions[]`
(between adjacent clips) + `captions[]` (cue tracks in timeline time) + `transcripts{mediaId}` (word timings in source time)

- `brief` (the user's caption) + `aiSession`.

Clips: `MediaClip` (media id, `start`, `duration`, `sourceIn`, `speed`, volume, fades, fit, transform, `effects[]`) and
`TextClip` (`role: headline | text | title`). The "headline" is the user's whole caption pinned at the top.

Decision: times are float seconds, not integer frames (the research suggested frames). Word timings from Whisper are seconds,
and the AI reasons in seconds; frame snapping happens at the UI edge with `snapToFrame`. Revisit only if drift shows up.

## Edit list (src/shared/schema/editlist.ts)

The single vocabulary for change: `cutSource`, `cutTimeline`, `splitClip`, `deleteClip`, `moveClip`, `trimClip`,
`setClipProps`, `insertMedia`, `addTransition`, `addEffect`, `addText`, `updateText`, `setCaptions`, `addMusic`,
`addVoiceover`, `setAspect`… Each op may carry a `reason` the chat shows. `applyEditList` is pure (immer), applies ops in
order, reports per-op success, and the store pushes one undo step per list. The AI returns `{ message, editList }`
validated by `AiReply` (`src/shared/ai/prompt.ts`), whose JSON Schema is passed to `claude --json-schema` / `codex --output-schema`.

Ops that touch the outside world (library item → asset, voiceover text → audio file) are resolved to media ids in the
renderer before `applyEditList`, which stays pure and synchronous.

## Preview and export: one compositor

Decision: `drawFrame(ctx, project, time, frames)` draws a frame on a 2D canvas, used by the live preview AND by export
(hidden window steps frames → RGBA → ffmpeg libx264; ffmpeg mixes audio separately). The research proposed an ffmpeg
filtergraph for export with canvas approximations for preview; that means writing every transition and effect twice and
fighting mismatch. One implementation is faster to build for 9 transitions + 8 effects and guarantees what you see is what
you export. Cost: slower export (roughly 1–2 minutes for a 40 s reel). If too slow, WS7 can switch the frame source to
WebCodecs (Mediabunny, MPL-2.0) without changing drawFrame.

## AI

`AiAdapter` (src/main/ai/types.ts): `detect()` and `run(ctx, {requestId, sessionId, signal, onEvent})`. Adapters: Claude Code CLI
(default, user's own login, app-owned empty cwd, no tools), Codex CLI, Anthropic API key (optional), mock (tests/offline).
Same shape as the sibling apps' AgentRunner. Never read `~/.claude` credentials; never offer claude.ai sign-in.

## Licences

- Electron, React, Vite, Tailwind, zustand, immer, zod, nanoid, lucide (ISC): permissive.
- ffmpeg-static binaries include x264 → GPL. Fine for personal use; if Cutroom is ever distributed, ship ffmpeg as a separate
  binary with its licence and source offer, or switch to an LGPL build. ffprobe-static: MIT wrapper, same note for binaries.
- Transcription: whisper-cpp-node (MIT) or @huggingface/transformers (Apache-2.0); both fine.
- Remotion is not used (licence limits for teams over 3).
