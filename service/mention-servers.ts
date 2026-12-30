import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Remembers the Jira server origins seen through host tracker or editing calls.
// The composer @ menu has no tracker call handle, so the mentions service uses
// the editing token against these origins.

const MAX_SERVERS = 8;
const FILE_NAME = 'jira-mention-servers.json';

export const normalizeMentionServer = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 2_048) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${path}`;
  } catch {
    return null;
  }
};

export type MentionServers = {
  list: () => string[];
  remember: (server: string) => void;
};

export const createMentionServers = (dataDir = ''): MentionServers => {
  const directory = dataDir.trim();
  const filePath = directory ? join(directory, FILE_NAME) : '';
  let servers: string[] = [];

  if (filePath) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const server = normalizeMentionServer(entry);
          if (server && !servers.some((known) => known.toLowerCase() === server.toLowerCase())) {
            servers.push(server);
          }
          if (servers.length >= MAX_SERVERS) break;
        }
      }
    } catch {
      // Missing or malformed state starts empty; calls fill it again.
    }
  }

  const save = () => {
    if (!filePath) return;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(servers), { mode: 0o600 });
      chmodSync(temporary, 0o600);
      renameSync(temporary, filePath);
      chmodSync(filePath, 0o600);
    } catch {
      // Remembering a server is best effort; the next tracker call retries.
    }
  };

  const remember = (raw: string) => {
    const server = normalizeMentionServer(raw);
    if (!server) return;
    const existing = servers.find((known) => known.toLowerCase() === server.toLowerCase());
    if (existing) {
      if (servers[0] === existing) return;
      servers = [existing, ...servers.filter((known) => known !== existing)];
      save();
      return;
    }
    servers = [server, ...servers.filter((known) => known.toLowerCase() !== server.toLowerCase())].slice(0, MAX_SERVERS);
    save();
  };

  return { list: () => [...servers], remember };
};
