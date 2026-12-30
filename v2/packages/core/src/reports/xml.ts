// Reads the XML that test runners write. It knows no document types and no entities of its own, so a report cannot make
// it open a file or blow it up.

export interface XmlElement {
  name: string
  attributes: Record<string, string>
  children: XmlElement[]
  /** The text directly in it. */
  text: string
}

const TOKEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([^\s/>!?][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/y
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

const decoded = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (all, hex, decimal, name) => {
    if (name) return NAMED[String(name).toLowerCase()]!
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal)
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : all
  })

/** The root element. Null when the text is not complete XML, or has a document type. */
export function parseXml(text: string): XmlElement | null {
  const top: XmlElement = { name: '', attributes: {}, children: [], text: '' }
  const open = [top]
  TOKEN.lastIndex = text.startsWith('\ufeff') ? 1 : 0
  while (TOKEN.lastIndex < text.length) {
    const token = TOKEN.exec(text)
    if (!token) return null
    const [, cdata, closing, name, attributes, empty, plain] = token
    const parent = open.at(-1)!
    if (cdata !== undefined) parent.text += cdata
    else if (plain !== undefined) parent.text += decoded(plain)
    else if (closing) {
      if (open.length === 1 || parent.name !== name) return null
      open.pop()
    } else if (name !== undefined) {
      const element: XmlElement = { name, attributes: {}, children: [], text: '' }
      for (const [, key, double, single] of attributes!.matchAll(ATTRIBUTE)) {
        element.attributes[key!] = decoded(double ?? single ?? '')
      }
      parent.children.push(element)
      if (!empty) open.push(element)
    }
  }
  return open.length === 1 && top.children.length === 1 ? top.children[0]! : null
}
