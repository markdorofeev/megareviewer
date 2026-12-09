// hunk: shadcn base-nova, mapped to Indigo Calm: type scale (text-ui, text-caption), radius
// (controls md, popups xl), the base layer's 2px focus outline instead of ring-3, no dark: overrides.
// A button disabled with focusableWhenDisabled keeps its pointer events, so a tooltip can say why,
// and looks disabled by aria-disabled instead: dimmed, and still on hover.
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils.ts";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-ui font-medium whitespace-nowrap transition-all select-none active:not-aria-[haspopup]:not-aria-disabled:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/80 aria-disabled:hover:bg-primary",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground aria-disabled:hover:bg-background",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20",
        link: "text-primary underline-offset-4 hover:underline",
        // hunk: the review bar's AI controls, tinted and never filled, and Approve filled green.
        ai: "border-primary bg-ai-soft text-primary hover:bg-ai-soft-hover active:bg-ai-soft-active aria-expanded:bg-ai-soft-hover aria-disabled:hover:bg-ai-soft",
        "ai-strong":
          "border-ai-soft-bd-strong bg-ai-soft text-primary hover:bg-ai-soft-hover active:bg-ai-soft-active aria-expanded:bg-ai-soft-hover aria-disabled:hover:bg-ai-soft",
        // Request AI review before a run: its border is the gradient behind it, which AiSplit draws.
        "ai-invite":
          "border-transparent bg-ai-soft font-semibold text-primary hover:bg-ai-soft-hover active:bg-ai-soft-active aria-expanded:bg-ai-soft-hover aria-disabled:hover:bg-ai-soft",
        "ai-quiet":
          "border-ai-soft-bd bg-card text-primary hover:bg-ai-quiet-hover active:bg-ai-quiet-active aria-expanded:bg-ai-quiet-hover aria-disabled:hover:bg-card",
        approve:
          "bg-review-approved text-primary-foreground hover:bg-review-approved-hover active:bg-review-approved-active aria-disabled:hover:bg-review-approved",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        // hunk: xs and icon-xs are the 24px sizes for diff toolbars, the smallest target allowed.
        xs: "h-6 gap-1 rounded-md px-2 text-caption in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-md px-2.5 text-ui in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-md in-data-[slot=button-group]:rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-7 rounded-md in-data-[slot=button-group]:rounded-md",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
