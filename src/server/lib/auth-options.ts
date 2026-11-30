import { APIError, type BetterAuthOptions, type DBAdapterInstance } from "better-auth";
import { admin, organization } from "better-auth/plugins";

import { DEFAULT_TICKET_TYPES, defaultTicketTypeSchema } from "../../shared/schemas";

/** Session length: 30 days. */
const SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 30;
/** Invite links are valid for 7 days. */
export const INVITATION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 7;

type AuthOptionsInput = {
  database: DBAdapterInstance;
  secret: string;
  baseURL: string;
};

/**
 * Better Auth options shared by the app (`getAuth` in ./auth.ts) and the Better Auth CLI
 * (`scripts/auth.cli.ts`, used only to generate the Drizzle schema). Keep this file free of
 * app-only imports so the CLI can load it on its own.
 */
export function authOptions({ database, secret, baseURL }: AuthOptionsInput) {
  return {
    appName: "Ticket Desk",
    baseURL,
    basePath: "/api/auth",
    secret,
    database,
    user: {
      additionalFields: {
        defaultTicketType: {
          type: [...DEFAULT_TICKET_TYPES],
          defaultValue: "task",
          validator: { input: defaultTicketTypeSchema },
        },
      },
    },
    trustedOrigins: [baseURL],
    emailAndPassword: {
      enabled: true,
      // No public sign-up: accounts are created only by accepting an invitation
      // (POST /api/invitations/:id/accept) or by the seed script.
      disableSignUp: true,
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
    },
    advanced: {
      // Browsers share cookies across ports on the same host.
      cookiePrefix: "ticket-desk",
      // A function (not "uuid") so ids stay `text` columns that app tables can reference.
      database: { generateId: () => crypto.randomUUID() },
    },
    databaseHooks: {
      session: {
        create: {
          // Single-company app for now: open every new session in the user's first organization.
          before: async (session, ctx) => {
            if (!ctx) return;
            const memberships = await ctx.context.adapter.findMany<{ organizationId: string }>({
              model: "member",
              where: [{ field: "userId", value: session.userId }],
              sortBy: { field: "createdAt", direction: "asc" },
              limit: 1,
            });
            const first = memberships[0];
            if (!first) return;
            return { data: { ...session, activeOrganizationId: first.organizationId } };
          },
        },
      },
    },
    plugins: [
      organization({
        // Organizations are created by the seed script only.
        allowUserToCreateOrganization: false,
        invitationExpiresIn: INVITATION_EXPIRES_IN_SECONDS,
        cancelPendingInvitationsOnReInvite: true,
        // We never email invites: the admin copies the link. Acceptance goes through our own
        // endpoint, which creates the account, so there is no email to verify.
        requireEmailVerificationOnInvitation: false,
        organizationHooks: {
          beforeCreateInvitation: ({ invitation }) =>
            invitation.role === "admin" || invitation.role === "member"
              ? Promise.resolve()
              : Promise.reject(
                  new APIError("BAD_REQUEST", { message: "Invite people as Admin or Member." }),
                ),
          // Ownership transfer is not part of v1.
          beforeUpdateMemberRole: ({ newRole }) =>
            newRole === "admin" || newRole === "member"
              ? Promise.resolve()
              : Promise.reject(
                  new APIError("BAD_REQUEST", { message: "Role must be Admin or Member." }),
                ),
        },
      }),
      admin(),
    ],
  } satisfies BetterAuthOptions;
}
