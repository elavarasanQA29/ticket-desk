import { useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, Link2 } from "lucide-react";
import { ContextMenu } from "radix-ui";
import type { ReactElement } from "react";
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type TicketCard,
  type UserLite,
} from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { useMe } from "@/features/auth/me";
import { useSetStatus, useUpdateTicket } from "@/features/ticket/queries";
import { copyTicketLink } from "@/features/ticket/ticket-utils";
import { cn } from "@/lib/utils";
import { membersQuery } from "./queries";
import { PRIORITY_META, STATUS_META } from "./ticket-meta";

const menuClass =
  "z-50 max-h-(--radix-context-menu-content-available-height) min-w-36 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md";
const itemClass =
  "flex min-h-8 cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none focus:bg-accent focus:text-accent-foreground data-[state=open]:bg-accent data-[disabled]:opacity-50 pointer-coarse:min-h-10";

export function TicketCardMenu({
  ticket,
  disabled,
  children,
}: {
  ticket: TicketCard;
  disabled: boolean;
  children: ReactElement;
}) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        asChild
        disabled={disabled}
        aria-haspopup={disabled ? undefined : "menu"}
        onKeyDown={(event) => {
          if (disabled || event.defaultPrevented) return;
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const card = event.currentTarget;
          const { left, bottom } = card.getBoundingClientRect();
          card.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: left,
              clientY: bottom,
            }),
          );
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuClass} aria-label={`Actions for ${ticket.key}`}>
          <CardActions ticket={ticket} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function CardActions({ ticket }: { ticket: TicketCard }) {
  const { user: me, statusNames } = useMe();
  const update = useUpdateTicket(ticket);
  const setStatus = useSetStatus(ticket.id);
  const members = useQuery(membersQuery);
  const others = (members.data?.members ?? []).filter((member) => member.id !== me.id);

  return (
    <>
      <CardMenuSection
        label="Change assignee"
        selected={ticket.assignee?.id ?? ""}
        options={[
          { value: "", label: "Unassigned" },
          { value: me.id, label: `${me.name} (me)`, icon: <AssigneeAvatar user={me} /> },
          ...others.map((member) => ({
            value: member.id,
            label: member.name,
            icon: <AssigneeAvatar user={member} />,
          })),
        ]}
        onChange={(id) => {
          const assignee = id === me.id ? me : (others.find((member) => member.id === id) ?? null);
          update.mutate({ body: { assigneeId: assignee?.id ?? null }, optimistic: { assignee } });
        }}
      >
        {members.isError ? (
          <ContextMenu.Item
            className={itemClass}
            onSelect={(event) => {
              event.preventDefault();
              void members.refetch();
            }}
          >
            Retry loading members
          </ContextMenu.Item>
        ) : members.isPending ? (
          <ContextMenu.Item className={itemClass} disabled>
            Loading members…
          </ContextMenu.Item>
        ) : null}
      </CardMenuSection>
      <CardMenuSection
        label="Change priority"
        selected={ticket.priority}
        options={TICKET_PRIORITIES.map((value) => {
          const { label, icon: Icon, color } = PRIORITY_META[value];
          return { value, label, icon: <Icon className={cn("size-4", color)} aria-hidden /> };
        })}
        onChange={(priority) => {
          update.mutate({ body: { priority }, optimistic: { priority } });
        }}
      />
      <CardMenuSection
        label="Change status"
        selected={ticket.status}
        options={TICKET_STATUSES.map((value) => ({
          value,
          label: statusNames[value],
          icon: <span className={cn("size-2 rounded-full", STATUS_META[value].dot)} aria-hidden />,
        }))}
        onChange={(status) => {
          setStatus.mutate({ ticket, status });
        }}
      />
      <ContextMenu.Separator className="-mx-1 my-1 h-px bg-border" />
      <ContextMenu.Item
        className={itemClass}
        onSelect={() => {
          void copyTicketLink(ticket.key);
        }}
      >
        <Link2 className="size-4 text-muted-foreground" aria-hidden />
        Copy link
      </ContextMenu.Item>
    </>
  );
}

function AssigneeAvatar({ user }: { user: UserLite }) {
  return <UserAvatar user={user} className="size-5 shrink-0 text-[9px]" />;
}

function CardMenuSection<Value extends string>({
  label,
  selected,
  options,
  onChange,
  children,
}: {
  label: string;
  selected: Value;
  options: { value: Value; label: string; icon?: ReactElement }[];
  onChange: (value: Value) => void;
  children?: ReactElement | null;
}) {
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger className={itemClass}>
        {label}
        <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden />
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent className={cn(menuClass, "max-w-48")}>
          <ContextMenu.RadioGroup value={selected}>
            {options.map((option) => (
              <ContextMenu.RadioItem
                key={option.value}
                value={option.value}
                textValue={option.label}
                className={itemClass}
                onSelect={() => {
                  if (option.value !== selected) onChange(option.value);
                }}
              >
                {option.icon}
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                <ContextMenu.ItemIndicator>
                  <Check className="size-4" aria-hidden />
                </ContextMenu.ItemIndicator>
              </ContextMenu.RadioItem>
            ))}
          </ContextMenu.RadioGroup>
          {children}
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  );
}
