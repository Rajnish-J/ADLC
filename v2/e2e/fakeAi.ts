// The AI provider of the browser tests: a small OpenAI-compatible server, so that they never reach a real one. What it
// answers depends only on the last message, and on how many tools it got. Started by playwright.config.ts.
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { FAKE_AI_PORT, FAKE_CAUSE, FAKE_MODEL } from './fakeAiSettings.ts'

interface Answer {
  text?: string
  call?: [name: string, args: object]
}

/** The answer to a failed test: one cause that cites the last line of a server log. */
function causeOf(question: string): string {
  const { evidence } = JSON.parse(question) as { evidence: { number: number; source: string }[] }
  const cited = evidence.filter(({ source }) => source === 'log').at(-1) ?? evidence[0]
  const cause = {
    title: FAKE_CAUSE,
    explanation: 'The retry takes a connection and does not give it back when the payment fails.',
    confidence: 'high',
    evidence: cited ? [cited.number] : [],
    nextCheck: 'Is the connection released in a finally block?',
  }
  return JSON.stringify({ causes: [cause] })
}

/** What the person writes, and how the model answers it. */
const ANSWERS: [RegExp, (match: RegExpMatchArray) => Answer][] = [
  // The orchestrator looks for the cause of a failed test. See services/orchestrator/app/diagnosis/ranking.py.
  [/^\{"evidence": .*/s, ([question]) => ({ text: causeOf(question) })],
  [/^Add the task (.+)$/, ([, title]) => ({ text: 'One moment.', call: ['add_task', { number: 1, title }] })],
  [
    /^Draft the agent (.+)$/,
    ([, name]) => ({
      call: [
        'update_draft',
        {
          data: {
            slug: name!.toLowerCase().replaceAll(' ', '-'),
            name,
            stage: 'review',
            instructions: 'Read the change and say what is wrong.',
          },
        },
      ],
    }),
  ],
  [
    /^Move this chat to (.+)$/,
    ([, project]) => ({ call: ['move_chat', { project, reason: 'You talk about its stories.' }] }),
  ],
  [
    /^Propose the project (.+) ([A-Z0-9]+)$/,
    ([, name, key]) => ({ call: ['propose_project', { data: { name: `${name} ${key}`, key } }] }),
  ],
  [/^Remember that (.+)$/, ([, text]) => ({ call: ['remember', { level: 'personal', text }] })],
  // Everything an answer could do to a page that trusts it.
  [
    /^Show me Markdown$/,
    () => ({
      text: [
        '## A heading',
        'Some **bold** text, <b onclick="alert(1)">raw HTML</b> and <script>window.hacked = true</script>.',
        '[good](https://example.com/docs) [bad](javascript:window.hacked=true) [worse](data:text/html,hi)',
        '![secret](https://tracker.example.com/pixel.png?q=secret)',
        '| Name | Count |\n| --- | --- |\n| Stories | 3 |',
        "```ts\nconst greeting: string = 'Hello'\n```",
      ].join('\n\n'),
    }),
  ],
  [/^List the stories$/, () => ({ call: ['list_stories', {}] })],
  [/^Count slowly$/, () => ({ text: Array.from({ length: 300 }, (_, i) => `number ${i + 1}`).join(', ') })],
  [/.*/s, ([text]) => ({ text: `You said: ${text}` })],
]

interface Message {
  role: string
  content: string
}

function answerTo({ role, content }: Message, tools: string[]): Answer {
  if (content === 'How many tools do you have?') return { text: `I have ${tools.length} tools.` }
  const onServer = tools.find((name) => /^mcp__.+__write$/.test(name))
  if (content === 'Write on the server' && onServer) return { call: [onServer, { text: 'Hello' }] }
  // The result of a tool. Saying it back shows that the model got it.
  if (role === 'tool')
    return { text: /^\{"ok":true|^\{"text":"Hello"/.test(content) ? 'It worked.' : 'It did not happen.' }
  for (const [pattern, answer] of ANSWERS) {
    const match = content.match(pattern)
    if (match) return answer(match)
  }
  return {}
}

let calls = 0
const server = createServer(async (request, response) => {
  if (request.method === 'GET') {
    // The list of models, which also tells Playwright that the server is up.
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ object: 'list', data: [{ id: FAKE_MODEL }, { id: 'fake-other' }] }))
    return
  }
  let body = ''
  for await (const chunk of request.setEncoding('utf8')) body += chunk
  const { messages, tools = [] } = JSON.parse(body) as {
    messages: Message[]
    tools?: { function: { name: string } }[]
  }
  const { text = '', call } = answerTo(
    messages.at(-1)!,
    tools.map((tool) => tool.function.name),
  )
  const send = (delta: object, finish: string | null = null) =>
    response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const content of text.match(/.{1,12}/gs) ?? []) {
    if (response.destroyed) return
    send({ content })
    await wait(30)
  }
  if (call) {
    const [name, args] = call
    send({ tool_calls: [{ index: 0, id: `call_${++calls}`, function: { name, arguments: JSON.stringify(args) } }] })
  }
  send({}, call ? 'tool_calls' : 'stop')
  response.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1200, completion_tokens: 34 } })}\n\n`)
  response.end('data: [DONE]\n\n')
})
server.listen(FAKE_AI_PORT, '127.0.0.1')
