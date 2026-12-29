// A small made-up repository for the tests of the search.
export const SHOP: Record<string, string> = {
  'src/payments/service.ts': `import { payments } from '../db/schema.js'
import { enqueue } from '../jobs/queue.js'

/** Takes the money for an order. */
export class PaymentService {
  async charge(order: Order): Promise<void> {
    await save(payments, { orderId: order.id })
  }

  /** Puts a failed payment back, so that it is tried again. */
  async retryLater(order: Order): Promise<void> {
    enqueue('payment', order.id)
  }
}
`,
  'src/payments/routes.ts': `import { PaymentService } from './service.js'

export function pay(service: PaymentService, order: Order) {
  return service.charge(order)
}
app.post('/api/payments', pay)
`,
  'src/payments/service.test.ts': `import { PaymentService } from './service.js'

it('charges once', () => new PaymentService().charge({ id: '1' }))
`,
  'src/jobs/queue.ts': `const waiting: string[] = []

/** Runs a job later. */
export function enqueue(kind: string, id: string): void {
  waiting.push(kind + id)
}
`,
  'src/mail/newsletter.ts': `export function sendNewsletter(people: string[]): number {
  return people.length
}
`,
  'src/db/schema.ts': `export const payments = pgTable('payments', { orderId: text('order_id') })
export const people = pgTable('people', { email: text('email') })
`,
  'src/search/index.ts': `export const searchProducts = (text: string) => text.trim()
`,
  'docs/payments.md': '# Payments\n\nA failed payment is tried again.\nRetry failed payments three times.\n',
}
