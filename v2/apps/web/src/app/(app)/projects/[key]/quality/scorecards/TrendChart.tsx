'use client'
// How a measure changed. Points with too few runs are gaps in the line. The table below the chart has the same data.
import type { Trend } from '@adlc/contracts'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { counted, MEASURES, pointText, spanText, tickText, ticksFor } from '../quality.ts'

const HEIGHT = 200
/** The drawing has a width of its own, and is stretched. Lines keep their thickness, and texts are not in it. */
const WIDTH = 1_000

type Point = Trend['points'][number]
const valueOf = ({ measured }: Point) => (measured.kind === 'value' ? measured.value : null)

/** The parts of the line between the gaps. */
export function partsOf(points: readonly Point[], x: (at: number) => number, y: (value: number) => number): string[] {
  const parts: string[][] = [[]]
  for (const [at, point] of points.entries()) {
    const value = valueOf(point)
    if (value === null) parts.push([])
    else parts.at(-1)!.push(`${x(at)},${y(value)}`)
  }
  return parts.filter((part) => part.length > 1).map((part) => part.join(' '))
}

export function TrendChart({ trend: { measure, points } }: { trend: Trend }) {
  const plot = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<number | null>(null)
  const values = points.flatMap((point) => valueOf(point) ?? [])
  const ticks = ticksFor(measure, values)
  const top = ticks.at(-1)!
  const share = (index: number) => (index + 0.5) / points.length
  const y = (value: number) => (top === 0 ? 1 : 1 - value / top)
  const lines = partsOf(
    points,
    (index) => share(index) * WIDTH,
    (value) => y(value) * HEIGHT,
  )
  const picked = at === null ? undefined : points[at]
  const { label } = MEASURES[measure]

  function follow(event: PointerEvent) {
    const { left, width } = plot.current!.getBoundingClientRect()
    setAt(Math.min(points.length - 1, Math.max(0, Math.floor(((event.clientX - left) / width) * points.length))))
  }
  function move(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (event.key === 'Escape') setAt(null)
    if (!step) return
    event.preventDefault()
    setAt((now) => Math.min(points.length - 1, Math.max(0, (now ?? (step > 0 ? -1 : points.length)) + step)))
  }

  if (values.length === 0) {
    return (
      <p className="rounded-md border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        No part of this time has enough runs for a number, so there is no line to draw.
      </p>
    )
  }
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-2 text-xs text-muted-foreground tabular-nums">
      <div aria-hidden className="relative" style={{ height: HEIGHT }}>
        {/* The widest one gives the column its width. */}
        <span className="invisible">
          {ticks.map((tick) => tickText(measure, tick)).sort((a, b) => b.length - a.length)[0]}
        </span>
        {ticks.map((tick) => (
          <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(tick) * 100}%` }}>
            {tickText(measure, tick)}
          </span>
        ))}
      </div>
      <div
        ref={plot}
        role="slider"
        tabIndex={0}
        aria-label={`${label} over time. The arrow keys go through its ${points.length} points`}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={(at ?? points.length - 1) + 1}
        aria-valuetext={textOf(measure, points[at ?? points.length - 1]!)}
        onPointerMove={follow}
        onPointerDown={follow}
        onPointerLeave={() => setAt(null)}
        onKeyDown={move}
        onBlur={() => setAt(null)}
        className="relative touch-pan-y rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        style={{ height: HEIGHT }}
      >
        <svg
          aria-hidden
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          {ticks.map((tick) => (
            <line
              key={tick}
              x1={0}
              x2={WIDTH}
              y1={y(tick) * HEIGHT}
              y2={y(tick) * HEIGHT}
              vectorEffect="non-scaling-stroke"
              className="stroke-border"
            />
          ))}
          {at !== null && (
            <line
              x1={share(at) * WIDTH}
              x2={share(at) * WIDTH}
              y1={0}
              y2={HEIGHT}
              vectorEffect="non-scaling-stroke"
              className="stroke-muted-foreground"
            />
          )}
          {lines.map((line) => (
            <polyline
              key={line}
              points={line}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className="stroke-indigo-600 dark:stroke-indigo-500"
            />
          ))}
        </svg>
        {points.map((point, index) => {
          const value = valueOf(point)
          return value === null ? null : (
            <span
              key={point.from}
              aria-hidden
              className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-600 ring-2 ring-card dark:bg-indigo-500 ${index === at ? 'size-3' : 'size-2'}`}
              style={{ left: `${share(index) * 100}%`, top: `${y(value) * 100}%` }}
            />
          )
        })}
        {picked && (
          <div
            aria-hidden
            className={`pointer-events-none absolute top-2 z-10 w-max max-w-48 rounded-md border bg-popover px-3 py-2 text-popover-foreground shadow-md ${share(at!) > 0.5 ? '-translate-x-full -ml-2' : 'ml-2'}`}
            style={{ left: `${share(at!) * 100}%` }}
          >
            <p className="text-sm font-semibold">{pointText(measure, picked.measured)}</p>
            <p className="text-muted-foreground">{spanText(picked)}</p>
            {picked.measured.kind !== 'not_reported' && (
              <p className="text-muted-foreground">{counted(picked.measured.runs, 'run')} with data</p>
            )}
          </div>
        )}
      </div>
      <span />
      <div aria-hidden className="flex justify-between pt-2">
        <span>{points[0]!.from.slice(0, 10)}</span>
        <span>{points.at(-1)!.to.slice(0, 10)}</span>
      </div>
    </div>
  )
}

const textOf = (measure: Trend['measure'], point: Point) => `${spanText(point)}: ${pointText(measure, point.measured)}`
