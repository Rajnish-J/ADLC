import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Joins class names. A later Tailwind class wins over an earlier one for the same property. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs))
