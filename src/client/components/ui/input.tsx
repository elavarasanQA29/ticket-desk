import { Eye, EyeOff } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function Input(props: React.ComponentProps<"input">) {
  return props.type === "password" ? <PasswordInput {...props} /> : <InputField {...props} />;
}

function PasswordInput({
  id,
  className,
  disabled,
  value,
  ...props
}: React.ComponentProps<"input">) {
  const [visible, setVisible] = React.useState(false);
  const hasValue = value !== undefined && value !== "";
  const [hadValue, setHadValue] = React.useState(hasValue);

  if (hasValue !== hadValue) {
    setHadValue(hasValue);
    if (!hasValue) setVisible(false);
  }

  return (
    <div className="relative">
      <InputField
        {...props}
        id={id}
        type={visible ? "text" : "password"}
        className={cn(className, "pr-10 [&::-ms-reveal]:hidden")}
        disabled={disabled}
        value={value}
        autoCapitalize="off"
        spellCheck={false}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="absolute inset-y-0 right-0.5 my-auto text-muted-foreground"
        aria-label={visible ? "Hide password" : "Show password"}
        aria-controls={id}
        disabled={disabled}
        onClick={() => {
          setVisible((wasVisible) => !wasVisible);
        }}
      >
        {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
    </div>
  );
}

function InputField({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-muted",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
