import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { AiSettingsPage } from './AiSettingsPage';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const NOW = new Date().toISOString();
const model = (id: string, modelKey: string, over: Record<string, unknown> = {}) => ({
  id,
  providerId: 'pr1',
  modelKey,
  displayName: modelKey,
  capabilities: ['chat'],
  parameters: {},
  concurrencyLimit: 4,
  enabled: false,
  available: true,
  createdAt: '',
  updatedAt: '',
  ...over,
});
const acme = {
  id: 'pr1',
  name: 'Acme AI',
  kind: 'openai',
  preset: 'custom',
  apiBaseUrl: 'https://api.acme.test/v1',
  enabled: true,
  createdAt: '',
  updatedAt: '',
  hasApiKey: true,
  apiKeyHint: '…9f3a',
  lastSyncedAt: NOW,
  lastSyncError: null as string | null,
  recommendedModelId: 'm1',
};
const config = {
  providers: [acme],
  models: [model('m1', 'acme-large', { enabled: true })],
  defaults: {},
  automatic: { chat: 'm1', vision: null, ocr: null, document: null, embedding: null },
};
/** A provider with a long model list: one on, one recommended, the rest switched off. */
const longList = {
  ...config,
  providers: [{ ...acme, recommendedModelId: 'm2' }],
  models: [
    model('m1', 'acme-large', { enabled: true, displayName: 'Acme Large' }),
    model('m2', 'acme-mini', { displayName: 'Acme Mini' }),
    model('m3', 'acme-mini-2024', { displayName: 'Acme Mini (2024)' }),
    model('m4', 'acme-vision', { displayName: 'Acme Vision', capabilities: ['chat', 'vision', 'ocr', 'document'] }),
    model('m5', 'acme-embed', { displayName: 'Acme Embed', capabilities: ['embedding'] }),
    model('m6', 'acme-old', { displayName: 'Acme Old', available: false }),
    model('m7', 'acme-coder', { displayName: 'Acme Coder' }),
    model('m8', 'acme-tiny', { displayName: 'Acme Tiny' }),
  ],
  automatic: { chat: 'm1', vision: null, ocr: null, document: null, embedding: null },
};

