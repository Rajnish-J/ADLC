# UI/UX standard: build this application to the design system below

> **In this repository** (decided with #33): sign-in is Google and GitHub only, so the login page has no password form.
> The notification bell, "What's new", workspace switcher and sidebar primary actions arrive when something backs them.
> Pages that must answer with a redirect or a 404 use `Suspense` inside the page rather than `loading.tsx`.

You are building (or restyling) the frontend of **ADLC**: a platform for running AI agents across the software development lifecycle.
Its main sections are: Projects, Stories, Workflows, Code, Chat, Agents and skills, Memory, Activity, Settings.
Its main records are: projects, stories, tasks, workflows, runs, approvals, repositories, agents, skills, memories.

Follow this document as the single source of truth for layout, components, color, type,
motion and behaviour. Do not invent a different visual style. Where this document does not
cover a case, extend the nearest pattern in it. If the application already exists, change
its presentation only and keep its behaviour, routes and data unchanged.

The product feel: calm, neutral, compact and precise. A black, white and grey base, color
used only to carry meaning, floating translucent panels, soft shadows, quick small motion.

---

## 1. Stack

- Next.js 16 (App Router, React Server Components), React 19, TypeScript
- Tailwind CSS v4 (CSS-first config, no `tailwind.config.js`), `tw-animate-css`
- shadcn/ui, style `base-nova`, base color `neutral`, CSS variables on, built on
  **Base UI** (`@base-ui/react`), not Radix
- `lucide-react` icons, `sonner` toasts, `class-variance-authority`, `clsx` + `tailwind-merge`
- `react-hook-form` + `zod`, `date-fns`, `react-day-picker`, `recharts`,
  `@tanstack/react-table`, `@dnd-kit/*`

`cn()` in `lib/utils.ts` is `twMerge(clsx(inputs))`.

Base UI composes triggers with a `render` prop, not `asChild`:
`<DialogTrigger render={<Button>New</Button>} />`. `Button` must be a client component, or
triggers rendered through it cause hydration errors.

If the project uses another framework, keep every token, measurement and behaviour here and
translate only the code.

---

## 2. Design tokens

Put this in `app/globals.css`. Use only semantic tokens (`bg-background`,
`text-muted-foreground`, `border-border`) for surfaces and text. Never hard-code grays or hex.

```css
@import "tailwindcss";
@import "tw-animate-css";
@import "shadcn/tailwind.css";

@custom-variant dark (&:is(.dark *));

@theme inline {
  --color-background: var(--background);   --color-foreground: var(--foreground);
  --color-card: var(--card);               --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);         --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);         --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);     --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);             --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);           --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-border: var(--border);           --color-input: var(--input);   --color-ring: var(--ring);
  --color-chart-1: var(--chart-1);         --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);         --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-sidebar: var(--sidebar);         --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);
  --font-sans: var(--font-sans);  --font-mono: var(--font-mono);  --font-heading: var(--font-sans);
  --radius-sm: calc(var(--radius) * 0.6);  --radius-md: calc(var(--radius) * 0.8);
  --radius-lg: var(--radius);              --radius-xl: calc(var(--radius) * 1.4);
  --radius-2xl: calc(var(--radius) * 1.8); --radius-3xl: calc(var(--radius) * 2.2);
  --radius-4xl: calc(var(--radius) * 2.6);
}

:root {
  --font-sans: var(--font-ubuntu), "Segoe UI", Arial, sans-serif;
  --font-mono: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  --radius: 0.625rem;

  --background: oklch(1 0 0);              --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0);                    --card-foreground: oklch(0.145 0 0);
  --popover: oklch(1 0 0);                 --popover-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);             --primary-foreground: oklch(0.985 0 0);
  --secondary: oklch(0.97 0 0);            --secondary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.97 0 0);                --muted-foreground: oklch(0.556 0 0);
  --accent: oklch(0.97 0 0);               --accent-foreground: oklch(0.205 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --border: oklch(0.922 0 0);              --input: oklch(0.922 0 0);
  --ring: oklch(0.708 0 0);
  --chart-1: oklch(0.87 0 0);  --chart-2: oklch(0.556 0 0);  --chart-3: oklch(0.439 0 0);
  --chart-4: oklch(0.371 0 0); --chart-5: oklch(0.269 0 0);
  --sidebar: oklch(0.985 0 0);             --sidebar-foreground: oklch(0.145 0 0);
  --sidebar-primary: oklch(0.205 0 0);     --sidebar-primary-foreground: oklch(0.985 0 0);
  --sidebar-accent: oklch(0.97 0 0);       --sidebar-accent-foreground: oklch(0.205 0 0);
  --sidebar-border: oklch(0.922 0 0);      --sidebar-ring: oklch(0.708 0 0);

  --dock-clearance: calc(5.75rem + env(safe-area-inset-bottom, 0px));
}

.dark {
  --background: oklch(0.145 0 0);          --foreground: oklch(0.985 0 0);
  --card: oklch(0.205 0 0);                --card-foreground: oklch(0.985 0 0);
  --popover: oklch(0.205 0 0);             --popover-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);             --primary-foreground: oklch(0.205 0 0);
  --secondary: oklch(0.269 0 0);           --secondary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.269 0 0);               --muted-foreground: oklch(0.708 0 0);
  --accent: oklch(0.269 0 0);              --accent-foreground: oklch(0.985 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --border: oklch(1 0 0 / 10%);            --input: oklch(1 0 0 / 15%);
  --ring: oklch(0.556 0 0);
  --sidebar: oklch(0.205 0 0);             --sidebar-foreground: oklch(0.985 0 0);
  --sidebar-primary: oklch(0.488 0.243 264.376);
  --sidebar-primary-foreground: oklch(0.985 0 0);
  --sidebar-accent: oklch(0.269 0 0);      --sidebar-accent-foreground: oklch(0.985 0 0);
  --sidebar-border: oklch(1 0 0 / 10%);    --sidebar-ring: oklch(0.556 0 0);
}

@layer base {
  * { @apply border-border outline-ring/50; }
  body { @apply bg-background text-foreground; }
  html { @apply font-sans; }
}
```

### Color meaning

The base is neutral. Primary buttons are near-black in light mode and near-white in dark
mode. Hue is only for meaning, always as a soft tint plus readable text:

- Soft chip: `bg-{hue}-500/15 text-{hue}-600 dark:text-{hue}-300`
- Solid swatch, dot or bar: `bg-{hue}-500 dark:bg-{hue}-400`
- **indigo**: current navigation item and the app's brand accent
- **sky**: to do, informational, medium priority
- **amber**: in progress, warning, high priority, 80% or more of a limit
- **emerald**: done, success, on target
- **rose**: overdue, urgent, over limit, error
- **violet**: secondary metrics
- **slate**: neutral or low priority

Write accent classes as complete literal strings in a lookup map. Never build them by string
interpolation, or Tailwind will not generate them. Offer user-selectable colors (tags,
categories) only from this set, with a round swatch in the picker.

---

## 3. Light, dark and system theme

- Three choices: Light, Dark, System. Default System. Class based: `.dark` on `<html>`.
- A tiny inline script injected into `<head>` with `useServerInsertedHTML` (emit it once)
  reads `localStorage.theme` and `prefers-color-scheme` and toggles `.dark` before first
  paint, so there is never a flash. Do not use `next-themes`: its script inside the React
  tree breaks hydration on React 19.
- `ThemeProvider` exposes `theme`, `resolvedTheme`, `setTheme`. While on System, follow OS
  changes live.
- When switching, inject `*,*::before,*::after{transition:none!important}` for two animation
  frames so colors change instantly.
- `<html suppressHydrationWarning>`. Any component that shows theme-dependent content waits
  for a `mounted` flag.
- Toasts receive `resolvedTheme`.
- Entry points: an item in the account menu (sun / moon icon), a segmented control in
  Settings → Appearance (SunMedium, MoonStar, Monitor), and a button at the bottom of the
  navigation rail.
- Save the choice to the user's account as well as `localStorage`, so it follows them to
  other devices. Apply instantly, save after a 400 ms debounce, and on failure roll back and
  show an error toast.

### Font

Ubuntu (300, 400, 500, 700) through `next/font/google`, `display: swap`. Optional second font
Poppins (`preload: false`), chosen in Settings and applied with `<html data-font="poppins">`
overriding `--font-sans`. Same no-flash script and persistence as the theme.

---

## 4. Typography, spacing, shape, depth

| Use | Classes |
|---|---|
| Page title (`h1`, one per page) | `text-2xl font-semibold tracking-tight` (`md:text-3xl` on rail modules) |
| Page description | `text-sm text-muted-foreground`, max `max-w-3xl` |
| Card title | `text-base font-medium` |
| Stat label | `text-sm font-medium text-muted-foreground` |
| Stat value | `text-3xl font-semibold tracking-tight tabular-nums` |
| Body and controls | `text-sm` |
| Helper and meta | `text-xs text-muted-foreground` |
| Field label | `text-sm font-medium` |

- All numbers, money, dates in columns and counters use `tabular-nums`.
- Sentence case everywhere ("New project", "Account settings"). Do not use all caps.
- Page padding `p-4 md:p-6`. Gap between sections `gap-6`, inside grids `gap-4`, inside a
  form `space-y-4`, label to field `space-y-2`.
- Radius: controls `rounded-lg`, cards `rounded-xl`, floating panels `rounded-2xl`, pills
  and icon-only round buttons `rounded-full`.
- Borders are hairlines: `border-border/60` or `/70`. Cards use `ring-1 ring-foreground/10`
  instead of a border.
- Shadows are soft: `shadow-sm` on cards, `shadow-lg shadow-black/5 dark:shadow-black/30`
  on floating panels.
- **Glass recipe** (floating panels): `rounded-2xl border border-border/70 bg-background/80
  shadow-lg shadow-black/5 backdrop-blur-xl dark:shadow-black/30`.
- z-index: sidebar 10, sticky header 30, phone dock 40, dialogs, sheets, popovers and menus 50.
- Icons: lucide only, `size-4` in text and buttons, `size-5` on rails.

**Icon tile** (used in headers, empty states, stat cards): a `size-7`, `size-8` or `size-12`
rounded square (`rounded-lg`, or `rounded-2xl` when large) with a soft accent tint and a
centered icon.

---

## 5. Application shell

Responsive breakpoints: phone below `md` (768px), tablet `md`, desktop `lg` (1024px).

```text
md and up                                     phone
+--16px-------------------------------+       +--------------------+
| [floating   ]  [floating content  ] |       | header             |
| [sidebar    ]  [  header 56px     ] |       | page, edge to edge |
| [card       ]  [  page header     ] |       |                    |
| [           ]  [  scrolling body  ] |       |   [floating dock]  |
+-------------------------------------+       +--------------------+
```

- Behind everything, a fixed, non-interactive **glow backdrop** at the top left: two large
  blurred circles (`size-[40rem]` at `-left-48 -top-48` and `size-[28rem]` at
  `-top-24 left-40`, both `blur-3xl`), `bg-indigo-400/15 dark:bg-indigo-500/10` and
  `bg-sky-300/15 dark:bg-sky-500/10`. It sits at `-z-10` under a `relative isolate` wrapper.
- The sidebar and the content area are two separate glass cards, inset 16px from the
  viewport with a 16px gap between them.
- The content card is clamped to the viewport: `h-svh overflow-hidden md:my-4 md:mr-4
  md:h-[calc(100svh-2rem)]` plus the glass recipe. The document never scrolls on desktop;
  each page scrolls inside its own region. Every page root is
  `flex h-full flex-1 flex-col overflow-hidden`, and the body is a `ScrollArea` with
  `min-h-0 flex-1`. Use `h-svh`, not `min-h-svh`.

### 5.1 Sidebar (tablet and desktop)

Use the shadcn `Sidebar` with `variant="floating"` and `collapsible="icon"`.

- Width: `--sidebar-width: 18rem` (a 16rem card plus 16px padding each side);
  `--sidebar-width-icon: 3.5rem`. Container padding `p-4`.
- Inner card: `rounded-2xl border border-sidebar-border/70 bg-sidebar/70 shadow-lg
  backdrop-blur-xl`.
- Toggle with the header button, `Ctrl/Cmd+B`, or the thin rail on its edge. Remember the
  state in a `sidebar_state` cookie (7 days) and read it on the server so reload keeps it.
- Width transition: 200 ms linear.

Order, top to bottom:

1. **Header**: a large row with the app logo, name and a version badge
   (`Badge variant="outline"`, mono 10px, dot when there is an unseen release) that opens a
   "What's new" dialog. Below it a **workspace switcher** (two-line trigger: name plus
   subtitle, `ChevronsUpDown`; menu with labelled groups, a check on the active entry,
   "Manage" and "Create" items at the end). Omit the switcher if the app has one workspace.
2. **Primary actions**: full width, left aligned, icon plus label. The main one filled, the
   second `outline`. When collapsed each becomes a 40px circle.
3. **Main navigation**: `SidebarMenuButton`s with icon and label.
4. **Contextual groups**: labelled lists (recent items, a tree of folders and records) with
   count badges, a drag handle and a `...` menu that appear on row hover. Drag to reorder.
5. **Footer**: utility actions such as "Collapse all".

**Active item (signature detail, reproduce exactly):**

- Button: `bg-indigo-500/12 font-medium text-indigo-700 dark:bg-indigo-400/15
  dark:text-indigo-300`
- A 3px by 20px bar flush with the card's inner left edge, rounded on the right, in
  `bg-indigo-500 dark:bg-indigo-400`, that scales in vertically over 200 ms ease-out.
- Set `aria-current="page"`.

Collapsed: items are 40px circles centered in the rail, labels move to right-side tooltips,
group lists and badges hide.

### 5.2 Top header

A 56px bar inside the content card:
`sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border/60
bg-background/80 px-4 backdrop-blur md:px-6`.

- Left: sidebar toggle (`ghost`, `icon-sm`, `PanelLeft`), then a vertical hairline, then the
  breadcrumb: `Section / Current page` in `text-sm text-muted-foreground`, the last part in
  `text-foreground`.
- Right: notification bell, optional page-specific action, account menu.

Pages publish their breadcrumb and extra action into the header through a small context
(`<HeaderBreadcrumb>`, `<HeaderTrailing>`), so the header knows nothing about any page.

**Notification bell**: `ghost icon-sm` with a count bubble (max "9+"). Opens a popover
(`w-80 sm:w-96`) with a title row, "Mark all read", a list that scrolls past `max-h-80`, and
loading and empty states. Poll or subscribe for updates.

**Account menu**: a 32px avatar (image or initials) in a 40px button. Menu `w-64`: name and
email, a current-area chip, area switching, Account settings, Notifications, Theme,
What's new with version, separator, Sign out in the destructive style. A dot on the avatar
marks an unseen release.

### 5.3 Page header band

Below the top bar, not scrolling:
`shrink-0 border-b border-border/60 bg-background/80 px-4 py-4 backdrop-blur md:px-6`.

- Left: `h1` with count or status badges beside it (`Badge variant="secondary"`, e.g.
  "12 projects", "68% done"), description underneath.
- Right (wraps below on small screens): filters, then secondary actions, then the one
  primary action.
- On phones, hide the description on dense work pages and fold secondary actions behind an
  "Options" button with a rotating chevron. The primary action stays visible.

### 5.4 Phone navigation: floating dock

Below `md` the sidebar is replaced by a floating glass dock, centered at the bottom:

- 3 to 4 main destinations plus a "Menu" (or "More") item that opens the sidebar or a
  bottom sheet with everything else.
- Bar: `h-[3.75rem] rounded-[1.6rem] border border-white/50 bg-background/45 px-2 pb-2
  backdrop-blur-2xl backdrop-saturate-150 dark:border-white/10 dark:bg-zinc-900/45` with a
  soft outer shadow and an inner top highlight. Bottom padding respects the safe area.
- Items are 42px squircle tiles (`rounded-[30%]`). Like the macOS Dock, the tile under a
  finger or pointer grows to 58px with a cosine falloff over 96px; its label floats above.
  A tapped tile bounces once.
- Active item: accent tinted tile and a 4px dot under it.
- Slides away when scrolling down or while a text field has focus; returns on scroll up,
  near the top, and on route change.
- Entry animation: rise and scale in over 0.55s.
- No magnification, bounce or slide for `prefers-reduced-motion`.
- Scroll areas get `max-md:pb-(--dock-clearance)`; toasts and floating buttons sit above it.

### 5.5 Alternative shell for an app with several modules

If the app has distinct modules, each gets its own accent hue (glow backdrop, logo gradient,
active state) and uses the same frame with a slimmer **rail**: a fixed glass card
(`w-14`, `lg:w-[72px]` collapsed, `w-60` expanded) holding a gradient logo tile
(`bg-gradient-to-br`, white icon), the section list, then at the bottom Settings, the theme
button and buttons to switch modules. Same toggle, shortcut, cookie, active bar and
tooltips as the sidebar. In this shell there is no 56px top bar: the page header holds the
toggle, breadcrumb, `h1`, description, controls, bell and account menu, and scrolls with the
page.

---

## 6. Components

Generate these with shadcn (`base-nova`), then apply these specifics.

### Buttons

- Variants: `default` (filled primary, hover 80%), `outline`, `secondary`, `ghost`,
  `destructive` (soft: `bg-destructive/10 text-destructive`, not solid red), `link`.
- Sizes: default `h-8`, `xs` h-6, `sm` h-7, `lg` h-9, icon sizes 24/28/32/36px.
- `cursor-pointer`, 1px press-down on active, focus ring `ring-3 ring-ring/50`, disabled 50%.
- While submitting: disabled, with a pending label ("Saving...", "Creating project...").
- One primary button per view.

### Inputs, textarea, select

- `h-8 rounded-lg border-input`, transparent in light, `bg-input/30` in dark.
- `text-base` on phones and `md:text-sm`, so iOS does not zoom.
- Focus: `border-ring ring-3 ring-ring/50`. Invalid: `aria-invalid` with destructive border
  and ring.
- Textarea grows with content (`field-sizing-content`, `min-h-16`).
- Select popups match the trigger width and show a check on the selected item.
- Never use a native `<select>` or native date input.

### Date and time pickers

An outline button showing the icon and formatted value, or muted placeholder. On desktop it
opens an anchored popover. **On phones and touch screens it opens a bottom sheet**
(`rounded-t-2xl`, `max-h-[85svh]`, titled, with larger day cells). Build one `PickerSurface`
component that decides, and use it for every picker.

### Cards

`rounded-xl bg-card ring-1 ring-foreground/10`, 16px spacing (12px for `size="sm"`), parts:
header, title, description, action, content, footer (`border-t bg-muted/50`). Over the glow
backdrop use `bg-card/80 backdrop-blur`. A card that is a link is one tab stop with a hover
tint and accent border; never nest buttons inside the link.

### Badges and pills

`h-5 rounded-4xl px-2 text-xs font-medium`. Tags are soft accent chips with a small tag
icon and no border. Table status counts use `min-w-7 rounded-md px-1.5 py-0.5 text-xs`.

### Tabs and segmented controls

Pick by job:

1. **Content tabs** (settings, detail views): `TabsList` is a muted `h-8 rounded-lg p-[3px]`
   track; the active tab is `bg-background shadow-sm` (dark: `bg-input/30` with a border).
2. **Line tabs**: transparent track, 2px underline on the active tab.
3. **Route tabs** (each tab has its own URL): a row of links with a `border-b`, `h-10 px-3
   text-sm font-medium`, a 2px accent underline on the active one, horizontal scroll with no
   visible bar on phones, active tab scrolled into view.
   Pages that belong together share one tab and get a second row below it, on `bg-muted/40`,
   as the pages of Insights do. Never a third row.
4. **Range filter**: a pill track `rounded-full border bg-card/70 p-1`; segments
   `rounded-full px-3 py-1 text-xs`; active is a soft accent tint. Shorter labels on phones.
   Keep the value in the URL.
5. **Option picker** (theme, week start): `inline-flex rounded-lg border p-1`; active is
   `bg-primary text-primary-foreground`; use `aria-pressed`.

### Dialogs and sheets

- Dialog: centered, `rounded-xl p-4`, overlay `bg-black/10` with a slight blur, 100 ms fade
  and zoom from 95%, close button top right. Widths: confirm `sm:max-w-sm`, simple form
  `sm:max-w-md`, standard form `sm:max-w-lg`, large `sm:max-w-xl` to `3xl`.
- Always a title plus a one-sentence description.
- Footer: full-bleed `border-t bg-muted/50 p-4`, buttons right aligned, stacked in reverse
  on phones. Cancel is `outline`.
- Long dialogs: header and footer stay fixed, the body scrolls.
- Frequent create and edit forms are a dialog from `md` up and a **bottom sheet** on phones
  (`max-h-[92svh] rounded-t-2xl`, footer padded for the safe area).
- A side sheet or large dialog opened from a URL parameter (`?item=id`) is used for record
  details, so it can be linked and survives reload.

### Menus, popovers, tooltips

- Menu items: `rounded-md px-1.5 py-1 text-sm`, icon first, grouped with small muted labels
  and separators. Destructive items last.
- Row actions live behind a `MoreHorizontal` button: Edit, Move, separator, Delete.
- Popovers `rounded-lg border shadow-md`.
- Tooltips are inverted (`bg-foreground text-background text-xs`) with an arrow and no delay.
  Every icon-only button has a tooltip or title, and always an `aria-label`.

### Switch and checkbox

Switch `h-5 w-9` (small `h-4 w-7`), primary when on. Checkbox `size-4 rounded-[4px]
border-2`, filled primary when checked, with an indeterminate state.

### Tables

- Inside a card or a bordered `rounded-xl` scroll area. Header `text-xs
  text-muted-foreground`, sticky when the table scrolls. Rows `border-b hover:bg-muted/50`.
- Numbers right aligned and `tabular-nums`. The primary cell is a link, `font-medium
  hover:underline`. Long text truncates.
- Row actions in a `...` menu. Multi-select shows a bulk action bar.
- Group date-based data under sticky day headings with totals.
- **On phones replace the table with a list**: bordered rounded list, each row two lines
  (title and meta) with the key value on the right. Never make users scroll a table sideways.
- Page long lists with a centered "Load more" button.

### Simple lists

`ul` with `divide-y divide-border/60 rounded-md border`, rows `px-3 py-2`, content left,
meta or action right.

### Scrolling

Wrap **every** scrolling region in the themed `ScrollArea` (Base UI): a 10px track and a
rounded `bg-border` thumb, with `viewportClassName` for max heights and dock padding. Add a
horizontal `ScrollBar` for boards. No native scrollbars and no global scrollbar CSS.

### Toasts

`sonner`, themed from popover tokens. Short past-tense success ("Project updated"). Errors
say what failed and what to do ("Couldn't save your settings. Check your connection and try
again."). Destructive actions that can be reversed show an **Undo** action for 5 seconds.

---

## 7. Page patterns

### Dashboard

Page header with badges and a filter, then a scrolling body: a stat grid
(`sm:grid-cols-2 lg:grid-cols-4`), a chart row (`lg:grid-cols-3`), then a detail table card.

- **Stat card**: label left, colored icon right; large value; one line of helper text.
- **Richer KPI card**: icon tile and label; value, unit and caption; a `h-1.5` progress bar
  with percentage; a detail line. Optional quick-action button as a sibling of the link.
- Changing a filter runs in a React transition and shows skeletons immediately.

### Charts

Recharts inside a shadcn `ChartContainer`, colors from CSS variables, muted axis text, faint
grid, themed tooltip, legend under the chart, title and description on the card. Neutral
`--chart-1..5` for plain series; semantic hues when a series means good or bad. Donuts show
the total in the center.

### Progress

Linear meters are `h-1.5` or `h-2 rounded-full bg-muted`; neutral below 80%, amber from 80%,
rose over 100%, with a caption such as "X of Y spent". Circular ring for one daily target.
Give both `role="meter"` or an `aria-label`.

### Board (kanban)

Horizontal grid of columns (`auto-cols-[minmax(16rem,1fr)] md:auto-cols-[minmax(20rem,1fr)]`).
Column: `rounded-lg border bg-card/80 p-3 backdrop-blur`, a color dot, name, count badge,
its own scrolling card list and an outline "Add" button at the bottom. Card:
`rounded-lg border bg-background/90 p-4 shadow-sm`, lifts 2px on hover with a primary tinted
border; edit and delete icons fade in on hover or focus. Drag starts after 5px of movement,
the overlay card tilts 2 degrees, the drop column is tinted. Update optimistically and roll
back with a toast on failure.

### Settings

Page header, then content tabs: General, {DOMAIN_TAB}, Appearance, Notifications, Security.
Each setting group is a card with a title, a one-line description saying whether it is saved
to the account, and its controls. Small choices save instantly without a Save button.

### Forms

- Stacked fields, two columns (`sm:grid-cols-2`) for short related pairs.
- Mark required fields with a destructive `*`, or optional ones with a muted "(optional)".
- zod validation shared with the server, shown on touch, as `text-xs` or `text-sm
  text-destructive` under the field.
- Submit button right aligned with a pending label. Success toast, or navigation when the
  action redirects. Never lose typed input on failure.
- Smart helpers: defaults from user preferences, chips of recent values, live previews of
  what was typed, gentle amber hints for unusual values.

### Delete

A confirm dialog naming the item and saying exactly what else is removed and that it cannot
be undone, with outline Cancel and a red-text confirm button. For cheap reversible deletes,
skip the dialog and offer Undo.

### Onboarding and first use

A short step wizard with a progress indicator, Back and Next, and two large choice cards
(icon, title, one sentence) where the user picks how to start.

### Login

Always dark, whatever the app theme. Full screen `#05060a` with a subtle animated light-rays
effect from the top, a centered glass card (`max-w-sm rounded-3xl p-8 backdrop-blur-2xl
border-white/10 bg-white/5`), icon tile, large title, inputs `h-12 rounded-2xl` with a
leading icon, password show/hide, remember me, inline error box, full-width submit with a
spinner, an "Or continue with" divider, social button, and a sign in / sign up switch in the
same card.

### Assistant chat (only if the app has one)

A floating round button bottom right that opens a 380 by 560 panel (hidden on the full chat
page), sharing state with a full page. Empty state: large centered title, composer card and
quick-start template cards. Composer: borderless growing textarea, Enter sends and
Shift+Enter adds a line, tool and model pickers, round send button that becomes Stop while
streaming.

---

## 8. Loading, empty and error states (required on every page)

- **Loading**: skeletons that mirror the real layout (`animate-pulse rounded-md bg-muted`),
  never a lone spinner for a page. Add `loading.tsx` per route and `aria-busy`.
- **Empty**: a dashed card (`border-dashed bg-card/60`), centered icon tile, short heading,
  one sentence on what to do, and one or two action buttons. When filters cause the
  emptiness, say so and offer to clear them.
- **Section error**: one failing widget shows its own card with "… couldn't be loaded", "The
  rest of the page is up to date." and Retry. The rest of the page still renders.
- **Page error**: an `error.tsx` card inside the shell, so navigation still works, with a
  plain message, a reference code and "Try again".

---

## 9. Motion

- Color and hover: default Tailwind transition. Overlays: 100 to 150 ms fade and zoom or
  slide. Layout (sidebar, rail): 200 ms linear. Dock visibility: 300 ms ease-out. Progress
  ring: 500 ms.
- Animate only to explain a change. No decorative looping motion outside the login page.
- Honor `prefers-reduced-motion` with `motion-safe:` and `motion-reduce:`.

## 10. Accessibility and interaction rules

- Every interactive element is keyboard reachable with a visible
  `focus-visible:ring-3 ring-ring/50`.
- Navigation items are real links with `aria-current`; a modified click opens a new tab.
- Put view state (tab, filter, range, date, open record) in the URL so Back works.
- One `h1` per page, labelled landmarks, `role="alert"` for errors, `role="status"` for
  warnings, screen-reader text for badge dots.
- Color is never the only signal.
- Hover-only controls also appear on focus, and are reachable on touch screens.
- Respect `env(safe-area-inset-*)` on fixed elements.
- Read `localStorage` or `matchMedia` through `useSyncExternalStore` or after mount, so the
  server and first client render match.

---

## 11. Build order

1. Tokens, fonts, theme provider with the no-flash script.
2. UI primitives in `components/ui/`.
3. Shell: glow backdrop, sidebar, header with slots, account menu, phone dock.
4. Shared states: skeleton, empty, section error, page error, toasts.
5. Pages, using the patterns above.
6. Settings with Appearance.

## 12. Definition of done

Check every page before reporting it finished:

- [ ] Correct in light and dark, with no flash on reload
- [ ] Usable at 360px, 768px and 1440px wide, with no sideways page scroll
- [ ] Sidebar collapses, remembers its state, shows tooltips when collapsed
- [ ] Phone dock never covers content, inputs or toasts
- [ ] Loading, empty and error states exist
- [ ] Every action gives feedback, and every destructive one confirms or offers Undo
- [ ] Keyboard only use works; focus is always visible
- [ ] Only semantic tokens and the listed accent hues are used
- [ ] No native scrollbars, selects or date inputs
- [ ] Lint, type check and build pass

Report anything you could not verify instead of claiming it works.
