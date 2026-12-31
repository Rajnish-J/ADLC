import { Server } from 'node:net'
import { onTestFinished, vi } from 'vitest'

/** Lets nobody open a port until the test ends, as the system does with low ones. An administrator could open it. */
export function forbidPort(port: number): void {
  const { listen } = Server.prototype
  const spy = vi.spyOn(Server.prototype, 'listen').mockImplementation(function (this: Server, ...args: unknown[]) {
    if ((args[0] as { port?: number } | null)?.port !== port) return Reflect.apply(listen, this, args) as Server
    process.nextTick(() => this.emit('error', Object.assign(new Error('Not allowed'), { code: 'EACCES' })))
    return this
  })
  onTestFinished(() => spy.mockRestore())
}
