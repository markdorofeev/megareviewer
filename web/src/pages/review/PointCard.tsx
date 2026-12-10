import {
  ChevronDownIcon,
  CircleAlertIcon,
  FileTextIcon,
  FlagOffIcon,
  MessageCircleQuestionIcon,
  PencilIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import {
  type FormEvent,
  Fragment,
  memo,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type FindingType,
  type IntentMismatchKind,
  MAX_QUESTION_LENGTH,
  type Point,
  type PointId,
  type PointState,
  type PreferenceScope,
  parseBody,
  type Severity,
} from "../../../../src/domain/review/index.ts";
import { Link } from "../../app/Link.tsx";
import {
  FINDING_STATUS,
  FINDING_TYPE_STATUS,
  POINT_TONE,
  pointTone,
  SEVERITY_STATUS,
  SEVERITY_WORD,
} from "../../lib/status.ts";
import { cn, cssVars } from "../../lib/utils.ts";
import { CHIP, lineRef, RefChip, SuggestionDiff, ThreadBody } from "../../review/thread/index.ts";
import { Badge } from "../../ui/badge.tsx";
import { Button } from "../../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../ui/dropdown-menu.tsx";
import { Textarea } from "../../ui/textarea.tsx";
import { PreferenceForm, type RuleFields } from "../preferences/PreferenceForm.tsx";
import { GLOBAL, repoScopeOf, type ScopeOption, scopePath } from "../preferences/rule.tsx";
import { GuardrailLine } from "./Guardrail.tsx";
import { CitedLines } from "./LineHistory.tsx";
import type { ShownClarification } from "./useClarifications.ts";

export const pointAnchor = (id: PointId): string => `point-${id}`;

const MISMATCH_LABEL: Readonly<Record<IntentMismatchKind, string>> = {
  contradicts: "Contradicts what was asked",
  missing: "Asked for, not done",
  unrequested: "Done, not asked for",
};

/** What every point's actions need. */
export interface PointActions {
  readonly state: PointState;
  readonly saving: boolean;
  /** After publishing, and before the analysis is complete, a point can't be acted on. */
  readonly readOnly: boolean;
  /** The point the list or Next is on. */
  readonly current: boolean;
  /**
   * Comments on the point's lines: `add` saves its text as a draft that posts with the review;
   * otherwise the comment box opens on it first.
   */
  readonly onRaise: (point: Point, add: boolean) => void;
  readonly onState: (id: PointId, state: PointState) => void;
  /**
   * A point a preference says not to flag, folded to one line until the reviewer shows it or has
   * acted on it.
   */
  readonly leftOut: boolean;
  readonly onShow: (id: PointId) => void;
  /** Where a rule saved from the point can apply: its repository, then everywhere. */
  readonly ruleScopes: readonly ScopeOption[];
  /**
   * Saves "Don't flag things like this" as a preference and dismisses the point; answers why it
   * failed, or null.
   */
  readonly onRule: (point: Point, rule: RuleFields) => Promise<string | null>;
}

const FindingIcon = FINDING_STATUS.icon;

/**
 * Under a finding's title, one quiet line: its severity in its color, its type and, when the card
 * isn't under its lines, where they are.
 */
const Meta = ({ point, underLines }: { readonly point: Point; readonly underLines: boolean }) => {
  const { severity, type, lines } = point;
  const items = [
    severity !== null && (
      <span
        key="severity"
        data-slot="severity"
        className={cn("inline-flex items-center gap-1 font-medium", SEVERITY_WORD[severity])}
      >
        <span aria-hidden="true">{SEVERITY_STATUS[severity].glyph}</span>
        <span className="capitalize">{SEVERITY_STATUS[severity].label}</span>
      </span>
    ),
    type !== null && (
      <span key="type" data-slot="finding-type" className="inline-flex items-center gap-1">
        <span aria-hidden="true">{FINDING_TYPE_STATUS[type].glyph}</span>
        {FINDING_TYPE_STATUS[type].label}
      </span>
    ),
    lines !== null && !underLines && (
      <RefChip key="lines">{lineRef(lines.side, lines.startLine, lines.line)}</RefChip>
    ),
  ].filter((item) => item !== false);
  if (items.length === 0) return null;
  return (
    <p
      data-slot="point-meta"
      className="flex flex-wrap items-center gap-x-1.5 text-caption text-muted-foreground"
    >
      {items.map((item, at) => (
        <Fragment key={item.key}>
          {at > 0 && <span aria-hidden="true">·</span>}
          {item}
        </Fragment>
      ))}
    </p>
  );
};

/**
 * A point folded to one line with a way back: dismissed, already in the review or commented, or
 * left out by a preference.
 */
const Folded = ({
  point,
  state,
  current,
  note,
  action,
  className,
  leftOut = false,
  bar,
}: {
  readonly point: Point;
  readonly state: PointState;
  readonly current: boolean;
  readonly note: ReactNode;
  readonly action: ReactNode;
  readonly className?: string;
  readonly leftOut?: boolean;
  /** The bar it hangs from its lines by, as a card under them does: the bar's classes. */
  readonly bar?: string;
}) => (
  <article
    id={pointAnchor(point.id)}
    data-slot="point"
    data-state={state}
    data-left-out={leftOut || undefined}
    data-current={current || undefined}
    aria-label={point.title}
    className={cn(
      "flex scroll-mt-24 flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground",
      className,
      current && RING,
    )}
  >
    {bar !== undefined && <span aria-hidden="true" data-slot="point-bar" className={bar} />}
    <FindingIcon aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="sr-only">{FINDING_STATUS.label}: </span>
    <span
      className={cn("min-w-0 flex-1 basis-40 truncate", state === "dismissed" && "line-through")}
    >
      {point.title}
    </span>
    <span className="max-w-full min-w-0 truncate text-caption">{note}</span>
    {action}
  </article>
);

/** What a guidance mark says before the preference's text or the guideline file's path. */
const guidanceWords = ({ effect, preferenceId }: NonNullable<Point["guidance"]>): string => {
  const mine = preferenceId === null ? "" : " your preference:";
  return effect === "raised" ? `From${mine}` : `Left out by${mine}`;
};

/**
 * The preference or guideline file that shaped a point, as the run had it: its text or its path,
 * a link to the preferences. Model output and the reviewer's own words, so text.
 */
const GuidanceLine = ({
  guidance,
  scopes,
  className,
}: {
  readonly guidance: NonNullable<Point["guidance"]>;
  /** The scopes a rule can be saved to, which name the PR's repository. */
  readonly scopes: readonly ScopeOption[];
  readonly className?: string;
}) => {
  const Icon = guidance.preferenceId === null ? FileTextIcon : SlidersHorizontalIcon;
  return (
    <p
      data-slot="point-guidance"
      data-effect={guidance.effect}
      className={cn("flex items-start gap-1.5 text-caption text-muted-foreground", className)}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">
        {guidanceWords(guidance)}{" "}
        <Link
          to={scopePath(guidance.everywhere ? GLOBAL : repoScopeOf(scopes))}
          className={cn(
            "underline",
            guidance.preferenceId === null && "font-mono text-code-compact",
          )}
        >
          {guidance.label}
        </Link>
      </span>
    </p>
  );
};

/** A point a preference left out, folded where its card would be, with Show. */
const LeftOut = ({
  point,
  guidance,
  state,
  current,
  onShow,
}: {
  readonly point: Point;
  readonly guidance: NonNullable<Point["guidance"]>;
  readonly state: PointState;
  readonly current: boolean;
  readonly onShow: () => void;
}) => (
  <Folded
    point={point}
    state={state}
    current={current}
    leftOut
    note={`${guidanceWords(guidance)} ${guidance.label}`}
    className={FOLDED}
    action={
      <Button variant="ghost" size="xs" aria-label={`Show: ${point.title}`} onClick={onShow}>
        Show
      </Button>
    }
  />
);

/**
 * The card takes the focus once the reviewer shows a left-out point: the Show button that had it
 * went with the folded line.
 */
const useShown = (leftOut: boolean, onShow: (id: PointId) => void, id: PointId) => {
  const card = useRef<HTMLElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (leftOut || !asked.current) return;
    asked.current = false;
    card.current?.focus();
  }, [leftOut]);
  const show = () => {
    asked.current = true;
    onShow(id);
  };
  return { card, show };
};

