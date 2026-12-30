export type JiraJsonResult = { status: number; body: string };
export type JiraJsonRequester = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  headers: Record<string, string>,
  body?: string,
  options?: { timeoutMs?: number },
) => Promise<JiraJsonResult>;

export type JiraBinaryResult = { status: number; body: Buffer; contentType: string | null };
export type JiraBinaryRequester = (
  url: string,
  headers: Record<string, string>,
  options?: { timeoutMs?: number },
) => Promise<JiraBinaryResult>;

export type JiraUploadRequester = (
  url: string,
  headers: Record<string, string>,
  body: Buffer,
  options?: { timeoutMs?: number },
) => Promise<JiraJsonResult>;

export type EditingReply = { status: number; body: unknown };
export type EditingHandler = (path: string, body: string) => Promise<EditingReply>;


export class EditingError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: readonly string[];

  constructor(message: string, status = 400, code = 'EDIT_FAILED', fields: readonly string[] = []) {
    super(message);
    this.name = 'EditingError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export type EditHandler = (input: unknown) => Promise<unknown>;
