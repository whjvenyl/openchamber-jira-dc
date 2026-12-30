// Contracts shared between the Jira panel frame and the editing-token service.
// Keeping the DTOs and route paths here stops the two bundles drifting apart.

export const EDIT_ROUTES = {
  meta: '/edit/meta',
  update: '/edit/update',
  comment: '/edit/comment',
  comments: '/edit/comments',
  commentUpdate: '/edit/comment-update',
  commentDelete: '/edit/comment-delete',
  projects: '/edit/projects',
  people: '/edit/people',
  labels: '/edit/labels',
  me: '/edit/me',
  attachments: '/edit/attachments',
  attachment: '/edit/attachment',
  containers: '/edit/containers',
  transitions: '/edit/transitions',
  transition: '/edit/transition',
  createMeta: '/edit/create-meta',
  create: '/edit/create',
  filters: '/edit/filters',
  upload: '/edit/upload',
  links: '/edit/links',
  board: '/edit/board',
  boardScopes: '/edit/board-scopes',
} as const;

export type EditRoute = (typeof EDIT_ROUTES)[keyof typeof EDIT_ROUTES];

export const EDIT_PATHS: ReadonlySet<string> = new Set(Object.values(EDIT_ROUTES));

export type EditOption = { id: string; name: string };
export type EditFieldKind = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'multiselect' | 'user';
export type EditFieldDef = {
  id: string;
  name: string;
  kind: EditFieldKind;
  required: boolean;
  value: string;
  selected: string[];
  options: EditOption[];
};
export type EditCustomField = EditFieldDef & { editable: boolean };
export type EditCreateField = EditFieldDef;
export type EditCreateMetaData = {
  projects: EditProject[];
  projectKey: string | null;
  issueTypes: EditOption[];
  issueTypeId: string | null;
  fields: EditCreateField[];
};
export type EditCreateData = { identifier: string; key: string; url: string };
export type EditFilter = { id: string; name: string; jql: string | null };
export type EditFiltersData = { filters: EditFilter[] };
export type EditIssueLink = {
  id: string;
  type: string;
  relation: string;
  direction: 'inward' | 'outward';
  issue: {
    identifier: string;
    title: string;
    url: string;
    state: { name: string; category: string | null } | null;
    priority: string | null;
  };
};
export type EditLinksData = { identifier: string; links: EditIssueLink[] };
export type EditProject = { key: string; name: string };
export type EditPerson = { username: string; name: string };
export type EditUser = { username: string; name: string };
export type EditAttachment = { id: string; filename: string; mime: string; size: number; url: string };
export type EditContainer = {
  id: string;
  key: string | null;
  name: string;
  kind: 'project' | 'board' | 'sprint';
  parent?: { id: string; key: string | null; name: string } | null;
};
export type EditTransition = { id: string; name: string; toId: string | null; toName: string; toCategory: string | null };
export type EditMeta = {
  identifier: string;
  summary: string;
  description: string;
  assignee: string;
  assigneeLabel: string | null;
  priority: string;
  priorityOptions: EditOption[];
  labels: string;
  dueDate: string;
  components: { selected: string[]; options: EditOption[] };
  fixVersions: { selected: string[]; options: EditOption[] };
  storyPoints: { label: string; value: string } | null;
  editable: {
    summary: boolean;
    description: boolean;
    assignee: boolean;
    priority: boolean;
    labels: boolean;
    dueDate: boolean;
    components: boolean;
    fixVersions: boolean;
    storyPoints: boolean;
  };
  customFields: EditCustomField[];
};
export type EditAttachmentDownload = { id: string; mime: string; size: number; base64: string };
export type EditAttachmentsData = { identifier: string; attachments: EditAttachment[] };
export type EditTransitionsData = { identifier: string; transitions: EditTransition[] };
export type EditContainersData = { containers: EditContainer[] };
export type EditProjectsData = { projects: EditProject[] };
export type EditPeopleData = { people: EditPerson[] };
export type EditLabelsData = { labels: string[] };
export type EditMeData = { user: EditUser };
export type EditUpdateData = { identifier: string; updated: true };
export type EditCommentData = { identifier: string; commentId: string };
export type EditCommentEntry = {
  id: string;
  body: string;
  createdAt: string | null;
  author: { name: string | null; avatarUrl: string | null } | null;
};
export type EditCommentsData = {
  identifier: string;
  comments: EditCommentEntry[];
  total: number | null;
  hasMore: boolean;
  nextStartAt: number | null;
};
export type EditCommentUpdateData = { identifier: string; commentId: string; updated: true };
export type EditCommentDeleteData = { identifier: string; commentId: string; deleted: true };
export type EditTransitionResult = { identifier: string; transitioned: true };
export type EditUploadData = { identifier: string; attachment: EditAttachment };
export type EditBoardIssue = {
  identifier: string;
  title: string;
  url: string;
  state: { id: string; name: string; category: string | null };
  issueType: string;
  priority: string | null;
  assignee: string | null;
  assigneeUsername?: string | null;
  reporter?: string | null;
  labels: string[];
  updatedAt: string | null;
  description: string;
  commentCount: number;
  attachmentCount: number;
  parent: { identifier: string; title: string } | null;
};
export type EditBoardColumn = {
  id: string;
  name: string;
  statusIds: string[];
  statusNames: string[];
  categories: string[];
};
export type EditBoardPaging = {
  startAt: number;
  maxResults: number;
  total: number | null;
  hasMore: boolean;
  nextStartAt: number | null;
};
export type EditBoardData = {
  scope: { id: string; name: string; kind: 'board' | 'sprint' | 'project' | 'filter' | 'all'; projectKey: string | null };
  columns: EditBoardColumn[];
  issues: EditBoardIssue[];
  paging: EditBoardPaging;
};
export type EditBoardScopesData = {
  boards: EditContainer[];
  sprints: EditContainer[];
  projects: EditContainer[];
  hasMoreBoards: boolean;
  nextBoardStartAt: number | null;
};
