'use client'
// The box to write in. A slash at the start of a word opens a menu of what can be attached to the chat. The focus stays
// in the box, and a screen reader follows the marked choice.
import type { ChatOption } from '@adlc/contracts'
import { Plus } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '../../../../components/ui/button.tsx'
import { Textarea } from '../../../../components/ui/textarea.tsx'
import { KIND_NAMES, matching, tokenAt, withoutToken, withSlash } from '../slash.ts'

interface MessageBoxProps {
  value: string
  onChange: (text: string) => void
  onSend: () => void
  /** What is not attached yet. */
  options: readonly ChatOption[]
  onAttach: (option: ChatOption) => void
  /** No message can be written. */
  disabled: boolean
  /** Nothing can be attached now. */
  busy: boolean
}

export function MessageBox({ value, onChange, onSend, options, onAttach, disabled, busy }: MessageBoxProps) {
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(0)
  const [focused, setFocused] = useState(false)
  const [marked, setMarked] = useState(0)
  /** The place of the slash whose menu was closed with Escape. */
  const [closed, setClosed] = useState<number | null>(null)
  /** Where the cursor goes after the text was changed here. */
  const move = useRef<number | null>(null)

  const token = focused && !busy ? tokenAt(value, cursor) : null
  const open = token !== null && token.start !== closed
  const groups = open ? matching(options, token.query) : []
  const choices = groups.flatMap((group) => group.options)
  const current = choices[Math.min(marked, choices.length - 1)]
  const idOf = (option: ChatOption) => `${id}-${choices.indexOf(option)}`

  useLayoutEffect(() => {
    if (move.current === null) return
    box.current?.setSelectionRange(move.current, move.current)
    move.current = null
  }, [value])
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [marked, open])

  function write(text: string, at: number) {
    move.current = at
    setCursor(at)
    onChange(text)
  }

  function pick(option: ChatOption) {
    if (!token) return
    write(withoutToken(value, token), token.start)
    setMarked(0)
    onAttach(option)
  }

  function showMenu() {
    const at = box.current?.selectionStart ?? value.length
    const next = withSlash(value, at)
    setClosed(null)
    setMarked(0)
    write(next.text, next.cursor)
    box.current?.focus()
  }

  function press(event: KeyboardEvent<HTMLTextAreaElement>) {
    // While an input method is composing, these keys pick a word.
    if (event.nativeEvent.isComposing) return
    const { key, shiftKey } = event
    if (open && key === 'Escape') {
      event.preventDefault()
      setClosed(token.start)
      return
    }
    if (current && !shiftKey) {
      const at = choices.indexOf(current)
      const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0
      if (step) {
        event.preventDefault()
        setMarked((at + step + choices.length) % choices.length)
        return
      }
      if (key === 'Enter' || key === 'Tab') {
        event.preventDefault()
        pick(current)
        return
      }
    }
    if (key !== 'Enter' || shiftKey) return
    event.preventDefault()
    onSend()
  }

  return (
    <div className="relative">
      {open && (
        <div className="absolute inset-x-0 bottom-full z-20 mb-2 rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10">
          {choices.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">
              {options.length === 0 ? 'There is nothing to attach here.' : 'Nothing matches.'}
            </p>
          ) : (
            <div
              ref={list}
              id={`${id}-list`}
              role="listbox"
              aria-label="Attach to this chat"
              className="max-h-72 overflow-y-auto overscroll-contain p-1"
            >
              {groups.map(({ kind, options: found, more }) => (
                <div key={kind} role="group" aria-labelledby={`${id}-${kind}`}>
                  <p id={`${id}-${kind}`} className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                    {KIND_NAMES[kind].many}
                    {more > 0 && `, ${more} more: keep typing`}
                  </p>
                  {found.map((option) => (
                    <div
                      key={option.id}
                      id={idOf(option)}
                      role="option"
                      aria-selected={option === current}
                      // The focus stays in the box.
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseMove={() => setMarked(choices.indexOf(option))}
                      onClick={() => pick(option)}
                      className="cursor-pointer rounded-md px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
                    >
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="truncate font-medium">{option.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{option.hint}</span>
                      </span>
                      {option.description && (
                        <span className="block truncate text-xs text-muted-foreground">{option.description}</span>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <p role="status" className="sr-only">
        {open &&
          (choices.length === 0 ? 'Nothing matches.' : `${choices.length} things to attach. Use the arrow keys.`)}
      </p>
      <Textarea
        ref={box}
        aria-label="Message"
        aria-autocomplete="list"
        aria-controls={current ? `${id}-list` : undefined}
        aria-activedescendant={current ? idOf(current) : undefined}
        placeholder="Ask something, or type / to attach an agent, skill or tool"
        className="max-h-48 pr-10"
        maxLength={20_000}
        disabled={disabled}
        value={value}
        onChange={({ target }) => {
          const at = target.selectionStart
          // Another slash opens the menu again.
          if (tokenAt(target.value, at)?.start !== closed) setClosed(null)
          setMarked(0)
          setCursor(at)
          onChange(target.value)
        }}
        onSelect={({ currentTarget }) => setCursor(currentTarget.selectionStart)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={press}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-1.5 right-1.5"
        aria-label="Attach"
        title="Attach an agent, skill or tool"
        disabled={disabled || busy}
        onClick={showMenu}
      >
        <Plus aria-hidden />
      </Button>
    </div>
  )
}
