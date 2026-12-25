# Cutroom (working name)

A desktop video editor for short-form reels. Drop in your footage, type the caption, and the AI editor cuts out silences,
filler words, stutters and retakes, adds word-by-word captions and the headline, drops in meme clips from your own library,
and adds punchy transitions. Then finish it on a normal multi-track timeline and export an MP4.

The AI is your own Claude Code or Codex install on your computer (or an API key), so there are no credits or uploads.

## Run it

```bash
npm install   # also downloads the Electron app binary once (see scripts/ensure-electron.mjs)
npm run dev
```

If the window doesn't open and you see "Electron failed to install correctly", run `npm run setup:electron`.

The AI editor uses your own Claude Code (default) or Codex: install one and sign in once in a terminal (`claude` or
`codex`), then pick it in the AI panel's settings. Speech-to-text downloads a Whisper model the first time you transcribe.

## Status

Scaffold. See docs/WORKSTREAMS.md for what's being built.
