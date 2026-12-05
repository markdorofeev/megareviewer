import { TriangleAlertIcon } from "lucide-react";
import { type RefObject, useState } from "react";
import type { FeatureFlag } from "../../../../src/domain/review/index.ts";
import { errorMessage, useApi, useFeatureFlags } from "../../api/index.ts";
import { cn } from "../../lib/utils.ts";
import { DANGER } from "../../review/index.ts";
import { Button } from "../../ui/button.tsx";
import { Skeleton } from "../../ui/skeleton.tsx";
import { Switch } from "../../ui/switch.tsx";

/** A flag's title, what it does, and its switch, which saves as it's switched. */
const FlagRow = ({
  flag,
  onSwitch,
}: {
  readonly flag: FeatureFlag;
  readonly onSwitch: (enabled: boolean) => Promise<string | null>;
}) => {
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-ui font-medium">{flag.title}</p>
        <p className="text-ui text-muted-foreground">{flag.description}</p>
      </div>
      <span className="flex items-center gap-2">
        <Switch
          checked={flag.enabled}
          aria-label={flag.title}
          onCheckedChange={async (checked) => {
            setFailure(null);
            setFailure(await onSwitch(checked));
          }}
        />
        {/* The state in words, so it never rests on the thumb's place or its color. */}
        <span className={cn("w-6 text-caption", !flag.enabled && "text-muted-foreground")}>
          {flag.enabled ? "On" : "Off"}
        </span>
      </span>
      {failure !== null && (
        <p role="alert" className="basis-full text-caption text-destructive">
          <TriangleAlertIcon aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px]" />
          {failure}
        </p>
      )}
    </li>
  );
};

/** The Preferences page's panel of feature flags, a row each. */
export const FeatureFlagsPanel = ({
  heading,
  headingId,
}: {
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly headingId: string;
}) => {
  const { client } = useApi();
  const loaded = useFeatureFlags();
  const [switched, setSwitched] = useState<ReadonlyMap<string, FeatureFlag>>(new Map());
  const flags = loaded.flags?.flags.map((flag) => switched.get(flag.name) ?? flag) ?? null;

  const body = () => {
    if (flags === null) {
      if (loaded.loading || loaded.error === null) {
        return <Skeleton className="h-16 w-full motion-reduce:animate-none" />;
      }
      return (
        <div
          className={cn(DANGER, "flex flex-wrap items-center justify-between gap-2")}
          role="alert"
        >
          <p>Couldn't read the feature flags. {errorMessage(loaded.error)}</p>
          <Button variant="outline" size="sm" onClick={loaded.refresh}>
            Try again
          </Button>
        </div>
      );
    }
    return (
      <ul className="divide-y rounded-lg border bg-card">
        {flags.map((flag) => (
          <FlagRow
            key={flag.name}
            flag={flag}
            onSwitch={async (enabled) => {
              const result = await client.setFeatureFlag(flag.name, { enabled });
              if (!result.ok) return errorMessage(result.error);
              setSwitched((previous) => new Map(previous).set(flag.name, result.value));
              return null;
            }}
          />
        ))}
      </ul>
    );
  };

  return (
    <>
      <header className="mb-5">
        <h2
          ref={heading}
          id={headingId}
          tabIndex={-1}
          className="text-[1.125rem] leading-[1.625rem] font-semibold"
        >
          Feature flags
        </h2>
        <p className="mt-1 text-ui text-muted-foreground">
          Features still being measured, on this machine.
        </p>
      </header>
      {body()}
    </>
  );
};
