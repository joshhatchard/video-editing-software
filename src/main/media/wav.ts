/** Minimal RIFF/WAVE reader: enough to get the format and duration of files we write with ffmpeg. */
export interface WavInfo {
  format: number // 1 = PCM, 3 = IEEE float
  channels: number
  sampleRate: number
  bitsPerSample: number
  dataOffset: number
  dataLength: number
  duration: number
}

export function readWavInfo(buf: Buffer): WavInfo {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file')
  }
  let off = 12
  let fmt: Omit<WavInfo, 'dataOffset' | 'dataLength' | 'duration'> | null = null
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    let size = buf.readUInt32LE(off + 4)
    const body = off + 8
    if (id === 'fmt ') {
      let format = buf.readUInt16LE(body)
      // WAVE_FORMAT_EXTENSIBLE: real format is the first 2 bytes of the sub-format GUID.
      if (format === 0xfffe && size >= 26) format = buf.readUInt16LE(body + 24)
      fmt = {
        format,
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      }
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt chunk')
      // Streamed WAVs (ffmpeg writing to a pipe) can carry a 0 or 0xFFFFFFFF size: use what's there.
      if (size === 0 || size === 0xffffffff || body + size > buf.length) size = buf.length - body
      const bytesPerFrame = (fmt.bitsPerSample / 8) * fmt.channels
      return {
        ...fmt,
        dataOffset: body,
        dataLength: size,
        duration: bytesPerFrame && fmt.sampleRate ? size / bytesPerFrame / fmt.sampleRate : 0,
      }
    }
    off = body + size + (size % 2)
  }
  throw new Error('WAV has no data chunk')
}

/** Mono float samples (-1..1) from 16-bit PCM or 32-bit float WAV; multi-channel is averaged to mono. */
export function readWavSamples(buf: Buffer): { samples: Float32Array; sampleRate: number } {
  const info = readWavInfo(buf)
  const { channels, bitsPerSample, format } = info
  const bytes = bitsPerSample / 8
  const frames = Math.floor(info.dataLength / (bytes * channels))
  const out = new Float32Array(frames)
  const read =
    format === 1 && bitsPerSample === 16
      ? (o: number) => buf.readInt16LE(o) / 32768
      : format === 3 && bitsPerSample === 32
        ? (o: number) => buf.readFloatLE(o)
        : null
  if (!read) throw new Error(`Unsupported WAV format ${format}/${bitsPerSample}-bit`)
  for (let f = 0; f < frames; f++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += read(info.dataOffset + (f * channels + c) * bytes)
    out[f] = sum / channels
  }
  return { samples: out, sampleRate: info.sampleRate }
}
