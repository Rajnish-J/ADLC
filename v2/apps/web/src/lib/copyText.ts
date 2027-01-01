import { toast } from 'sonner'

/** @param what What it is, for the message. For example "Code". */
export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
    return true
  } catch {
    toast.error('The browser did not allow copying. Select the text instead.')
    return false
  }
}
