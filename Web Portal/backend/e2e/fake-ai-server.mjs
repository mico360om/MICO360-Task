/* global process, console */
// A stand-in OpenAI-compatible AI for the e2e scripts (never a real provider): GET /v1/models and
// POST /v1/chat/completions. It answers the Team update and Plan from a sentence (AI for projects) with fixed,
// number-free wording; anything else gets a short "OK". GET /calls says how many chat calls it answered.
//
//   node "Web Portal/backend/e2e/fake-ai-server.mjs" --port 4895
import http from 'node:http';

const port = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : 4895);
let calls = 0;
const kinds = {};

const STATUS = {
  headline: 'Fake AI: the project is moving, with a few items to watch.',
  progress: 'Fake AI: work is moving steadily across the team.',
  risks: ['Fake AI: some tasks keep slipping.'],
  late: [],
  nextSteps: ['Fake AI: agree owners for the slipping work.'],
};
const ARABIC_STATUS = {
  headline: 'الذكاء التجريبي: المشروع يتقدم مع بعض النقاط للمتابعة.',
  progress: 'الذكاء التجريبي: العمل يسير بثبات.',
  risks: ['الذكاء التجريبي: بعض المهام تتأخر.'],
  late: [],
  nextSteps: ['الذكاء التجريبي: تحديد المسؤولين عن المهام المتأخرة.'],
};
const PLAN = {
  phases: [
    { title: 'Survey and design', startDay: 0, days: 5, tasks: [{ title: 'Site survey', description: 'Measure the floor.', startDay: 0, days: 2, priority: 'HIGH' }, { title: 'Layout drawings', description: '', startDay: 2, days: 3, priority: 'NORMAL' }] },
    { title: 'Build', startDay: 5, days: 15, tasks: [{ title: 'Partitions and ceilings', description: '', startDay: 5, days: 8, priority: 'NORMAL' }, { title: 'Electrical and data', description: '', startDay: 10, days: 8, priority: 'NORMAL' }] },
    { title: 'Handover', startDay: 20, days: 10, tasks: [{ title: 'Snag list', description: '', startDay: 20, days: 5, priority: 'HIGH' }, { title: 'Client walk-through', description: '', startDay: 26, days: 2, priority: 'NORMAL' }] },
  ],
};

const reply = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = (req.url || '').replace(/\?.*$/, '');
      if (req.method === 'GET' && url.endsWith('/models')) return reply(res, 200, { object: 'list', data: [{ id: 'fake-chat', object: 'model', owned_by: 'e2e' }] });
      if (req.method === 'GET' && url === '/calls') return reply(res, 200, { calls, kinds });
      if (req.method === 'POST' && url.endsWith('/chat/completions')) {
        calls++;
        let body = {};
        try {
          body = JSON.parse(raw);
        } catch {
          /* empty */
        }
        const system = (body.messages ?? []).filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
        let content = 'OK';
        let kind = 'other';
        if (system.includes('status update for a project team')) {
          kind = 'status';
          content = JSON.stringify(/Modern Standard Arabic/.test(system) ? ARABIC_STATUS : STATUS);
        } else if (system.includes('You plan projects')) {
          kind = 'plan';
          content = JSON.stringify(PLAN);
        }
        kinds[kind] = (kinds[kind] ?? 0) + 1;
        return reply(res, 200, {
          id: `fake-${calls}`,
          object: 'chat.completion',
          model: body.model ?? 'fake-chat',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        });
      }
      reply(res, 404, { error: { message: 'not here' } });
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`fake AI on http://127.0.0.1:${port}`));