/**
 * Dismiss, and beside it the menu with the other way to: "Don't flag things like this…", which
 * opens the rule's form on the card.
 */
const Dismiss = ({
  point,
  disabled,
  onDismiss,
  onRule,
}: {
  readonly point: Point;
  readonly disabled: boolean;
  readonly onDismiss: () => void;
  readonly onRule: () => void;
}) => (
  <span className="flex items-center">
    <Button
      variant="ghost"
      size="sm"
      disabled={disabled}
      aria-label={`Dismiss: ${point.title}`}
      className="rounded-r-none"
      onClick={onDismiss}
    >
      <XIcon aria-hidden="true" />
      Dismiss
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            data-slot="dismiss-menu"
            disabled={disabled}
            aria-label={`More ways to dismiss: ${point.title}`}
            className="w-6 rounded-l-none px-0"
          />
        }
      >
        <ChevronDownIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onClick={onRule}>
          <FlagOffIcon aria-hidden="true" />
          Don't flag things like this…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </span>
);

/**
 * A rule drafted from a point, for the reviewer to word: Don't flag, the point's title, and this
 * repository unless they choose everywhere. No model call.
 */
const RuleForm = ({
  point,
  scopes,
  onSave,
  onCancel,
}: {
  readonly point: Point;
  readonly scopes: readonly ScopeOption[];
  readonly onSave: (rule: RuleFields) => Promise<string | null>;
  readonly onCancel: () => void;
}) => {
  const [first] = scopes;
  if (first === undefined) return null;
  return (
    <div data-slot="point-rule" className="flex flex-col gap-2 rounded-md border bg-card p-3">
      <p className="text-caption text-muted-foreground">
        Word it as a rule. It's saved to your preferences, and AI reviews leave out what it
        describes, folded to a line you can open.
      </p>
      <PreferenceForm
        legend={`Don't flag things like: ${point.title}`}
        initial={{ kind: "dont-flag", text: point.title, scope: first.scope }}
        scopes={scopes}
        kindFixed
        submit="Save and dismiss"
        submitting="Saving…"
        focus
        onCancel={onCancel}
        onSubmit={onSave}
      />
    </div>
  );
};

