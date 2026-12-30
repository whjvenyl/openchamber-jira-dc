// Contracts shared between the Jira panel frame and the editing-token service.
// Keeping the DTOs and route paths here stops the two bundles drifting apart.

export const EDIT_ROUTES = {
  meta: '/edit/meta',
  update: '/edit/update',
  comment: '/edit/comment',
  projects: '/edit/projects',
  people: '/edit/people',
  labels: '/edit/labels',
  me: '/edit/me',
  attachments: '/edit/attachments',
  attachment: '/edit/attachment',
  containers: '/edit/containers',
  transitions: '/edit/transitions',
  transition: '/edit/transition',
} as const;

export type EditRoute = (typeof EDIT_ROUTES)[keyof typeof EDIT_ROUTES];

export const EDIT_PATHS: ReadonlySet<string> = new Set(Object.values(EDIT_ROUTES));

export type EditOption = { id: string; name: string };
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
export type EditTransitionResult = { identifier: string; transitioned: true };
