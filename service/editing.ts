// Editing-token service facade. The implementation lives under ./editing/ and
// exposes one handler per Jira capability.

export { createJiraEditing, createEditingContext, JIRA_EDIT_ROUTES, type JiraEditingOptions } from './editing/index.ts';
export { EditingError } from './editing/types.ts';
export type {
  JiraBinaryRequester,
  JiraBinaryResult,
  JiraUploadRequester,
  JiraJsonRequester,
  JiraJsonResult,
  EditingHandler,
  EditingReply,
} from './editing/types.ts';
export type {
  EditAttachment,
  EditAttachmentDownload,
  EditAttachmentsData,
  EditCommentData,
  EditCommentDeleteData,
  EditCommentUpdateData,
  EditContainer,
  EditContainersData,
  EditCreateData,
  EditCreateField,
  EditCreateMetaData,
  EditCustomField,
  EditFieldDef,
  EditFieldKind,
  EditFilter,
  EditFiltersData,
  EditIssueLink,
  EditLinksData,
  EditLabelsData,
  EditMeData,
  EditMeta,
  EditOption,
  EditPeopleData,
  EditPerson,
  EditProject,
  EditProjectsData,
  EditTransition,
  EditTransitionResult,
  EditTransitionsData,
  EditUpdateData,
  EditUploadData,
  EditUser,
} from '../src/shared/edit-contract.ts';
