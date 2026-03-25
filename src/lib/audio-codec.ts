const WAV_HEADER_SIZE = 44;

function clampToInt16(value: number): number {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return Math.round(value);
}

export function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(totalLength);

  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }

  return output;
}

function decodeMuLawSample(value: number): number {
  const muLawByte = (~value) & 0xff;
  const sign = muLawByte & 0x80;
  const exponent = (muLawByte >> 4) & 0x07;
  const mantissa = muLawByte & 0x0f;
  const magnitude = ((mantissa << 3) + 0x84) << exponent;
  const sample = sign ? 0x84 - magnitude : magnitude - 0x84;
  return clampToInt16(sample);
}

function encodeMuLawSample(sample: number): number {
  let pcm = clampToInt16(sample);
  let sign = 0;
  if (pcm < 0) {
    sign = 0x80;
    pcm = -pcm;
  }

  if (pcm > 32635) {
    pcm = 32635;
  }

  pcm += 0x84;

  let exponent = 7;
  for (let mask = 0x4000; (pcm & mask) === 0 && exponent > 0; mask >>= 1) {
    exponent -= 1;
  }

  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

export function decodeMuLawToPcm16(muLawBytes: Uint8Array): Int16Array {
  const output = new Int16Array(muLawBytes.length);
  for (let index = 0; index < muLawBytes.length; index += 1) {
    output[index] = decodeMuLawSample(muLawBytes[index]);
  }
  return output;
}

export function encodePcm16ToMuLaw(samples: Int16Array): Uint8Array {
  const output = new Uint8Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    output[index] = encodeMuLawSample(samples[index]);
  }
  return output;
}

export function rmsLevel(samples: Int16Array): number {
  if (samples.length === 0) return 0;

  let sum = 0;
  for (const sample of samples) {
    sum += sample * sample;
  }

  return Math.sqrt(sum / samples.length);
}

export function createWavFromPcm16Mono(samples: Int16Array, sampleRate: number): Uint8Array {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(WAV_HEADER_SIZE + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeAscii = (offset: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = WAV_HEADER_SIZE;
  for (const sample of samples) {
    view.setInt16(offset, sample, true);
    offset += 2;
  }

  return bytes;
}

export function createWavFromMuLaw(muLawBytes: Uint8Array, sampleRate = 8000): Uint8Array {
  const samples = decodeMuLawToPcm16(muLawBytes);
  return createWavFromPcm16Mono(samples, sampleRate);
}

function readAscii(view: DataView, offset: number, length: number): string {
  let output = "";
  for (let index = 0; index < length; index += 1) {
    output += String.fromCharCode(view.getUint8(offset + index));
  }
  return output;
}

export function parseWavPcm16(bytes: Uint8Array): {
  sampleRate: number;
  channels: number;
  samples: Int16Array;
} {
  if (bytes.length < WAV_HEADER_SIZE) {
    throw new Error("Invalid WAV data: file is too small");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new Error("Invalid WAV data: RIFF/WAVE header not found");
  }

  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataOffset = offset + 8;

    if (chunkId === "fmt ") {
      audioFormat = view.getUint16(chunkDataOffset, true);
      channels = view.getUint16(chunkDataOffset + 2, true);
      sampleRate = view.getUint32(chunkDataOffset + 4, true);
      bitsPerSample = view.getUint16(chunkDataOffset + 14, true);
    } else if (chunkId === "data") {
      dataOffset = chunkDataOffset;
      dataSize = chunkSize;
      break;
    }

    offset = chunkDataOffset + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || channels <= 0 || sampleRate <= 0 || dataOffset < 0 || dataSize <= 0) {
    throw new Error("Unsupported WAV format. Expected PCM 16-bit WAV audio.");
  }

  const totalSamples = Math.floor(dataSize / 2);
  const output = new Int16Array(totalSamples);
  for (let index = 0; index < totalSamples; index += 1) {
    output[index] = view.getInt16(dataOffset + index * 2, true);
  }

  return {
    sampleRate,
    channels,
    samples: output,
  };
}

export function downmixToMono(samples: Int16Array, channels: number): Int16Array {
  if (channels <= 1) return samples;

  const frames = Math.floor(samples.length / channels);
  const output = new Int16Array(frames);

  for (let frameIndex = 0; frameIndex < frames; frameIndex += 1) {
    let sum = 0;
    for (let channelIndex = 0; channelIndex < channels; channelIndex += 1) {
      sum += samples[frameIndex * channels + channelIndex];
    }
    output[frameIndex] = clampToInt16(sum / channels);
  }

  return output;
}

export function resamplePcm16Mono(input: Int16Array, inputRate: number, outputRate: number): Int16Array {
  if (inputRate === outputRate || input.length === 0) return input;

  const outputLength = Math.max(1, Math.round((input.length * outputRate) / inputRate));
  const output = new Int16Array(outputLength);

  for (let index = 0; index < outputLength; index += 1) {
    const position = (index * (input.length - 1)) / Math.max(1, outputLength - 1);
    const leftIndex = Math.floor(position);
    const rightIndex = Math.min(input.length - 1, leftIndex + 1);
    const interpolation = position - leftIndex;
    const sample = input[leftIndex] * (1 - interpolation) + input[rightIndex] * interpolation;
    output[index] = clampToInt16(sample);
  }

  return output;
}

export function wavBase64ToMuLawBase64(wavBase64: string, targetSampleRate = 8000): string {
  const cleaned = wavBase64.replace(/^data:[^;]+;base64,/i, "").trim();
  const wavBytes = new Uint8Array(Buffer.from(cleaned, "base64"));
  const parsed = parseWavPcm16(wavBytes);
  const mono = downmixToMono(parsed.samples, parsed.channels);
  const resampled = resamplePcm16Mono(mono, parsed.sampleRate, targetSampleRate);
  const muLaw = encodePcm16ToMuLaw(resampled);
  return Buffer.from(muLaw).toString("base64");
}
