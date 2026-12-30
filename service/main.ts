import { createServiceHost, createTrackerOutbound } from '@openchamber/sdk';

import { createJiraTrackerProvider } from './provider.ts';
import { createServiceServer } from './server.ts';
import { installInstructions } from './instructions.ts';
import { createJiraEditing } from './editing.ts';
import { createMentionServers } from './mention-servers.ts';
import { createMentionsHandler } from './mentions.ts';

// Host-side service entrypoint for the Jira Data Center tracker. Tests build
// the request handler through createServiceServer() without starting this file.

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT ?? '');
const token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';

if (!Number.isInteger(port) || port <= 0 || port > 65535 || token === '') {
  process.stderr.write('The service needs OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN.\n');
  process.exit(1);
}

let outbound: ReturnType<typeof createTrackerOutbound>;
try {
  outbound = createTrackerOutbound({ env: process.env });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
const host = createServiceHost({ env: process.env });
const readSettings = () => host.readSettings();
const mentionServers = createMentionServers(process.env.OPENCHAMBER_SERVICE_DATA_DIR ?? '');
const rememberServer = (server: string) => mentionServers.remember(server);
const provider = createJiraTrackerProvider({ outbound, readSettings, rememberServer });
const editing = createJiraEditing({ readSettings, rememberServer });
const mentions = createMentionsHandler({ readSettings, servers: mentionServers });
const server = createServiceServer({
  token,
  tracker: (body) => provider.handle(body),
  editing: editing.handle,
  mentions,
});
void installInstructions(host).catch(() => {});
server.listen(port, '127.0.0.1');

const stop = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