/** The rule's form on a card: whether it's open, and whether a rule was saved from the point. */
const useRule = (point: Point, onRule: PointActions["onRule"]) => {
  const [writing, setWriting] = useState(false);
  const [saved, setSaved] = useState<PreferenceScope | null>(null);
  const save = async (fields: RuleFields): Promise<string | null> => {
    const failed = await onRule(point, fields);
    if (failed === null) {
      setSaved(fields.scope);
      setWriting(false);
    }
    return failed;
  };
  return { writing, setWriting, saved, save };
};

/** What a dismissed point's line says, with where its rule is when one was saved from it. */
const dismissedNote = (savedTo: PreferenceScope | null): ReactNode =>
  savedTo !== null ? (
    <>
      Dismissed, and saved to your{" "}
      <Link to={scopePath(savedTo)} className="underline">
        preferences
      </Link>
    </>
  ) : (
    "Dismissed"
  );

/** What a finding is about, in a word. */
export const TypeChip = ({ type }: { readonly type: FindingType }) => (
  <span data-slot="finding-type" className={cn(CHIP, FINDING_TYPE_STATUS[type].className)}>
    <span aria-hidden="true">{FINDING_TYPE_STATUS[type].glyph}</span>
    {FINDING_TYPE_STATUS[type].label}
  </span>
);

