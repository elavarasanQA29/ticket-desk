import { toast } from "sonner";

export function inviteLink(invitationId: string) {
  return `${window.location.origin}/invite/${invitationId}`;
}

export async function copyInviteLink(invitationId: string) {
  try {
    await navigator.clipboard.writeText(inviteLink(invitationId));
    toast.success("Invite link copied.");
  } catch {
    toast.error("Couldn't copy. Select the link and copy it by hand.");
  }
}
