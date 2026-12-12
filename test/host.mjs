// Opt-in integration test. Real DSH Host, scripted loopback responses, fresh profile.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const root = mkdtempSync(join(tmpdir(), 'persistent-test-'))
const cwd = join(root, 'project')
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, DSH_HOME: join(root, 'home'),
  FIXTURE_DUMMY: 'offline-fixture', NO_PROXY: '127.0.0.1',
}
const calls = { lead: 0, alpha: 0, beta: 0, reviewer: 0 }
const overlap = Promise.withResolvers()
const observations = {}
let startWait

async function respond(messages) {
  const input = messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content)).join('\n')
  const role = ['alpha', 'beta', 'reviewer'].find(id => input.includes('pm-check-' + id)) ?? 'lead'
  const step = ++calls[role]
  const last = messages.at(-1).content
  const text = typeof last === 'string' ? last : JSON.stringify(last)
  if (role === 'alpha' || role === 'beta') {
    if (step === 1) {
      // Neither child produces an answer until both have reached the provider.
      if (calls.alpha && calls.beta) overlap.resolve(true)
      const concurrent = await Promise.race([overlap.promise, sleep(5000, false, { ref: false })])
      if (!concurrent) observations.serial = true
      return role === 'alpha' ? ['read', { file_path: 'fixture.txt' }]
        : ['write', { file_path: 'must-not-exist.txt', content: 'unexpected' }]
    }
    observations[role] = text
    return role + '-report'
  }
  if (role === 'reviewer') return 'independent-review'
  switch (step) {
    case 1: return ['persistent_start', { objective: 'Check fixture', max_agents: 3, max_rounds: 2, max_minutes: 1 }]
    case 2: return ['persistent_pause', { reason: 'check pause' }]
    case 3:
      observations.paused = text
      return ['persistent_resume', {}]
    case 4:
      observations.active = text
      return ['persistent_team', { tasks: [
        { role: 'finder', task: 'pm-check-alpha' }, { role: 'checker', task: 'pm-check-beta' },
      ] }]
    case 5:
      observations.team = text
      startWait = Date.now()
      return ['persistent_wait', { seconds: 1, reason: 'check after delay' }]
    case 6:
      observations.wait = text
      observations.elapsed = Date.now() - startWait
      return 'end first turn'
    case 7:
      observations.round = text
      return ['persistent_team', { tasks: [{ role: 'reviewer', task: 'pm-check-reviewer' }] }]
    case 8:
      observations.review = text
      return ['persistent_finish', { summary: 'Read fixture, confirmed guard and checked reports.' }]
    default:
      observations.finish = text
      return 'done'
  }
}

let requests = 0
const server = createServer(async (req, res) => {
  if (!req.url.endsWith('/chat/completions') || ++requests > 18) {
    res.writeHead(400).end()
    return
  }
  let body = ''
  for await (const chunk of req) body += chunk
  const { messages, model } = JSON.parse(body)
  const id = requests
  const out = await respond(messages)
  const tool = Array.isArray(out)
  const delta = tool ? { tool_calls: [{
    index: 0, id: 'call_' + id, type: 'function', function: { name: out[0], arguments: JSON.stringify(out[1]) },
  }] } : { content: out }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  function send(delta, finish_reason = null) {
    const frame = { id: 'chatcmpl-' + id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000),
      model, choices: [{ index: 0, delta, finish_reason }] }
    res.write('data: ' + JSON.stringify(frame) + '\n\n')
  }
  send({ role: 'assistant', ...delta })
  send({}, tool ? 'tool_calls' : 'stop')
  res.end('data: [DONE]\n\n')
})

try {
  mkdirSync(cwd)
  writeFileSync(join(cwd, 'fixture.txt'), 'actual-read-617')
  const archive = execFileSync('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', root],
    { encoding: 'utf8', timeout: 30000 }).trim()
  const run = args => execFileSync('dsh', args, { cwd, env, encoding: 'utf8', timeout: 30000 })
  const profile = ['--profile', 'headless']
  run([...profile, '--dump-config'])
  run(['plugin', ...profile, 'add', join(root, archive), '--offline', '--ignore-scripts'])
  assert.match(run([...profile, '--dump-config']), /name: dsh-persistent-mode/)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const patch = join(root, 'fixture.yml')
  writeFileSync(patch, `- id: session-title-llm
  disabled: true
- id: agent-default-model
  config:
    provider: local-fixture
    model: scripted
- id: llm-pi-ai
  config:
    providers:
      local-fixture:
        api: openai-completions
        apiKeyEnv: FIXTURE_DUMMY
        baseURL: http://127.0.0.1:${server.address().port}/v1
        models:
          - id: scripted
            contextWindow: 131072
            maxTokens: 4096
`)
  const proc = spawn('dsh', [...profile, '--patch', patch, '--approval-policy', 'never',
    'Test persistent mode with pause, resume, two read-only workers and a fresh reviewer on fixture.txt.'],
  { cwd, env, timeout: 45000, stdio: ['ignore', 'inherit', 'inherit'] })
  const [code] = await once(proc, 'close')
  assert.equal(code, 0)
  assert.deepEqual(calls, { lead: 9, alpha: 2, beta: 2, reviewer: 1 })
  assert.ok(!observations.serial)
  assert.match(observations.paused, /"status":"paused"/)
  assert.match(observations.active, /"status":"active"/)
  assert.match(observations.alpha, /actual-read-617/)
  assert.match(observations.beta, /Persistent team workers/)
  assert.equal(existsSync(join(cwd, 'must-not-exist.txt')), false)
  const batch = JSON.parse(observations.team)
  assert.equal(batch.needs_attention, true)
  assert.deepEqual(batch.reports.map(r => r.output), ['alpha-report', 'beta-report'])
  assert.deepEqual(batch.reports[1].denied_tools, ['write'])
  assert.equal(JSON.parse(observations.wait).woke, 'timer')
  assert.ok(observations.elapsed >= 950)
  assert.match(observations.round, /<persistent_round>/)
  assert.match(observations.round, /Remaining worker attempts: 1/)
  assert.match(observations.review, /independent-review/)
  assert.equal(JSON.parse(observations.finish).status, 'done')
  run(['plugin', ...profile, 'remove', 'dsh-persistent-mode'])
  assert.doesNotMatch(run([...profile, '--dump-config']), /name: dsh-persistent-mode/)
  console.log('Host OK: install, pause/resume, parallel read/deny, rest, continuation, review, finish, uninstall')
} finally {
  server.close()
  rmSync(root, { recursive: true, force: true })
}
