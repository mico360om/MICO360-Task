/* global process, console */
// A stand-in OpenAI-compatible AI for the e2e scripts (never a real provider): GET /v1/models and
// POST /v1/chat/completions. It answers the Team update and Plan from a sentence (AI for projects) with fixed,
// number-free wording, and the monthly management report's summary (with one invented figure and one unknown source, which
// the server must replace); anything else gets a short "OK". Two more addresses for the AI Management page:
// /many/v1 offers a longer list of models, /broken/v1 fails to list any. GET /calls says how many chat calls it answered.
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

// Monthly reports (Dec 2026): the consolidated report's summary. The first item of each part names the first project in
// the facts, number-free; then one item with an invented figure and one pointing at a source that isn't there — the
// server must replace both with its plain items (design §7 "AI safeguards").
function monthlySummary(body, arabic) {
  const user = (body.messages ?? []).filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
  const project = /\[source project:([^\]\s]+)\]/.exec(user)?.[1] ?? null;
  const scope = /\[source scope:([^\]\s]+)\]/.exec(user)?.[1] ?? 'all';
  const src = project ? { kind: 'project', id: project } : { kind: 'scope', id: scope };
  const say = (en, ar) => ({ text: arabic ? ar : en, ...src });
  return {
    highlights: [say('Fake AI: the month went well on site.', 'الذكاء التجريبي: كان الشهر جيدًا في الموقع.'), { text: 'Revenue rose 42% this month.', ...src }],
    challenges: [say('Fake AI: a few handovers took longer than planned.', 'الذكاء التجريبي: تأخرت بعض عمليات التسليم.'), { text: 'Fake AI: a project that does not exist.', kind: 'project', id: 'no-such-project' }],
    risks: [say('Fake AI: keep an eye on the remaining snags.', 'الذكاء التجريبي: متابعة الملاحظات المتبقية.')],
    delays: [],
    recommendations: [say('Fake AI: agree the next steps with the client.', 'الذكاء التجريبي: الاتفاق مع العميل على الخطوات التالية.')],
  };
}

const MANY = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'fabrikam-chat-large', 'fabrikam-chat-small', 'fabrikam-coder', 'fabrikam-draft', 'fabrikam-reader', 'text-embedding-3-small', 'text-embedding-3-large'];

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
      if (req.method === 'GET' && url.startsWith('/broken/')) return reply(res, 500, { error: { message: 'Fake AI: the model list is not available.' } });
      if (req.method === 'GET' && url === '/many/v1/models') return reply(res, 200, { object: 'list', data: MANY.map((id) => ({ id, object: 'model', owned_by: 'e2e' })) });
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
        } else if (system.includes('consolidated monthly management report')) {
          kind = 'monthly-summary';
          content = JSON.stringify(monthlySummary(body, /Modern Standard Arabic/.test(system)));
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