/** Requests that changed something, as "METHOD path". */
let writes: Array<{ call: string; body: unknown }>;
let failWrites: boolean;
let current: typeof config;
let answers: Record<string, () => Response>;
beforeEach(() => {
  writes = [];
  failWrites = true;
  current = config;
  answers = {};
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') return json({ data: current });
    const call = `${method} ${String(url).replace(/^.*\/api\/v1/, '')}`;
    writes.push({ call, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (answers[call]) return answers[call]!();
    return failWrites ? json({ error: { code: 'INTERNAL', message: 'Something went wrong' } }, 500) : json({ data: current });
  }));
  vi.stubGlobal('confirm', () => true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The address, and the browser's Back. */
function Where() {
  const { hash } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <span data-testid="hash">{hash}</span>
      <button type="button" onClick={() => navigate(-1)}>
        Browser back
      </button>
    </>
  );
}

/** `hash`: the page's part (#ai-models); none opens Providers. */
function renderPage(hash = '') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/admin/ai${hash}`]}>
        <AiSettingsPage />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AI Management: a change that fails says so', () => {
  it('turning a model off', async () => {
    renderPage('#ai-models');
    fireEvent.click(await screen.findByRole('switch', { name: 'Use acme-large' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t save that change/i);
  });

  it('removing a model', async () => {
    renderPage('#ai-models');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove acme-large' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t remove/i);
  });

  it('deleting a provider', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Acme AI' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t remove/i);
  });

  it('the message goes away once the change works', async () => {
    renderPage('#ai-models');
    fireEvent.click(await screen.findByRole('switch', { name: 'Use acme-large' }));
    await screen.findByRole('alert');
    failWrites = false;
    fireEvent.click(screen.getByRole('switch', { name: 'Use acme-large' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

describe('AI Management: concurrency limit', () => {
  it('shows the value that is really stored: a number above the limit is brought down to 64', async () => {
    failWrites = false;
    renderPage('#ai-models');
    const box = await screen.findByLabelText('Concurrency limit for acme-large');
    fireEvent.change(box, { target: { value: '999' } });
    fireEvent.blur(box);
    expect(box).toHaveValue(64);
    await waitFor(() => expect(writes).toContainEqual({ call: 'PUT /ai/models/m1', body: { concurrencyLimit: 64 } }));
  });
});

describe('AI Management: connecting a provider', () => {
  it('fills in the name and address of a ready-made service, so only the key is needed', async () => {
    const connected = {
      ...config,
      providers: [config.providers[0], { ...acme, id: 'pr2', name: 'Anthropic', kind: 'anthropic', preset: 'anthropic', apiBaseUrl: 'https://api.anthropic.com', recommendedModelId: 'c1' }],
      models: [...config.models, model('c1', 'claude-haiku-4-5', { providerId: 'pr2', displayName: 'Claude Haiku 4.5', enabled: true }), model('c2', 'claude-sonnet-4-5', { providerId: 'pr2', displayName: 'Claude Sonnet 4.5' })],
    };
    answers['POST /ai/providers'] = () => json({ data: connected });
    renderPage();
    fireEvent.change(await screen.findByLabelText('Service'), { target: { value: 'anthropic' } });
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Anthropic');
    expect(screen.getByText('https://api.anthropic.com')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'sk-ant-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect & load models' }));
    await waitFor(() =>
      expect(writes).toContainEqual({
        call: 'POST /ai/providers',
        body: { name: 'Anthropic', kind: 'anthropic', preset: 'anthropic', apiBaseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant-1' },
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Connected to Anthropic: 2 models found. Claude Haiku 4.5 is switched on.');
  });

  it('connects MICO360 AI with only its key, at its https /v1 address (Connect 2.6.17+ is HTTPS-only)', async () => {
    answers['POST /ai/providers'] = () => json({ data: config });
    renderPage();
    fireEvent.change(await screen.findByLabelText('Service'), { target: { value: 'mico360' } });
    expect(screen.getByLabelText(/^Name/)).toHaveValue('MICO360 AI');
    expect(screen.getByText('https://ai.mico360.com:5310/v1')).toBeInTheDocument();
    expect(screen.queryByText(/plain http/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'mico_abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect & load models' }));
    await waitFor(() =>
      expect(writes).toContainEqual({
        call: 'POST /ai/providers',
        body: { name: 'MICO360 AI', kind: 'custom', preset: 'mico360', apiBaseUrl: 'https://ai.mico360.com:5310/v1', apiKey: 'mico_abc' },
      }),
    );
  });

  it('says which MICO360 Connect API it targets, and which capabilities the key needs', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Service'), { target: { value: 'mico360' } });
    const help = screen.getByText(/MICO360 Connect 2\.6\.28/);
    expect(help).toHaveTextContent('https on port 5310, under /v1');
    expect(help).toHaveTextContent('Chat');
    expect(help).toHaveTextContent('Vision');
    expect(help).toHaveTextContent('Embedding');
    expect(help).toHaveTextContent('Ocr'); // (b) bundles, b4: whole scanned documents
    // Another service: no MICO360 note.
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: 'openai' } });
    expect(screen.queryByText(/MICO360 Connect 2\.6\.28/)).not.toBeInTheDocument();
  });

  it('a connected MICO360 AI provider names the Connect API it targets', async () => {
    current = { ...config, providers: [{ ...acme, name: 'MICO360 AI', kind: 'custom', preset: 'mico360', apiBaseUrl: 'https://ai.mico360.com:5310/v1' }] };
    renderPage();
    const card = (await screen.findByText('https://ai.mico360.com:5310/v1')).closest('[data-provider]') as HTMLElement;
    expect(within(card).getByText(/MICO360 Connect 2\.6\.28/)).toBeInTheDocument();
  });

  it('no unencrypted note for an office or local address', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Service'), { target: { value: 'ollama' } });
    expect(screen.getByLabelText(/^Address/)).toHaveValue('http://localhost:11434');
    expect(screen.queryByText(/plain http/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Address/), { target: { value: 'http://192.168.1.20:11434' } });
    expect(screen.queryByText(/plain http/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Address/), { target: { value: 'http://ai.example.com/v1' } });
    expect(screen.getByText(/plain http/i)).toBeInTheDocument();
    // MICO360 AI's address is always used on https (the server upgrades it): no warning (review minor 11).
    fireEvent.change(screen.getByLabelText(/^Address/), { target: { value: 'http://ai.mico360.com:5310/v1' } });
    expect(screen.queryByText(/plain http/i)).not.toBeInTheDocument();
  });

  it('asks for the key before connecting a service that needs one', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Service'), { target: { value: 'openai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect & load models' }));
    expect(await screen.findByText('Paste the API key from OpenAI.')).toBeInTheDocument();
    expect(writes).toHaveLength(0);
  });

  it('lets the address be changed, and needs one for another service', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Service'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'House AI' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect & load models' }));
    expect(await screen.findByText('A valid http(s) address is required.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Address/), { target: { value: 'https://ai.house.test/v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect & load models' }));
    await waitFor(() => expect(writes[0]).toMatchObject({ call: 'POST /ai/providers', body: { name: 'House AI', kind: 'custom', preset: 'custom', apiBaseUrl: 'https://ai.house.test/v1' } }));
  });

  it('says why the provider refused', async () => {
    answers['POST /ai/providers'] = () => json({ error: { code: 'VALIDATION', message: 'The provider did not accept the API key. Check it and try again.' } }, 400);
    renderPage();
    fireEvent.change(await screen.findByLabelText('Service'), { target: { value: 'openai' } });
    fireEvent.change(screen.getByLabelText(/^API key/), { target: { value: 'sk-wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect & load models' }));
    expect(await screen.findByText('The provider did not accept the API key. Check it and try again.')).toBeInTheDocument();
  });
});

describe('AI Management: the provider card', () => {
  it('says when the models were last loaded, or why they could not be', async () => {
    current = { ...config, providers: [{ ...acme, lastSyncError: 'Could not reach the AI provider.' }] };
    renderPage();
    expect(await screen.findByText(/Couldn’t load the models: Could not reach the AI provider\./)).toBeInTheDocument();
  });

  it('a failed refresh shows its reason once, on the card', async () => {
    answers['POST /ai/providers/pr1/sync'] = () => {
      current = { ...config, providers: [{ ...acme, lastSyncError: 'Could not reach the AI provider.' }] }; // what the next read returns
      return json({ error: { code: 'VALIDATION', message: 'Could not reach the AI provider.' } }, 400);
    };
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh models' }));
    expect(await screen.findByText('Couldn’t load the models: Could not reach the AI provider.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Could not reach the AI provider\./)).toHaveLength(1));
  });

  it('refreshes the models and says what changed', async () => {
    answers['POST /ai/providers/pr1/sync'] = () => json({ data: { detected: 4, added: 2, config } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh models' }));
    expect(await screen.findByText('4 models offered · 2 new')).toBeInTheDocument();
  });
});

describe('AI Management: choosing models', () => {
  it('shows the switched-on and recommended models first and folds the rest away', async () => {
    current = longList;
    renderPage('#ai-models');
    const list = await screen.findByRole('list', { name: 'Acme AI models' });
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('[data-model-name]')?.textContent)).toEqual(['Acme Large', 'Acme Mini']);
    expect(within(list).getByText('Recommended')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show 6 more models' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(8);
  });

  it('finds models by name and filters them by what they can do', async () => {
    current = longList;
    renderPage('#ai-models');
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search Acme AI models' }), { target: { value: 'mini' } });
    const list = screen.getByRole('list', { name: 'Acme AI models' });
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('[data-model-name]')?.textContent)).toEqual(['Acme Mini', 'Acme Mini (2024)']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search Acme AI models' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Embeddings' }));
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('[data-model-name]')?.textContent)).toEqual(['Acme Embed']);
    fireEvent.click(screen.getByRole('button', { name: 'Vision' }));
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('[data-model-name]')?.textContent)).toEqual(['Acme Vision']);
  });

  it('tests a model and shows the answer time', async () => {
    answers['POST /ai/models/m1/test'] = () => json({ data: { ok: true, ms: 912, reply: 'OK' } });
    renderPage('#ai-models');
    fireEvent.click(await screen.findByRole('button', { name: 'Test acme-large' }));
    expect(await screen.findByText('Works · answered in 0.9 s')).toBeInTheDocument();
  });

  it('shows why a model test failed', async () => {
    answers['POST /ai/models/m1/test'] = () => json({ data: { ok: false, message: 'HTTP 429: You exceeded your current quota.' } });
    renderPage('#ai-models');
    fireEvent.click(await screen.findByRole('button', { name: 'Test acme-large' }));
    expect(await screen.findByText('HTTP 429: You exceeded your current quota.')).toBeInTheDocument();
  });
});

describe('AI Management: default models', () => {
  it('offers Automatic first, saying which model it uses now', async () => {
    current = longList;
    failWrites = false;
    renderPage('#ai-defaults');
    const chat = await screen.findByRole('combobox', { name: 'Default Chat model' });
    expect(within(chat).getAllByRole('option')[0]).toHaveTextContent('Automatic — Acme Large');
    fireEvent.change(chat, { target: { value: 'm1' } });
    await waitFor(() => expect(writes).toContainEqual({ call: 'PUT /ai/defaults/chat', body: { modelId: 'm1' } }));
  });

  it('says when the chosen model is unavailable, and which model is used meanwhile', async () => {
    current = {
      ...longList,
      models: longList.models.map((m) => (m.id === 'm6' ? { ...m, enabled: true } : m)), // Acme Old: on, but no longer offered
      defaults: { chat: 'm6' },
    };
    renderPage('#ai-defaults');
    expect(await screen.findByText('Acme Old isn’t available now, so Automatic’s choice (Acme Large) is used until it’s back.')).toBeInTheDocument();
    const inUse = screen.getByText('In use for chat').closest('li')!;
    expect(inUse.querySelector('[data-model-name]')).toHaveTextContent('Acme Large');
  });

  it('says when nothing can be used yet', async () => {
    current = { ...config, automatic: { ...config.automatic, embedding: null } };
    renderPage('#ai-defaults');
    const emb = await screen.findByRole('combobox', { name: 'Default Embeddings model' });
    expect(within(emb).getAllByRole('option')[0]).toHaveTextContent('Automatic — no model switched on');
  });
});

// MICO360 AI (b) bundles: what the platform says about itself, on its provider's card (b4, b5, b7, b11,
// b12), and which model answered a Test (b5). Other providers' cards are unchanged.
describe('AI Management: MICO360 AI’s own facts', () => {
  const mico = (platform: Record<string, unknown>) => ({
    ...config,
    providers: [{ ...acme, name: 'MICO360 AI', kind: 'custom', preset: 'mico360', apiBaseUrl: 'https://ai.mico360.com:5310/v1', platform }],
  });
  const card = async () => (await screen.findByText('https://ai.mico360.com:5310/v1')).closest('[data-provider]') as HTMLElement;

  it('b12, b11: the Connect version it runs and how many requests its key may run at once', async () => {
    current = mico({ version: '2.6.28', commit: '0383615', capabilities: ['Chat', 'Vision', 'Embedding', 'Ocr'], concurrencyLimit: 6, checkedAt: NOW });
    renderPage();
    const c = await card();
    expect(within(c).getByText(/Runs MICO360 Connect 2\.6\.28/)).toBeInTheDocument();
    expect(within(c).getByText(/key may run 6 requests at once/)).toBeInTheDocument();
    expect(within(c).queryByText(/No AI node offers/)).not.toBeInTheDocument();
  });

  it('b7: what no AI node offers right now, and what that stops', async () => {
    current = mico({ version: '2.6.28', capabilities: ['Chat', 'Embedding'], checkedAt: NOW });
    renderPage();
    const note = within(await card()).getByRole('note', { name: /No AI node offers/ });
    expect(note).toHaveTextContent(/Ocr/);
    expect(note).toHaveTextContent(/Vision/);
    expect(note).not.toHaveTextContent(/Embedding/);
    expect(note).toHaveTextContent(/scanned/i);
  });

  it('b4: scans read as pictures, why, and what to allow', async () => {
    current = mico({ version: '2.6.28', capabilities: ['Chat', 'Vision', 'Ocr'], ocrFallback: { status: 403, reason: "This API key may not use the 'Ocr' capability.", at: NOW } });
    renderPage();
    const c = await card();
    const note = within(c).getByRole('note', { name: /read as pictures/ });
    expect(note).toHaveTextContent(/HTTP 403/);
    expect(note).toHaveTextContent(/allow Ocr/i);
  });

  it('b5: the models that stood in for others', async () => {
    current = mico({ version: '2.6.28', substitutions: [{ asked: 'llama3.1:latest', answered: 'qwen2.5:0.5b', count: 3, firstAt: NOW, at: NOW }] });
    renderPage();
    const c = await card();
    expect(within(c).getByText(/llama3\.1:latest/)).toBeInTheDocument();
    expect(within(c).getByText(/answered by qwen2\.5:0\.5b/)).toBeInTheDocument();
    expect(within(c).getByText(/3 times/)).toBeInTheDocument();
  });

  it('safety net: strict answer shapes refused lately — one line says JSON mode is used', async () => {
    current = mico({ version: '2.6.28', strictJsonRefused: { status: 400, reason: 'response_format json_schema is not supported.', at: NOW } });
    renderPage();
    const note = within(await card()).getByRole('note', { name: /JSON mode/ });
    expect(note).toHaveTextContent(/^Strict answer shapes not accepted by this Connect — using JSON mode$/);
  });

  it('safety net: after 24 hours (strict shapes are tried again), no line', async () => {
    current = mico({ version: '2.6.28', strictJsonRefused: { status: 400, reason: null, at: new Date(Date.now() - 25 * 3600_000).toISOString() } });
    renderPage();
    expect(within(await card()).queryByText(/Strict answer shapes/)).not.toBeInTheDocument();
  });

  it('safety net: no refusal (or forgotten at a model refresh), no line', async () => {
    current = mico({ version: '2.6.28', strictJsonRefused: null });
    renderPage();
    expect(within(await card()).queryByText(/Strict answer shapes/)).not.toBeInTheDocument();
  });

  // Review minor 8: the server treats an ai.mico360.com address as MICO360 AI whatever it was added as.
  it('a provider added as “Other” at MICO360 AI’s address shows its facts too', async () => {
    current = { ...config, providers: [{ ...acme, name: 'Our AI', kind: 'custom', preset: 'custom', apiBaseUrl: 'https://ai.mico360.com:5310/v1', platform: { version: '2.6.28', concurrencyLimit: 4 } } as typeof acme] };
    renderPage();
    expect(within(await card()).getByText(/Runs MICO360 Connect 2\.6\.28/)).toBeInTheDocument();
  });

  it('other providers show none of it', async () => {
    renderPage();
    const c = (await screen.findByText('https://api.acme.test/v1')).closest('[data-provider]') as HTMLElement;
    expect(within(c).queryByText(/Runs MICO360 Connect/)).not.toBeInTheDocument();
    expect(within(c).queryByRole('note')).not.toBeInTheDocument();
  });

  it('b5: Test names the model that answered, and says when another stood in', async () => {
    answers['POST /ai/models/m1/test'] = () =>
      json({ data: { ok: true, ms: 1500, reply: 'OK', model: 'qwen2.5:0.5b', substituted: "Requested model 'acme-large' is unavailable; processing on 'qwen2.5:0.5b' instead." } });
    renderPage('#ai-models');
    fireEvent.click(await screen.findByRole('button', { name: 'Test acme-large' }));
    expect(await screen.findByText('Works · answered in 1.5 s by qwen2.5:0.5b')).toBeInTheDocument();
    expect(screen.getByText(/processing on 'qwen2\.5:0\.5b' instead/)).toBeInTheDocument();
  });
});

describe('AI Management: at a glance, and the parts', () => {
  const fact = (part: string) => document.querySelector(`[data-ai-fact="${part}"]`) as HTMLElement;
  const problem = (id: string) => document.querySelector(`[data-ai-problem="${id}"]`) as HTMLElement | null;

  it('says what is connected, on and in use, and opens the part', async () => {
    current = longList;
    renderPage();
    await screen.findByRole('list', { name: 'AI at a glance' });
    expect(fact('providers')).toHaveTextContent(/Providers connected1Working/);
    expect(fact('models')).toHaveTextContent(/Models people can use1of 8 models offered/);
    expect(fact('defaults')).toHaveTextContent(/Chat model nowAcme LargeAcme AI · chosen automatically/);
    expect(document.querySelector('[data-ai-notices]')).toBeNull();
    fireEvent.click(fact('models'));
    expect(screen.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('list', { name: 'Acme AI models' })).toBeInTheDocument();
    expect(screen.getByTestId('hash')).toHaveTextContent('#ai-models');
  });

  it('keeps the part in the address: Back returns to the one before, and a half-typed key is still there', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText(/^API key/), { target: { value: 'sk-half' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Defaults' }));
    expect(screen.getByRole('combobox', { name: 'Default Chat model' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Service' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
    expect(screen.getByRole('tab', { name: 'Providers' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText(/^API key/)).toHaveValue('sk-half');
  });

  it('the link System Settings uses still opens the AI features', async () => {
    renderPage('#ai-features');
    expect(await screen.findByRole('heading', { name: 'AI features' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Early warnings' })).toBeInTheDocument();
  });

  it('the arrow keys move between the parts', async () => {
    renderPage();
    const tab = await screen.findByRole('tab', { name: 'Providers' });
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Models' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Quality check' })).toHaveFocus();
  });

  it('a provider that fails is named, with the way to its card', async () => {
    current = { ...config, providers: [{ ...acme, lastSyncError: 'Could not reach the AI provider.' }] };
    renderPage('#ai-defaults');
    await screen.findByRole('list', { name: 'AI at a glance' });
    expect(fact('providers')).toHaveTextContent('1 problem');
    fireEvent.click(within(problem('provider-pr1')!).getByRole('button', { name: 'See the provider' }));
    expect(screen.getByRole('tab', { name: 'Providers' })).toHaveAttribute('aria-selected', 'true');
    expect(document.getElementById('ai-provider-pr1')).toHaveFocus();
  });

  it('no chat model on: says so, and leads to the models', async () => {
    current = { ...config, models: [model('m1', 'acme-large')], automatic: { ...config.automatic, chat: null as unknown as string } };
    renderPage();
    await screen.findByRole('list', { name: 'AI at a glance' });
    expect(fact('defaults')).toHaveTextContent('AI can’t answer without one');
    fireEvent.click(within(problem('no-chat')!).getByRole('button', { name: 'Choose a model' }));
    expect(screen.getByRole('switch', { name: 'Use acme-large' })).toBeInTheDocument();
  });

  it('nothing connected yet: one clear first step, from any part', async () => {
    current = { providers: [], models: [], defaults: {}, automatic: {} } as unknown as typeof config;
    renderPage('#ai-models');
    expect(await screen.findByRole('heading', { name: 'No models yet' })).toBeInTheDocument();
    fireEvent.click(within(problem('no-provider')!).getByRole('button', { name: 'Connect a provider' }));
    expect(screen.getByRole('heading', { name: 'Connect your first AI provider' })).toBeInTheDocument();
    expect(screen.getByLabelText('Service')).toHaveFocus();
    expect(problem('no-provider')).toBeNull(); // the part says it itself
  });
});

describe('AI Management: models of several providers', () => {
  const two = {
    ...longList,
    providers: [...longList.providers, { ...acme, id: 'pr2', name: 'Contoso AI', recommendedModelId: null as unknown as string }],
    models: [...longList.models, model('c1', 'contoso-mini', { providerId: 'pr2', displayName: 'Contoso Mini' })],
  };

  it('one search looks through every provider', async () => {
    current = two;
    renderPage('#ai-models');
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search models' }), { target: { value: 'mini' } });
    expect(within(screen.getByRole('list', { name: 'Contoso AI models' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(screen.getByRole('list', { name: 'Acme AI models' })).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search models' }), { target: { value: 'contoso' } });
    expect(screen.queryByRole('list', { name: 'Acme AI models' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search models' }), { target: { value: 'nothing like it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show all models' }));
    expect(screen.getByRole('list', { name: 'Acme AI models' })).toBeInTheDocument();
  });

  it('a provider’s card opens only its own models', async () => {
    current = two;
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'See the models of Contoso AI' }));
    expect(screen.getByRole('list', { name: 'Contoso AI models' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Acme AI models' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Show models from' }), { target: { value: '' } });
    expect(screen.getByRole('list', { name: 'Acme AI models' })).toBeInTheDocument();
  });
});
