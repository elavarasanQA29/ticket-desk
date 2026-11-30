import { Keyboard, LogOut, MonitorSmartphone, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { logOut, useMe } from "@/features/auth/me";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member" } as const;

export function UserMenu({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const { user, role } = useMe();
  const router = useRouter();

  async function handleLogOut(everywhere: boolean) {
    try {
      await logOut({ everywhere });
      router.replace("/login");
      if (everywhere) toast.success("Logged out on every device.");
    } catch {
      toast.error("Couldn't log out. Try again.");
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" aria-label="Account menu">
          <UserAvatar user={user} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="flex flex-col gap-0.5 font-normal">
          <span className="truncate font-medium">{user.name}</span>
          <span className="truncate text-xs text-muted-foreground">{user.email}</span>
          <span className="text-xs text-muted-foreground">{ROLE_LABEL[role]}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/profile">
            <UserRound aria-hidden />
            Profile
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onShowShortcuts}>
          <Keyboard aria-hidden />
          Keyboard shortcuts
          <kbd className="ml-auto font-mono text-xs text-muted-foreground">?</kbd>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void handleLogOut(false)}>
          <LogOut aria-hidden />
          Log out
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void handleLogOut(true)}>
          <MonitorSmartphone aria-hidden />
          Log out everywhere
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
