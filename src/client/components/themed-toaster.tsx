import { Toaster } from "sonner";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { useTheme } from "@/lib/hooks/use-theme";

/** sonner Toaster that follows the app theme. Bottom-right, bottom-center on phones. */
export function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  const phone = useMediaQuery("(max-width: 767px)");
  return (
    <Toaster
      theme={resolvedTheme}
      position={phone ? "bottom-center" : "bottom-right"}
      closeButton
    />
  );
}
