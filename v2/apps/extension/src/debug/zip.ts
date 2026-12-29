// Reads single files out of a zip. It never writes one, and it stops at a size that the caller names, because a small zip
// can hold a very large file.
import { promisify } from 'node:util'
import { inflateRaw } from 'node:zlib'

const inflate = promisify(inflateRaw)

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

/** The files of a zip by their name. Null when it is none, or one of a kind that is not known here. */
export function zipEntries(zip: Buffer): Map<string, ZipEntry> | null {
  const last = zip.length - END_SIZE
  let end = last
  while (end >= 0 && end >= last - COMMENT_MAX && zip.readUInt32LE(end) !== END) end--
  if (end < 0 || end < last - COMMENT_MAX) return null
  const count = zip.readUInt16LE(end + 10)
  if (count > ENTRIES_MAX) return null
  const entries = new Map<string, ZipEntry>()
  let at = zip.readUInt32LE(end + 16)
  for (let index = 0; index < count; index++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== ENTRY) return null
    const nameLength = zip.readUInt16LE(at + 28)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    entries.set(name, {
      method: zip.readUInt16LE(at + 10),
      packedSize: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      offset: zip.readUInt32LE(at + 42),
    })
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return entries
}

/** The text of a file in the zip. Null when it is broken or larger than allowed, whatever the zip says its size is. */
export async function zipText(zip: Buffer, { method, size, packedSize, offset }: ZipEntry, max: number) {
  if (size > max || offset + 30 > zip.length || zip.readUInt32LE(offset) !== LOCAL) return null
  const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
  const packed = zip.subarray(start, start + packedSize)
  if (packed.length !== packedSize) return null
  if (method === 0) return packed.toString('utf8')
  if (method !== 8) return null
  try {
    return (await inflate(packed, { maxOutputLength: Math.max(1, max) })).toString('utf8')
  } catch {
    return null
  }
}
