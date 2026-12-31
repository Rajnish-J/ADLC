'use client'
import { Download } from 'lucide-react'
import { Button } from '../../../../../components/ui/button.tsx'
import { toCsv } from '../../../../../lib/csv.ts'

interface CsvButtonProps {
  /** Without its ending. */
  name: string
  rows: (string | number | null)[][]
}

/** Saves what the page shows, for a program for tables. */
export function CsvButton({ name, rows }: CsvButtonProps) {
  function save() {
    // The mark at the start makes Excel read the text as UTF-8.
    const url = URL.createObjectURL(new Blob(['\uFEFF', toCsv(rows)], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${name}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }
  return (
    <Button variant="outline" size="sm" onClick={save}>
      <Download aria-hidden />
      Export as CSV
    </Button>
  )
}
