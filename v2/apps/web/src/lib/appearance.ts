// The theme and font a person can choose. They are kept in localStorage and in their account's preferences.
export const THEMES = ['light', 'dark', 'system'] as const
export const FONTS = ['ubuntu', 'poppins'] as const
export type Theme = (typeof THEMES)[number]
export type Font = (typeof FONTS)[number]

export interface Appearance {
  theme?: Theme
  font?: Font
}

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((candidate) => candidate === value)

/** What can be used of saved preferences. Anything else in them is ignored. */
export function parseAppearance(saved: Record<string, unknown>): Appearance {
  return { theme: oneOf(THEMES, saved.theme), font: oneOf(FONTS, saved.font) }
}

/** Runs in <head> before the first paint, so that the page never flashes in the other theme or font. */
export const APPEARANCE_SCRIPT = `try{var d=document.documentElement,t=localStorage.getItem('theme');d.classList.toggle('dark',t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches));if(localStorage.getItem('font')==='poppins')d.dataset.font='poppins'}catch(e){}`
