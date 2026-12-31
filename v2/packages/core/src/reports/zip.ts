// Reads single files out of a zip. It never writes one, and it stops at a size that the caller names, because a small zip
// can hold a very large file.

// Every browser and Node have them, and the compiler options of this package name neither.
interface Decoder {
  decode(bytes?: Uint8Array, options?: { stream: boolean }): string
}
declare const TextDecoder: new () => Decoder
declare const DecompressionStream: new (format: 'deflate-raw') => {
  writable: { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } }
  readable: {
    getReader(): {
      read(): Promise<{ done: true; value: undefined } | { done: false; value: Uint8Array }>
      cancel(): Promise<void>
    }
  }
}

const END = 0x06054b50
const ENTRY = 0x02014b50
const LOCAL = 0x04034b50
const END_SIZE = 22
const COMMENT_MAX = 0xffff
const ENTRIES_MAX = 20_000

interface ZipEntry {
  method: number
  size: number
  packedSize: number
  offset: number
}

const utf8 = new TextDecoder()
const viewOf = ({ buffer, byteOffset, byteLength }: Uint8Array) => new DataView(buffer, byteOffset, byteLength)

/** The files of a zip by their name. Null when it is none, or one of a kind that is not known here. */
export function zipEntries(zip: Uint8Array): Map<string, ZipEntry> | null {
  const view = viewOf(zip)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const last = zip.length - END_SIZE
  let end = last
  while (end >= 0 && end >= last - COMMENT_MAX && u32(end) !== END) end--
  if (end < 0 || end < last - COMMENT_MAX) return null
  const count = u16(end + 10)
  if (count > ENTRIES_MAX) return null
  const entries = new Map<string, ZipEntry>()
  let at = u32(end + 16)
  for (let index = 0; index < count; index++) {
    if (at + 46 > zip.length || u32(at) !== ENTRY) return null
    const nameLength = u16(at + 28)
    const name = utf8.decode(zip.subarray(at + 46, at + 46 + nameLength))
    entries.set(name, { method: u16(at + 10), packedSize: u32(at + 20), size: u32(at + 24), offset: u32(at + 42) })
    at += 46 + nameLength + u16(at + 30) + u16(at + 32)
  }
  return entries
}

/** Unpacks, and gives up as soon as there is more than allowed. */
async function inflated(packed: Uint8Array, max: number): Promise<string | null> {
  const unpacking = new DecompressionStream('deflate-raw')
  const writer = unpacking.writable.getWriter()
  // What is wrong with it shows on the other end as well.
  writer.write(packed.slice()).catch(() => {})
  writer.close().catch(() => {})
  const reader = unpacking.readable.getReader()
  const text = new TextDecoder()
  let out = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return out + text.decode()
    size += value.length
    if (size > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    out += text.decode(value, { stream: true })
  }
}

/** The text of a file in the zip. Null when it is broken or larger than allowed, whatever the zip says its size is. */
export async function zipText(zip: Uint8Array, { method, size, packedSize, offset }: ZipEntry, max: number) {
  const view = viewOf(zip)
  if (size > max || offset + 30 > zip.length || view.getUint32(offset, true) !== LOCAL) return null
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true)
  const packed = zip.subarray(start, start + packedSize)
  if (packed.length !== packedSize) return null
  if (method === 0) return utf8.decode(packed)
  if (method !== 8) return null
  try {
    return await inflated(packed, max)
  } catch {
    return null
  }
}