/**
 * How much Claude thinks a finding matters, while it's Claude's. A row that leads with the glyph
 * gives the chip its word alone.
 */
export const SeverityChip = ({
  severity,
  glyph = true,
}: {
  readonly severity: Severity;
  readonly glyph?: boolean;
}) => (
  <span data-slot="severity" className={cn(CHIP, SEVERITY_STATUS[severity].className)}>
    {glyph && <span aria-hidden="true">{SEVERITY_STATUS[severity].glyph}</span>}
    {SEVERITY_STATUS[severity].label}
  </span>
);

/** A point's questions to the model and their answers, and how to ask the next. */
export interface PointConversation {
  readonly exchanges: readonly ShownClarification[];
  /** Asks; answers why it couldn't, or null. */
  readonly onAsk: (question: string) => Promise<string | null>;
  /** The analysis is complete and no run is going: a question can be asked. */
  readonly askable: boolean;
  /** Shown under the card's buttons. */
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
}

/** Where the answer has got to: after its text, or at the end of its last block. */
const CURSOR = "after:animate-pulse after:content-['▍']";
const CURSOR_AFTER_LAST = "[&>:last-child]:after:animate-pulse [&>:last-child]:after:content-['▍']";

/**
 * The answer as written so far, or as stored, or why there's none: the model's words, drawn as a
 * comment's are, but a link stays text. A partial answer parses too, and a code span shows as text
 * until its closing backtick comes.
 */
const Answer = ({ exchange }: { readonly exchange: ShownClarification }) => {
  const answering = exchange.state === "answering";
  const text = (answering ? exchange.written : exchange.answer) ?? "";
  const blocks = useMemo(() => parseBody(text).blocks, [text]);
  if (exchange.state === "failed") {
    return (
      <p className="flex items-start gap-1.5 text-ui text-destructive">
        <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        {exchange.error}
      </p>
    );
  }
  return (
    <div aria-busy={answering}>
      {blocks.length === 0 ? (
        <p className={cn("text-body", answering && CURSOR)} />
      ) : (
        <ThreadBody blocks={blocks} links={false} className={cn(answering && CURSOR_AFTER_LAST)} />
      )}
    </div>
  );
};

/**
 * The questions the reviewer asked the model about a point, each a quote with its answer under it
 * as it's written, and a field for the next. A follow-up carries the point's earlier exchanges;
 * one at a time.
 */
