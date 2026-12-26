// SPDX-License-Identifier: MIT
// Testhalterung fuer gate/ai-proxy und gate/collab (Phasen 49 und 51).
// Startet den echten iVDJ-Server auf Loopback mit Wegwerfkonten und einem
// nachgebildeten Anthropic-Upstream. Der Provider-Schluessel ist ein
// zufaelliger Sentinel, den der Browsertest in keiner Anfrage finden darf.
// Nur fuer CI und lokale Tests; nie mit echten Schluesseln oder Konten starten.
import { appendFileSync } from 'node:fs';
import { createIVDJServer, makeAnthropicProvider } from '../server.mjs';
import { passwordRecord } from '../accounts.mjs';

const password = process.env.IVDJ_GATE_PASSWORD;
const keyFile = process.env.IVDJ_GATE_UPSTREAM_LOG;
const sentinel = process.env.IVDJ_GATE_SENTINEL;
if (!password || !keyFile || !/^sk-gate-[a-f0-9]{32}$/.test(sentinel ?? '')) {
  console.error('gate_fixture_configuration_invalid');
  process.exit(2);
}

const credential = await passwordRecord(password);
const accounts = {
  owner: { ...credential, rooms: { gate: 'owner' } },
  editor: { ...credential, rooms: { gate: 'editor' } },
  viewer: { ...credential, rooms: { gate: 'viewer' } }
};

// Nachgebildeter Upstream: protokolliert nur, ob der Schluessel serverseitig
// ankam, nie den Schluessel selbst.
const upstream = async (url, init) => {
  const body = JSON.parse(init.body);
  appendFileSync(keyFile, JSON.stringify({
    url,
    keyMatches: init.headers['x-api-key'] === sentinel,
    model: body.model,
    prompt: body.messages?.[0]?.content
  }) + '\n');
  return Response.json({ content: [{ type: 'text', text: 'gate-fixture-antwort' }] });
};

const port = Number(process.env.IVDJ_PORT ?? 0);
const origin = process.env.IVDJ_ORIGIN;
const { server } = createIVDJServer({
  origin, accounts, models: ['gate-fixture-model'],
  provider: makeAnthropicProvider(sentinel, upstream), aiLimit: 50
});
server.listen(port, '127.0.0.1', () => {
  console.info('gate_fixture_ready ' + server.address().port);
});
