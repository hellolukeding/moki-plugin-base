import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type = "text", ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex h-8 w-full rounded-md border border-input bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

/**
 * Moki 敏感凭据输入框：
 * 强制附加 data-sensitive="true"，确保宿主沙箱采集器与 DOM 执行器整块跳过、绝不读取或暴露。
 */
export const SensitiveInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = "password", autoComplete = "off", ...props }, ref) => (
  <Input
    ref={ref}
    type={type}
    autoComplete={autoComplete}
    spellCheck={false}
    data-sensitive="true"
    className={cn("font-mono", className)}
    {...props}
  />
));
SensitiveInput.displayName = "SensitiveInput";