const Conversation = ({
  id,
  point,
  conversation,
  family,
  focus,
  onClose,
}: {
  readonly id: string;
  readonly point: Point;
  readonly conversation: PointConversation;
  readonly family: string;
  /** Opened on purpose with nothing to read yet: the field takes the focus. */
  readonly focus: boolean;
  /** Escape in an empty field. */
  readonly onClose: () => void;
}) => {
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const answering = conversation.exchanges.some((exchange) => exchange.state === "answering");
  useEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const asked = question.trim();
    if (asked === "" || sending || answering) return;
    setSending(true);
    const failed = await conversation.onAsk(asked);
    setSending(false);
    setProblem(failed);
    if (failed === null) setQuestion("");
  };

  return (
    <section
      id={id}
      aria-label={`Questions to ${family}`}
      data-slot="conversation"
      className="flex flex-col gap-3 rounded-md border bg-surface-subtle px-3 py-2.5"
    >
      {conversation.exchanges.length > 0 && (
        <ol className="flex flex-col gap-3" aria-live="polite">
          {conversation.exchanges.map((exchange) => (
            <li
              key={exchange.id}
              className="flex flex-col gap-1.5 border-t pt-3 first:border-t-0 first:pt-0"
            >
              <div
                data-slot="question"
                className="flex flex-col gap-2 border-l-2 border-border pl-3 text-ui break-words text-muted-foreground"
              >
                <span className="sr-only">You asked: </span>
                {/* Paragraphs as an answer's, so exchanges stay the furthest apart. */}
                {exchange.question.split(/\n\s*\n/).map((paragraph, at) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a paragraph's place is its identity.
                  <p key={at} className="whitespace-pre-wrap">
                    {paragraph}
                  </p>
                ))}
              </div>
              <div>
                <span className="text-caption font-medium text-muted-foreground">
                  {family}
                  <span className="sr-only"> answered:</span>
                </span>
                <Answer exchange={exchange} />
              </div>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={(event) => void send(event)} className="flex items-end gap-2">
        <label htmlFor={`${id}-question`} className="sr-only">
          Ask {family} about {point.title}
        </label>
        <Textarea
          ref={field}
          id={`${id}-question`}
          rows={1}
          maxLength={MAX_QUESTION_LENGTH}
          className="max-h-40 min-h-8 flex-1 resize-none overflow-y-auto bg-card py-1 text-ui"
          placeholder={`Ask ${family}`}
          value={question}
          disabled={!conversation.askable}
          onChange={(event) => {
            setQuestion(event.target.value);
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && question === "") {
              onClose();
              return;
            }
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
          aria-describedby={problem === null ? undefined : `${id}-problem`}
        />
        <Button
          type="submit"
          size="sm"
          disabled={!conversation.askable || sending || answering || question.trim() === ""}
        >
          Send
        </Button>
      </form>
      {problem !== null && (
        <p id={`${id}-problem`} role="status" className="text-caption text-destructive">
          {problem}
        </p>
      )}
    </section>
  );
};

/**
 * Ask Claude, which shows and hides the point's conversation under the card's buttons, with how
 * many questions it has.
 */
const AskToggle = ({
  point,
  conversation,
  family,
  controls,
  ref,
  onClick,
}: {
  readonly point: Point;
  readonly conversation: PointConversation;
  readonly family: string;
  readonly controls: string;
  readonly ref: Ref<HTMLButtonElement>;
  readonly onClick: () => void;
}) => {
  const asked = conversation.exchanges.length;
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      data-slot="ask"
      // A conversation can be read while no question can be asked.
      disabled={!conversation.askable && asked === 0}
      aria-expanded={conversation.open}
      aria-controls={conversation.open ? controls : undefined}
      aria-label={`Ask ${family}: ${point.title}${asked === 0 ? "" : `, ${asked} asked`}`}
      onClick={onClick}
    >
      <MessageCircleQuestionIcon aria-hidden="true" />
      Ask {family}
      {asked > 0 && (
        <Badge variant="secondary" className="h-4 min-w-4 px-1 tabular-nums">
          {asked}
        </Badge>
      )}
    </Button>
  );
};

const RING = "shadow-[inset_0_0_0_2px_var(--ring)]";
/** A finding's card, in the code's column. */
const SHELL = "relative max-w-3xl rounded-lg border bg-thread-bg";
/** Going to a card keeps the lines it rests on, above it, in view. */
const SCROLL_UNDER_LINES =
  "scroll-mt-[calc(6rem+var(--lines-above)*var(--text-code--line-height))] -outline-offset-2";
/** A card folded to one line. */
const FOLDED = cn(SHELL, "px-3 py-1.5");
/**
 * Under its lines a card hangs from the bar on their numbers, which is its left edge: square and
 * borderless on that side, with its rounded corners on the other.
 */
const HANGING = "rounded-l-none border-l-0";
/**
 * The edge a card hangs by: up through the 8 px between it and its last line (the fold's padding)
 * and its top border to the line's bar, and over its bottom border.
 */
const HANGING_BAR = "absolute -top-[9px] -bottom-px left-0 w-[3px]";

/**
 * A finding: what looks wrong, as a draft comment under the line it rests on, with its type, its
 * severity and suggested change. Add to review saves it as the reviewer's draft on its lines; Edit opens
 * the comment box on it first; Dismiss folds it. Saying nothing means it's fine.
 */
export const FindingCard = memo(function FindingCard({
  point,
  state,
  saving,
  readOnly,
  current,
  onRaise,
  onState,
  leftOut,
  onShow,
  ruleScopes,
  onRule,
  inReview,
  commented = false,
  removed,
  language,
  linesAbove = 0,
  family = "Claude",
  conversation,
}: PointActions & {
  readonly point: Point;
  /** Its questions to the model; none where it can't be asked about. */
  readonly conversation?: PointConversation;
  /** Who suggests a guardrail, as the bar names the run's model. */
  readonly family?: string;
  /** The lines of code above the card that it rests on, which going to it keeps in view. */
  readonly linesAbove?: number;
  /** A draft on its lines holds it now, so it folds to a line above the draft. */
  readonly inReview: boolean;
  /** The reviewer's thread on its lines holds it now, so it folds to a line above the thread. */
  readonly commented?: boolean;
  /** The lines its suggestion replaces, as the diff shows them. */
  readonly removed: readonly string[] | null;
  readonly language: string | null;
}) {
  const id = useId();
  const { card, show } = useShown(leftOut, onShow, point.id);
  const rule = useRule(point, onRule);
  const ask = useRef<HTMLButtonElement>(null);
  // Opened from Ask with nothing asked yet, so the field takes the focus; a card drawn again doesn't.
  const [asking, setAsking] = useState(false);
  const hanging = linesAbove > 0;
  const tone = POINT_TONE[pointTone(point)].bar;
  if (state === "dismissed") {
    return (
      <Folded
        point={point}
        state={state}
        current={current}
        note={dismissedNote(rule.saved)}
        className={cn(FOLDED, hanging && HANGING)}
        {...(hanging ? { bar: cn(HANGING_BAR, tone) } : {})}
        action={
          <Button
            variant="ghost"
            size="xs"
            disabled={readOnly}
            onClick={() => onState(point.id, "open")}
          >
            Undo
          </Button>
        }
      />
    );
  }
  if (state === "raised" && (inReview || commented)) {
    return (
      <Folded
        point={point}
        state={state}
        current={current}
        note={inReview ? "In your review, below" : "Commented, below"}
        className={cn("relative max-w-3xl pr-1", hanging ? "pl-5" : "pl-1")}
        {...(hanging ? { bar: cn("absolute -top-2 bottom-0 left-0 w-[3px]", tone) } : {})}
        action={<span aria-hidden="true">✓</span>}
      />
    );
  }
  if (leftOut && point.guidance !== undefined) {
    return (
      <LeftOut
        point={point}
        guidance={point.guidance}
        state={state}
        current={current}
        onShow={show}
      />
    );
  }
  const disabled = readOnly || saving;
  return (
    <article
      ref={card}
      id={pointAnchor(point.id)}
      data-slot="point"
      data-state={state}
      data-current={current || undefined}
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      style={cssVars({ "--lines-above": linesAbove })}
      className={cn(
        SHELL,
        SCROLL_UNDER_LINES,
        "flex flex-col gap-2 py-2.5 pr-4 pl-5",
        hanging && HANGING,
        current && RING,
      )}
    >
      {/* Away from its lines, inside the card's left edge. */}
      <span
        aria-hidden="true"
        data-slot="point-bar"
        className={cn(
          hanging ? HANGING_BAR : "absolute top-2 bottom-2 left-1.5 w-[3px] rounded-full",
          tone,
        )}
      />
      <header className="flex flex-col gap-0.5">
        <span className="sr-only">{FINDING_STATUS.label}</span>
        <h3 id={`${id}-title`} className="text-body font-semibold">
          {point.title}
        </h3>
        <Meta point={point} underLines={linesAbove > 0} />
      </header>
      {point.explanation !== "" && (
        <ThreadBody blocks={parseBody(point.explanation).blocks} suggestion={() => null} />
      )}
      {point.mismatch !== null && (
        <p className="text-caption text-muted-foreground">
          <span className="font-medium text-foreground">
            {MISMATCH_LABEL[point.mismatch.kind]}:
          </span>{" "}
          {point.mismatch.description}
        </p>
      )}
      {point.guidance !== undefined && (
        <GuidanceLine guidance={point.guidance} scopes={ruleScopes} />
      )}
      {point.history !== undefined && <CitedLines commits={point.history} />}
      {point.guardrail !== undefined && (
        <GuardrailLine guardrail={point.guardrail} family={family} />
      )}
      {point.suggestion !== null && (
        <SuggestionDiff
          title="Suggested change"
          removed={removed}
          added={point.suggestion}
          language={language}
        />
      )}
      {rule.writing ? (
        <RuleForm
          point={point}
          scopes={ruleScopes}
          onSave={rule.save}
          onCancel={() => {
            rule.setWriting(false);
            card.current?.focus();
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {conversation !== undefined && (
            <AskToggle
              ref={ask}
              point={point}
              conversation={conversation}
              family={family}
              controls={`${id}-conversation`}
              onClick={() => {
                setAsking(!conversation.open && conversation.exchanges.length === 0);
                conversation.onOpen(!conversation.open);
              }}
            />
          )}
          <Dismiss
            point={point}
            disabled={disabled}
            onDismiss={() => onState(point.id, "dismissed")}
            onRule={() => rule.setWriting(true)}
          />
          {point.lines !== null && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                aria-label={`Edit: ${point.title}`}
                onClick={() => onRaise(point, false)}
              >
                <PencilIcon aria-hidden="true" />
                Edit
              </Button>
              <Button
                size="sm"
                disabled={disabled}
                aria-label={`Add to review: ${point.title}`}
                onClick={() => onRaise(point, true)}
              >
                Add to review
              </Button>
            </>
          )}
        </div>
      )}
      {conversation?.open === true && (
        <Conversation
          id={`${id}-conversation`}
          point={point}
          conversation={conversation}
          family={family}
          focus={asking}
          onClose={() => {
            setAsking(false);
            conversation.onOpen(false);
            (ask.current ?? card.current)?.focus();
          }}
        />
      )}
    </article>
  );
});

/** On another hunk a point rests on: one line back to it. */
export const PointMention = ({
  point,
  onGo,
}: {
  readonly point: Point;
  readonly onGo: (id: PointId) => void;
}) => (
  <p data-slot="point-mention" className="flex items-center gap-1.5 text-muted-foreground">
    <FindingIcon aria-hidden="true" className="size-3.5 shrink-0" />
    {FINDING_STATUS.label}:{" "}
    <button
      type="button"
      className="min-h-6 rounded-sm text-left whitespace-pre-line text-primary underline-offset-2 hover:underline"
      onClick={() => onGo(point.id)}
    >
      {point.title}
    </button>
  </p>
);

/**
 * Where point cards unfold when they land: in height from nothing, under the lines they rest on
 * (globals.css). `fresh` cards take no room while the page finds which are in view; `at` is an
 * in-view card's place in the code's order, and only those unfold.
 */
export const PointFold = ({
  pointId,
  fresh,
  at,
  row = false,
  className,
  bodyClassName,
  children,
}: {
  /** The first point in the fold, which the page measures it by. */
  readonly pointId: PointId;
  readonly fresh: boolean;
  readonly at: number | undefined;
  /** A row of a part's lines, under the line it follows. */
  readonly row?: boolean;
  readonly className?: string;
  readonly bodyClassName?: string;
  readonly children: ReactNode;
}) => (
  <div
    role={row ? "row" : undefined}
    data-slot="point-fold"
    data-point-id={pointId}
    data-fresh={fresh || undefined}
    data-unfold={at === undefined ? undefined : true}
    style={at === undefined ? undefined : cssVars({ "--landing-i": at })}
    className={className}
  >
    <div role={row ? "cell" : undefined}>
      <div className={bodyClassName}>{children}</div>
    </div>
  </div>
);
