'use client'
// Tells the person about their own account: a new access token, a sign-in account linked automatically (#135). It
// loads when a page opens, after each navigation and when the window gets focus again.
import { NotificationListSchema } from '@adlc/contracts'
import { Bell } from 'lucide-react'
import Link from 'next/link.js'
import { usePathname } from 'next/navigation.js'
import { useEffect, useState } from 'react'
import { useApiData } from '../../hooks/use-api-data.ts'
import { requestApi } from '../../lib/callApi.ts'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.tsx'
import { describeNotification, notificationHref, unreadBadge } from './notifications.ts'

export function NotificationBell() {
  const pathname = usePathname()
  const [focused, setFocused] = useState(0)
  const [seen, setSeen] = useState(0)
  const { data } = useApiData('/notifications', NotificationListSchema, `${pathname} ${focused} ${seen}`)

  useEffect(() => {
    const again = () => setFocused((n) => n + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [])

  const unread = data?.unread ?? 0
  const badge = unreadBadge(unread)
  const newest = data?.notifications[0]

  const opened = async (open: boolean) => {
    // Seen once the list was open.
    if (open || unread === 0 || !newest) return
    await requestApi('POST', '/notifications/read', { body: { upTo: newest.id } })
    setSeen((n) => n + 1)
  }

  return (
    <Popover onOpenChange={(open) => void opened(open)}>
      <PopoverTrigger
        aria-label={badge ? `Notifications, ${unread} new` : 'Notifications'}
        className="relative grid size-10 cursor-pointer place-items-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Bell aria-hidden className="size-5" />
        {badge && (
          <span
            aria-hidden
            className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[0.625rem] leading-4 font-medium text-primary-foreground"
          >
            {badge}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <section aria-label="Notifications" className="flex flex-col">
          <h2 className="border-b px-4 py-3 text-sm font-medium">Notifications</h2>
          {!data || data.notifications.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing new about your account.</p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {data.notifications.map((notification) => (
                <li key={notification.id} className="border-b last:border-b-0">
                  <Link href={notificationHref(notification)} className="flex gap-3 px-4 py-3 text-sm hover:bg-muted">
                    <span
                      aria-hidden
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${notification.readAt ? 'bg-transparent' : 'bg-primary'}`}
                    />
                    <span>
                      {notification.readAt ? null : <span className="sr-only">New: </span>}
                      {describeNotification(notification)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </PopoverContent>
    </Popover>
  )
}
