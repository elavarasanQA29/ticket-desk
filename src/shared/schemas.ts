/** Shared zod schemas for request and response bodies. */
import { z } from "zod";
import { LABEL_COLORS } from "./labels";

export const ROLES = ["owner", "admin", "member"] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

/** Roles an admin can give through invites and role changes. Owner is set by the seed script. */
export const ASSIGNABLE_ROLES = ["admin", "member"] as const;
export const assignableRoleSchema = z.enum(ASSIGNABLE_ROLES);
export type AssignableRole = z.infer<typeof assignableRoleSchema>;

/** Better Auth's default password limits. */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`);

export const personNameSchema = z
  .string()
  .trim()
  .min(1, "Enter your name.")
  .max(80, "Keep it under 80 characters.");

// ---------- Users ----------

export const userLiteSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
});
export type UserLite = z.infer<typeof userLiteSchema>;

export const memberSchema = userLiteSchema.extend({
  role: roleSchema,
  memberId: z.string(),
  joinedAt: z.number(),
});
export type Member = z.infer<typeof memberSchema>;

export const membersResponseSchema = z.object({ members: z.array(memberSchema) });
export type MembersResponse = z.infer<typeof membersResponseSchema>;

// ---------- Me ----------
// meResponseSchema lives after the status names schemas (it uses them).

export const DEFAULT_TICKET_TYPES = ["task", "bug", "story"] as const;
export const defaultTicketTypeSchema = z.enum(DEFAULT_TICKET_TYPES);

export const updateMeBodySchema = z
  .object({
    defaultTicketType: defaultTicketTypeSchema.optional(),
    name: personNameSchema.optional(),
    image: z.url().max(2048).nullable().optional(),
  })
  .refine(
    (v) => v.name !== undefined || v.image !== undefined || v.defaultTicketType !== undefined,
    {
      error: "Nothing to update.",
    },
  );
export type UpdateMeBody = z.infer<typeof updateMeBodySchema>;

// ---------- Members (admin) ----------

export const setMemberPasswordBodySchema = z.object({ password: passwordSchema });
export type SetMemberPasswordBody = z.infer<typeof setMemberPasswordBodySchema>;

// ---------- Invitations ----------

export const invitationPreviewSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: assignableRoleSchema,
  organizationName: z.string(),
  inviterName: z.string(),
  expiresAt: z.number(),
  /** True when this email already has an account; the invitee signs in with its password. */
  existingAccount: z.boolean(),
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

export const acceptInvitationBodySchema = z.object({
  /** Ignored when the email already has an account. */
  name: personNameSchema.optional(),
  password: passwordSchema,
});
export type AcceptInvitationBody = z.infer<typeof acceptInvitationBodySchema>;

// ---------- Ticket enums ----------

export const TICKET_TYPES = ["task", "bug", "story", "subtask"] as const;
export const ticketTypeSchema = z.enum(TICKET_TYPES);
export type TicketType = z.infer<typeof ticketTypeSchema>;

/** Board columns, in order. The four columns are fixed; admins can rename them (status names). */
export const TICKET_STATUSES = ["todo", "in_progress", "in_review", "done"] as const;
export const ticketStatusSchema = z.enum(TICKET_STATUSES);
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

// ---------- Status names (column headings) ----------

export const DEFAULT_STATUS_NAMES: Record<TicketStatus, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  in_review: "In Review",
  done: "Done",
};

export const STATUS_NAME_MAX = 24;
const statusNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(STATUS_NAME_MAX, `Keep it under ${STATUS_NAME_MAX} characters.`);

export const statusNamesSchema = z.object({
  todo: statusNameSchema,
  in_progress: statusNameSchema,
  in_review: statusNameSchema,
  done: statusNameSchema,
});
export type StatusNames = z.infer<typeof statusNamesSchema>;

export const updateStatusNamesBodySchema = z.object({
  statusNames: statusNamesSchema.refine(
    (names) => new Set(Object.values(names).map((n) => n.toLowerCase())).size === 4,
    { error: "Each column needs a different name." },
  ),
});
export type UpdateStatusNamesBody = z.infer<typeof updateStatusNamesBodySchema>;

export const statusNamesResponseSchema = z.object({ statusNames: statusNamesSchema });
export type StatusNamesResponse = z.infer<typeof statusNamesResponseSchema>;

export const meResponseSchema = z.object({
  defaultTicketType: defaultTicketTypeSchema.default("task"),
  user: userLiteSchema,
  organization: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
  role: roleSchema,
  /** The organization's column headings (defaults filled in). */
  statusNames: statusNamesSchema,
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const TICKET_PRIORITIES = ["urgent", "high", "medium", "low"] as const;
export const ticketPrioritySchema = z.enum(TICKET_PRIORITIES);
export type TicketPriority = z.infer<typeof ticketPrioritySchema>;

export const ACTIVITY_ACTIONS = [
  "created",
  "updated",
  "commented",
  "comment_deleted",
  "attached",
  "attachment_deleted",
  "deleted",
  "restored",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export const ACTIVITY_FIELDS = [
  "status",
  "assignee",
  "priority",
  "type",
  "title",
  "description",
  "due_date",
  "labels",
  "parent",
  "reporter",
] as const;
export type ActivityField = (typeof ACTIVITY_FIELDS)[number];

export const NOTIFICATION_TYPES = ["assigned", "mentioned", "commented", "status_changed"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Number of days completed tickets stay in the board's Done column. */
export const DONE_RECENT_DAYS = 3;
/** Archive page: tickets per page. */
export const ARCHIVE_PAGE_SIZE = 50;
/** My work also shows tickets I finished in the last 7 days. */
export const MY_WORK_DONE_DAYS = 7;

// ---------- Field schemas ----------

export const projectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2,6}$/, "Use 2–6 letters, e.g. WEB.");

export const ticketTitleSchema = z
  .string()
  .trim()
  .min(1, "Enter a title.")
  .max(200, "Keep the title under 200 characters.");

/** `YYYY-MM-DD` that is a real calendar date. */
export const dueDateSchema = z.iso.date("Use a date like 2026-12-31.");

/** Tiptap document JSON. Kept loose (the editor owns the shape); capped at 200 KB. */
export const tiptapDocSchema = z
  .looseObject({ type: z.literal("doc"), content: z.array(z.unknown()).optional() })
  .refine((doc) => JSON.stringify(doc).length <= 200_000, {
    error: "The description is too long.",
  });
export type TiptapDoc = z.infer<typeof tiptapDocSchema>;

/** Fractional-indexing keys (base-62 characters). */
export const rankSchema = z.string().regex(/^[0-9A-Za-z]{1,200}$/, "Invalid rank.");

const idSchema = z.string().min(1).max(64);
const labelIdsSchema = z.array(idSchema).max(20, "Too many labels.");

// ---------- Projects ----------

export const projectSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  createdAt: z.number(),
  archivedAt: z.number().nullable(),
});
export type Project = z.infer<typeof projectSchema>;

export const projectsResponseSchema = z.object({ projects: z.array(projectSchema) });
export type ProjectsResponse = z.infer<typeof projectsResponseSchema>;

const projectNameSchema = z.string().trim().min(1, "Enter a name.").max(80);
const projectDescriptionSchema = z.string().trim().max(500);

export const createProjectBodySchema = z.object({
  key: projectKeySchema,
  name: projectNameSchema,
  description: projectDescriptionSchema.optional(),
});
export type CreateProjectBody = z.infer<typeof createProjectBodySchema>;

/** The key cannot change in v1. */
export const updateProjectBodySchema = z
  .object({
    name: projectNameSchema.optional(),
    description: projectDescriptionSchema.nullable().optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: "Nothing to update." });
export type UpdateProjectBody = z.infer<typeof updateProjectBodySchema>;

// ---------- Labels ----------

export const labelColorSchema = z.enum(LABEL_COLORS);

export const labelSchema = z.object({ id: z.string(), name: z.string(), color: labelColorSchema });
export type LabelDto = z.infer<typeof labelSchema>;

export const labelsResponseSchema = z.object({ labels: z.array(labelSchema) });
export type LabelsResponse = z.infer<typeof labelsResponseSchema>;

const labelNameSchema = z.string().trim().min(1, "Enter a name.").max(30);

export const createLabelBodySchema = z.object({ name: labelNameSchema, color: labelColorSchema });
export type CreateLabelBody = z.infer<typeof createLabelBodySchema>;

export const updateLabelBodySchema = z
  .object({ name: labelNameSchema.optional(), color: labelColorSchema.optional() })
  .refine((v) => v.name !== undefined || v.color !== undefined, { error: "Nothing to update." });
export type UpdateLabelBody = z.infer<typeof updateLabelBodySchema>;

// ---------- Tickets ----------

export const ticketCardSchema = z.object({
  id: z.string(),
  key: z.string(),
  number: z.number(),
  projectId: z.string(),
  type: ticketTypeSchema,
  title: z.string(),
  status: ticketStatusSchema,
  priority: ticketPrioritySchema,
  assignee: userLiteSchema.nullable(),
  labels: z.array(labelSchema),
  dueDate: z.string().nullable(),
  rank: z.string(),
  commentCount: z.number(),
  attachmentCount: z.number(),
  subtasks: z.object({ done: z.number(), total: z.number() }),
  parentKey: z.string().nullable(),
  updatedAt: z.number(),
  completedAt: z.number().nullable(),
});
export type TicketCard = z.infer<typeof ticketCardSchema>;

export const attachmentSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  uploadedBy: userLiteSchema,
  createdAt: z.number(),
  commentId: z.string().nullable(),
  /** `/api/attachments/:id/content` */
  url: z.string(),
});
export type AttachmentDto = z.infer<typeof attachmentSchema>;

const imageSideSchema = z.coerce.number().int().min(1).max(100_000);

/**
 * Step 1 of an upload: ask for a signed URL. The browser then PUTs the file straight to R2 with
 * exactly this size and the returned content type (both are part of the signature).
 */
export const startUploadBodySchema = z.object({
  fileName: z.string().min(1).max(1000),
  /** `File.type`; may be empty. */
  contentType: z.string().max(255),
  sizeBytes: z.number().int().min(0),
});

export const startUploadResponseSchema = z.object({
  uploadId: z.string(),
  uploadUrl: z.url(),
  /** Send this as the PUT's Content-Type header. */
  contentType: z.string(),
  expiresAt: z.number(),
});
export type StartUploadResponse = z.infer<typeof startUploadResponseSchema>;

/** Step 2: the file is in R2; record it on the ticket. */
export const completeUploadBodySchema = z.object({
  uploadId: z.uuid(),
  /** The same name as in step 1 (it is part of the storage key). */
  fileName: z.string().min(1).max(1000),
  /** Set when the file was pasted into a comment. */
  commentId: idSchema.optional(),
  /** Images only, measured in the browser. */
  width: imageSideSchema.optional(),
  height: imageSideSchema.optional(),
});

export const ticketDetailSchema = ticketCardSchema.extend({
  descriptionJson: z.unknown().nullable(),
  reporter: userLiteSchema,
  assignedBy: userLiteSchema.nullable(),
  assignedAt: z.number().nullable(),
  createdAt: z.number(),
  parent: z.object({ id: z.string(), key: z.string(), title: z.string() }).nullable(),
  subtaskList: z.array(ticketCardSchema),
  attachments: z.array(attachmentSchema),
});
export type TicketDetail = z.infer<typeof ticketDetailSchema>;

export const createTicketBodySchema = z.object({
  title: ticketTitleSchema,
  type: ticketTypeSchema.optional(),
  status: ticketStatusSchema.optional(),
  priority: ticketPrioritySchema.optional(),
  assigneeId: idSchema.nullable().optional(),
  descriptionJson: tiptapDocSchema.nullable().optional(),
  labelIds: labelIdsSchema.optional(),
  dueDate: dueDateSchema.nullable().optional(),
  parentId: idSchema.nullable().optional(),
});
export type CreateTicketBody = z.infer<typeof createTicketBodySchema>;

// ---------- AI bug logging ----------

export const createApiKeyBodySchema = z.strictObject({
  name: z.string().trim().min(1, "Enter a name.").max(80),
  bugWorkflow: z.boolean().default(false),
});

export const apiKeyMetadataSchema = z.object({
  id: z.string(),
  name: z.string(),
  bugWorkflow: z.boolean(),
  createdAt: z.number(),
  lastUsedAt: z.number().nullable(),
});
export type ApiKeyMetadata = z.infer<typeof apiKeyMetadataSchema>;
export const apiKeysResponseSchema = z.object({ keys: z.array(apiKeyMetadataSchema) });
export type ApiKeysResponse = z.infer<typeof apiKeysResponseSchema>;
/** GET /api/api-keys/all (admins): every active key in the organization, with its owner. */
export const allApiKeysResponseSchema = z.object({
  keys: z.array(apiKeyMetadataSchema.extend({ owner: userLiteSchema })),
});
export type AllApiKeysResponse = z.infer<typeof allApiKeysResponseSchema>;
export const createApiKeyResponseSchema = z.object({
  apiKey: apiKeyMetadataSchema,
  key: z.string(),
});
export type CreateApiKeyResponse = z.infer<typeof createApiKeyResponseSchema>;

const bugReportText = z.string().trim().max(8000).optional();
export const createBugBodySchema = z.strictObject({
  board: projectKeySchema.default("WEB"),
  title: ticketTitleSchema,
  description: bugReportText,
  steps_to_reproduce: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  expected: bugReportText,
  actual: bugReportText,
  severity: z.enum(["critical", "major", "minor", "trivial"]).default("minor"),
  priority: ticketPrioritySchema.default("medium"),
  environment: bugReportText,
  assignee_email: z.string().trim().toLowerCase().pipe(z.email()).optional(),
  labels: z.array(labelNameSchema).max(20).default([]),
});
export type CreateBugBody = z.infer<typeof createBugBodySchema>;

export const createBugResponseSchema = z.object({
  id: z.string(),
  key: z.string(),
  url: z.url(),
});

/**
 * POST /api/v1/tickets/:key/attachments — record evidence the key uploaded after
 * POST /api/v1/tickets/:key/attachments/uploads (same body and response as the browser's step 1).
 */
export const completeBugUploadBodySchema = z.object({
  uploadId: z.uuid(),
  /** The same name as in step 1 (it is part of the storage key). */
  fileName: z.string().min(1).max(1000),
});

export const bugAttachmentResponseSchema = z.object({ id: z.string(), fileName: z.string() });
export type BugAttachmentResponse = z.infer<typeof bugAttachmentResponseSchema>;

/** Status is not changed here: use POST /api/tickets/:id/move. */
export const updateTicketBodySchema = z
  .strictObject({
    title: ticketTitleSchema.optional(),
    descriptionJson: tiptapDocSchema.nullable().optional(),
    type: ticketTypeSchema.optional(),
    priority: ticketPrioritySchema.optional(),
    assigneeId: idSchema.nullable().optional(),
    claimUnassigned: z.literal(true).optional(),
    dueDate: dueDateSchema.nullable().optional(),
    labelIds: labelIdsSchema.optional(),
    parentId: idSchema.nullable().optional(),
    reporterId: idSchema.optional(),
    /** The ticket's `updatedAt` when the editor started: guards title/description edits. */
    baseUpdatedAt: z.number().int().nonnegative().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: "Nothing to update." });
export type UpdateTicketBody = z.infer<typeof updateTicketBodySchema>;

export const moveTicketBodySchema = z.object({
  status: ticketStatusSchema,
  /** Rank of the card that will sit above this one (null = top of the column). */
  beforeRank: rankSchema.nullable(),
  /** Rank of the card that will sit below this one (null = bottom of the column). */
  afterRank: rankSchema.nullable(),
});
export type MoveTicketBody = z.infer<typeof moveTicketBodySchema>;

export const moveTicketResponseSchema = z.object({
  id: z.string(),
  status: ticketStatusSchema,
  rank: z.string(),
  /** Set when the column had to be re-balanced: the new rank of every card in it. */
  rebalanced: z.array(z.object({ id: z.string(), rank: z.string() })).nullable(),
});
export type MoveTicketResponse = z.infer<typeof moveTicketResponseSchema>;

// ---------- Board, My work, Search ----------

/** Comma-separated query param → validated list (max 50 items). */
const csv = <T extends z.ZodType<string, string>>(item: T) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    )
    .pipe(z.array(item).max(50));
const flag = z
  .enum(["0", "1"])
  .optional()
  .transform((v) => v === "1");

export const boardQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  /** User ids, or "me". */
  assignee: csv(idSchema),
  /** Include tickets assigned to me, reported by me, or assigned by me. */
  relatedToMe: flag,
  type: csv(ticketTypeSchema),
  priority: csv(ticketPrioritySchema),
  label: csv(idSchema),
  /** Show subtasks as their own cards (hidden by default). */
  subtasks: flag,
});

export const boardResponseSchema = z.object({
  columns: z.object({
    todo: z.array(ticketCardSchema),
    in_progress: z.array(ticketCardSchema),
    in_review: z.array(ticketCardSchema),
    done: z.array(ticketCardSchema),
  }),
  /** Archived Done tickets matching the board filters. */
  doneHiddenCount: z.number(),
});
export type BoardResponse = z.infer<typeof boardResponseSchema>;

export const archiveQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export const archiveResponseSchema = z.object({
  /** Newest finished first. */
  tickets: z.array(ticketCardSchema),
  total: z.number(),
  /** `offset` of the next page, or null on the last page. */
  nextOffset: z.number().nullable(),
});
export type ArchiveResponse = z.infer<typeof archiveResponseSchema>;

export const myWorkResponseSchema = z.object({ tickets: z.array(ticketCardSchema) });
export type MyWorkResponse = z.infer<typeof myWorkResponseSchema>;

export const searchQuerySchema = z.object({ q: z.string().trim().min(1).max(200) });

export const searchResultSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  status: ticketStatusSchema,
  projectKey: z.string(),
});
export const searchResponseSchema = z.array(searchResultSchema);
export type SearchResult = z.infer<typeof searchResultSchema>;

// ---------- Comments ----------

export const commentSchema = z.object({
  id: z.string(),
  ticketId: z.string(),
  author: userLiteSchema,
  bodyJson: z.unknown(),
  createdAt: z.number(),
  editedAt: z.number().nullable(),
});
export type CommentDto = z.infer<typeof commentSchema>;

export const commentsResponseSchema = z.object({ comments: z.array(commentSchema) });
export type CommentsResponse = z.infer<typeof commentsResponseSchema>;

/** Body of POST /api/tickets/:id/comments and PATCH /api/comments/:id. */
export const commentBodySchema = z.object({ bodyJson: tiptapDocSchema });
export type CommentBody = z.infer<typeof commentBodySchema>;

// ---------- Activity ----------

export const activitySchema = z.object({
  id: z.string(),
  action: z.enum(ACTIVITY_ACTIONS),
  field: z.enum(ACTIVITY_FIELDS).nullable(),
  /** Decoded JSON: ids or plain values, never names. */
  oldValue: z.unknown(),
  newValue: z.unknown(),
  actor: userLiteSchema,
  createdAt: z.number(),
});
export type ActivityDto = z.infer<typeof activitySchema>;

export const activityResponseSchema = z.object({
  activity: z.array(activitySchema),
  /** Ticket id → key for the parent ids in `parent` entries. */
  ticketKeys: z.record(z.string(), z.string()),
});
export type ActivityResponse = z.infer<typeof activityResponseSchema>;

export const dashboardResponseSchema = z.object({
  counts: z.object({
    todo: z.number().int().nonnegative(),
    in_progress: z.number().int().nonnegative(),
    in_review: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
  }),
  activity: z.array(
    activitySchema.pick({ id: true, action: true, field: true, createdAt: true }).extend({
      newStatus: ticketStatusSchema.nullable(),
      actorName: z.string(),
      ticketKey: z.string(),
      ticketTitle: z.string(),
      ticketType: ticketTypeSchema,
    }),
  ),
});
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;

export const dashboardTicketsResponseSchema = z.object({
  tickets: z.array(
    ticketCardSchema
      .pick({
        id: true,
        key: true,
        title: true,
        type: true,
        status: true,
        priority: true,
        dueDate: true,
      })
      .extend({ assigneeName: z.string().nullable() }),
  ),
  hasMore: z.boolean(),
});
export type DashboardTicketsResponse = z.infer<typeof dashboardTicketsResponseSchema>;

// ---------- Notifications ----------

export const notificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(200).optional(),
});

export const notificationSchema = z.object({
  id: z.string(),
  type: z.enum(NOTIFICATION_TYPES),
  actor: userLiteSchema,
  ticket: z.object({ id: z.string(), key: z.string(), title: z.string() }),
  /** e.g. `{ from, to }` for status_changed, `{ commentId }` for comments and mentions. */
  data: z.record(z.string(), z.unknown()).nullable(),
  readAt: z.number().nullable(),
  createdAt: z.number(),
});
export type NotificationDto = z.infer<typeof notificationSchema>;

export const notificationsResponseSchema = z.object({
  notifications: z.array(notificationSchema),
  unreadCount: z.number(),
  nextCursor: z.string().nullable(),
});
export type NotificationsResponse = z.infer<typeof notificationsResponseSchema>;
