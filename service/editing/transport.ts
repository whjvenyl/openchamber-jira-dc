import { HttpTransportError, requestHttp } from '../http.ts';
import { MAX_ATTACHMENT_BYTES, MAX_RESPONSE_BYTES, REQUEST_TIMEOUT_MS } from './constants.ts';
import { EditingError, type JiraBinaryRequester, type JiraJsonRequester, type JiraUploadRequester } from './types.ts';

const mapTransportError = (error: unknown, context: 'json' | 'attachment'): EditingError => {
  if (error instanceof HttpTransportError) {
    if (error.code === 'BAD_URL') return new EditingError(context === 'attachment' ? 'The Jira attachment URL is invalid.' : 'The Jira URL is invalid.', 400, 'BAD_JIRA_URL');
    if (error.code === 'TOO_LARGE') {
      return context === 'attachment'
        ? new EditingError('The attachment is too large to preview. Open it in Jira instead.', 413, 'ATTACHMENT_TOO_LARGE')
        : new EditingError('Jira answered with too much data.', 502, 'JIRA_TOO_LARGE');
    }
    if (error.code === 'TIMEOUT') return new EditingError('Jira did not answer in time.', 504, 'JIRA_TIMEOUT');
    return new EditingError(error.message, 502, 'JIRA_UNREACHABLE');
  }
  return new EditingError(error instanceof Error ? error.message : 'Jira request failed.', 502, 'JIRA_UNREACHABLE');
};

const timeoutOf = (options?: { timeoutMs?: number }): number => {
  const value = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  return Math.max(1, Math.min(REQUEST_TIMEOUT_MS, value));
};

const defaultUploadRequester: JiraUploadRequester = async (rawUrl, headers, body, options) => {
  try {
    const response = await requestHttp(rawUrl, {
      method: 'POST',
      headers,
      body,
      timeoutMs: timeoutOf(options),
      maxBytes: MAX_RESPONSE_BYTES,
    });
    return { status: response.status, body: response.body.toString('utf8') };
  } catch (error) {
    throw mapTransportError(error, 'json');
  }
};

const defaultRequester: JiraJsonRequester = async (method, rawUrl, headers, body, options) => {
  try {
    const response = await requestHttp(rawUrl, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      timeoutMs: timeoutOf(options),
      maxBytes: MAX_RESPONSE_BYTES,
    });
    return { status: response.status, body: response.body.toString('utf8') };
  } catch (error) {
    throw mapTransportError(error, 'json');
  }
};

const defaultBinaryRequester: JiraBinaryRequester = async (rawUrl, headers, options) => {
  try {
    const response = await requestHttp(rawUrl, {
      method: 'GET',
      headers,
      timeoutMs: timeoutOf(options),
      maxBytes: MAX_ATTACHMENT_BYTES,
    });
    const contentType = typeof response.headers['content-type'] === 'string' ? response.headers['content-type'] : null;
    return { status: response.status, body: response.body, contentType };
  } catch (error) {
    throw mapTransportError(error, 'attachment');
  }
};

export { defaultRequester, defaultBinaryRequester, defaultUploadRequester };
