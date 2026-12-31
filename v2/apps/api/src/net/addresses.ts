// Which addresses the server may connect to when a person or a model chose them: an AI provider, an MCP server or a web
// page (ADR 0017). Private, local and reserved networks are refused, so that nobody can reach into the network of the
// server. `guardedFetch` uses it for every connection.
import { BlockList, isIP } from 'node:net'

/** Holds no address of the network: an attacker could otherwise look around with it. */
export class AddressRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AddressRefused'
  }
}

const PRIVATE = 'This address is on a private or local network, which is not allowed.'

const blocked = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4')
}

/** Of IPv6, only the global addresses are allowed, without the ranges in them that lead somewhere else. */
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')
const reserved6 = new BlockList()
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  // An IPv4 address, which could be a private one, is part of these.
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  reserved6.addSubnet(network, prefix, 'ipv6')
}

/** Whether an IP address is on the public internet. False for anything that is not an IP address. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address)
  if (version === 4) return !blocked.check(address, 'ipv4')
  if (version !== 6) return false
  return global6.check(address, 'ipv6') && !reserved6.check(address, 'ipv6')
}

const LOCAL_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa)$/

/** The host as `net` and `dns` want it: without the brackets of IPv6 and the dot at the end. */
export const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')

/** Refuses what can be told from the address alone. What a name resolves to is checked when connecting. */
export function checkAddress(url: URL, { allowPrivate = false }: { allowPrivate?: boolean } = {}): void {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new AddressRefused('Only addresses that start with http:// or https:// are allowed.')
  }
  if (url.username || url.password) throw new AddressRefused('An address with a user name or password is not allowed.')
  if (allowPrivate) return
  const host = hostOf(url)
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new AddressRefused(PRIVATE)
  } else if (!host.includes('.') || LOCAL_NAME.test(host.toLowerCase())) {
    throw new AddressRefused(PRIVATE)
  }
}

/** Refuses what a name resolves to, when any of the addresses is not public. */
export function checkResolved(addresses: readonly { address: string }[]): void {
  if (addresses.length === 0 || !addresses.every(({ address }) => isPublicAddress(address))) {
    throw new AddressRefused(PRIVATE)
  }
}
