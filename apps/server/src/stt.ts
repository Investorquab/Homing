// Speech-to-text for voice replies. The glasses send raw mic PCM; we wrap it
// in a WAV header and call any OpenAI-compatible /audio/transcriptions
// endpoint (Groq, OpenAI, a self-hosted Whisper server). The key stays on
// the server; the audio is not stored.

export function pcmToWav(pcm: Uint8Array, sampleRate = 16_000, channels = 1, bitsPerSample = 16): Uint8Array {
  const header = new ArrayBuffer(44)
  const v = new DataView(header)
  const byteRate = (sampleRate * channels * bitsPerSample) / 8
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  v.setUint32(4, 36 + pcm.byteLength, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, byteRate, true)
  v.setUint16(32, (channels * bitsPerSample) / 8, true)
  v.setUint16(34, bitsPerSample, true)
  writeStr(36, 'data')
  v.setUint32(40, pcm.byteLength, true)
  const out = new Uint8Array(44 + pcm.byteLength)
  out.set(new Uint8Array(header), 0)
  out.set(pcm, 44)
  return out
}

export async function transcribe(pcm: Uint8Array, stt: { base: string; key: string; model: string }): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([pcmToWav(pcm).buffer as ArrayBuffer], { type: 'audio/wav' }), 'reply.wav')
  form.append('model', stt.model)
  form.append('response_format', 'json')
  form.append('temperature', '0')
  const res = await fetch(`${stt.base}/audio/transcriptions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${stt.key}` },
    body: form,
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`speech-to-text failed with HTTP ${res.status}`)
  const body = (await res.json()) as { text?: unknown }
  return typeof body.text === 'string' ? body.text : ''
}
