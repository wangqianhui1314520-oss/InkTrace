// MP4 / MOV carry hvcC parameter sets and length-prefixed samples. The decoder
// accepts only complete Annex B NAL units. Reject truncated or zero-sized units.
function units(data: Uint8Array, size: number, config: boolean) {
  const parts: Uint8Array[] = []
  let position = config ? 23 : 0
  let length = 0
  const read = (count: number) => {
    if (position + count > data.length) throw Error('Invalid HEVC length')
    let value = 0
    while (count--) value = value * 256 + data[position++]
    return value
  }
  const unit = (bytes: number) => {
    const count = read(bytes)
    if (count < 2 || position + count > data.length || parts.length >= 4096) throw Error('Invalid HEVC NAL')
    parts.push(data.subarray(position, position + count))
    length += count + 4
    position += count
  }
  if (config) {
    for (let i = 0; i < data[22]; i++) {
      read(1) // array type
      for (let count = read(2); count > 0; count--) unit(2)
    }
  } else {
    while (position < data.length) unit(size)
  }
  const result = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    result[offset + 3] = 1
    result.set(part, offset + 4)
    offset += part.length + 4
  }
  return result
}

export function hevcConfig(data: Uint8Array) {
  if (data.length < 23 || data.length > 1024 * 1024 || data[0] !== 1) throw Error('Invalid hvcC')
  const size = (data[21] & 3) + 1
  return {
    headers: units(data, 2, true),
    packet(data: Uint8Array) {
      if (!data.length || data.length > 8 * 1024 * 1024) throw Error('Invalid HEVC packet')
      return units(data, size, false)
    },
  }
}

