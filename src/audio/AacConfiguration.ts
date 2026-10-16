const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
export function inspectAudioSpecificConfig(data: Uint8Array) {
  let bit = 0;
  const read = (n: number) => { if (bit + n > data.length * 8) throw new Error('Truncated AudioSpecificConfig'); let value = 0; while (n--) { value = value * 2 + ((data[bit >> 3]! >> (7 - (bit & 7))) & 1); bit++; } return value; };
  let objectType = read(5); if (objectType === 31) objectType = 32 + read(6);
  const frequencyIndex = read(4); const sampleRate = frequencyIndex === 15 ? read(24) : rates[frequencyIndex];
  const channelConfiguration = read(4);
  if (!sampleRate || ![1, 2].includes(channelConfiguration)) throw new Error('Unsupported AAC rate or channel configuration');
  // SBR/PS need extension parsing. Fail closed rather than relabel AAC-LC.
  if (![2, 39].includes(objectType)) throw new Error(`Unsupported AAC object type ${objectType}`);
  const frameLengthFlag = read(1);
  return { objectType, profile: objectType === 2 ? 'AAC_LC' as const : 'AAC_ELD' as const, sampleRate,
    channels: channelConfiguration, samplesPerFrame: objectType === 2 ? (frameLengthFlag ? 960 : 1024) : (frameLengthFlag ? 480 : 512) };
}
