import { z } from "zod";
import { HttpUrl, Sha } from "../../domain/review/index.ts";

// Only the fields the adapter reads. Zod drops the rest.

/** Bitbucket's timestamps carry an offset and microseconds; the domain wants UTC with a Z. */
const BitbucketTimestamp = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

/** The PR object abbreviates commit hashes to 12 characters. */
const ShortHash = z.string().regex(/^[0-9a-f]{7,40}$/);

export const BitbucketAccount = z.object({
  uuid: z.string().min(1),
  display_name: z.string(),
  /** What a mention in a comment names, as `@{account_id}`. */
  account_id: z.string().optional(),
});
export type BitbucketAccount = z.infer<typeof BitbucketAccount>;

const Branch = z.object({ name: z.string().min(1) });
/** null when the source branch or fork was deleted. */
const CommitRef = z.object({ hash: ShortHash }).nullable();

export const BitbucketPullRequest = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  description: z.string().nullish(),
  summary: z.object({ raw: z.string().nullish() }).nullish(),
  /** Missing for some deleted accounts. */
  author: BitbucketAccount.nullish(),
  source: z.object({ branch: Branch, commit: CommitRef }),
  destination: z.object({
    branch: Branch,
    commit: CommitRef,
    repository: z.object({ full_name: z.string().regex(/^[^/]+\/[^/]+$/) }),
  }),
  links: z.object({ html: z.object({ href: HttpUrl }) }),
  created_on: BitbucketTimestamp,
  updated_on: BitbucketTimestamp,
});
export type BitbucketPullRequest = z.infer<typeof BitbucketPullRequest>;

/** A PR with its state: OPEN, MERGED, DECLINED or SUPERSEDED. */
export const BitbucketPullRequestWithState = BitbucketPullRequest.extend({ state: z.string() });

export const BitbucketCommit = z.object({
  hash: Sha,
  message: z.string(),
  author: z.object({
    /** The git author, "Name <email>". */
    raw: z.string().optional(),
    /** The Bitbucket account the commit's email belongs to, if any. */
    user: BitbucketAccount.optional(),
  }),
});
export type BitbucketCommit = z.infer<typeof BitbucketCommit>;

/** Someone's act on a PR, as its activity lists it. */
const BitbucketAct = z.object({ date: BitbucketTimestamp, user: BitbucketAccount.nullish() });

/**
 * One entry of a PR's activity: a push or another change to the PR, with the source commit it
 * had then, or an approval, a request for changes or a comment. Other kinds are left out.
 */
export const BitbucketActivity = z.object({
  update: z
    .object({
      date: BitbucketTimestamp,
      source: z.object({
        commit: CommitRef.optional(),
        /** A fork's, when the PR comes from one. */
        repository: z.object({ full_name: z.string().min(1) }).nullish(),
      }),
    })
    .optional(),
  approval: BitbucketAct.optional(),
  changes_requested: BitbucketAct.optional(),
  comment: z
    .object({ created_on: BitbucketTimestamp, user: BitbucketAccount.nullish() })
    .optional(),
});
export type BitbucketActivity = z.infer<typeof BitbucketActivity>;

/** A commit with its date, for when a PR's activity can't be read. */
export const BitbucketDatedCommit = z.object({ hash: Sha, date: BitbucketTimestamp });

/** Who took part in a PR, and when they last acted, for when its activity can't be read. */
export const BitbucketParticipation = z.object({
  participants: z.array(
    z.object({
      user: BitbucketAccount.nullish(),
      participated_on: BitbucketTimestamp.nullish(),
    }),
  ),
});

/** A commit lookup or the merge base: both return a commit with its full hash. */
export const BitbucketCommitHash = z.object({ hash: Sha });

/** The caller's permission on a repository. Only who the caller is gets read. */
export const BitbucketRepositoryPermission = z.object({ user: BitbucketAccount });

export const BitbucketRepository = z.object({ slug: z.string().min(1) });

export const BitbucketComment = z.object({ id: z.number().int() });

/** What approving or requesting changes returns. Nothing in it is read. */
export const BitbucketParticipant = z.object({});

/** One page of a paginated list. `next` is absent on the last page. */
export const BitbucketPage = <T extends z.ZodType>(item: T) =>
  z.object({ values: z.array(item), next: z.string().optional() });

/** The JSON body of most 4xx and 5xx responses. Some, like a missing PR's 404, are plain text. */
export const BitbucketErrorBody = z.object({
  error: z.object({
    message: z.string(),
    detail: z.unknown().optional(),
  }),
});

/** The `detail` of a 403 for a token that lacks scopes. */
export const MissingScopesDetail = z.object({ required: z.array(z.string()) });

/** A comment on a PR: one with `inline` starts a thread on code, one with `parent` replies. */
export const BitbucketThreadComment = z.object({
  id: z.number().int().positive(),
  content: z.object({ raw: z.string().nullish() }),
  /** Missing for some deleted accounts. */
  user: BitbucketAccount.nullish(),
  created_on: BitbucketTimestamp,
  deleted: z.boolean().optional(),
  parent: z.object({ id: z.number().int().positive() }).optional(),
  inline: z
    .object({
      path: z.string().min(1),
      /** The old file's line, for a comment on a deleted line. */
      from: z.number().int().positive().nullish(),
      /** The new file's line. */
      to: z.number().int().positive().nullish(),
      start_from: z.number().int().positive().nullish(),
      start_to: z.number().int().positive().nullish(),
      outdated: z.boolean().optional(),
    })
    .optional(),
  /** Set once the thread is resolved. */
  resolution: z
    .object({ user: BitbucketAccount.nullish(), created_on: BitbucketTimestamp.optional() })
    .nullish(),
});
export type BitbucketThreadComment = z.infer<typeof BitbucketThreadComment>;

/** A PR in a list asked for who's on it, which says whether the user reviewed it. */
export const BitbucketListedPullRequest = z.object({
  id: z.number().int().positive(),
  updated_on: BitbucketTimestamp,
  participants: z
    .array(
      z.object({
        /** Missing for some deleted accounts. */
        user: z.object({ uuid: z.string() }).nullish(),
        /** When they last approved, asked for changes or commented; null when they did none. */
        participated_on: z.string().nullish(),
      }),
    )
    .nullish(),
});
export type BitbucketListedPullRequest = z.infer<typeof BitbucketListedPullRequest>;

/** Someone on a PR: a reviewer, or a participant by having commented. */
const BitbucketPullRequestParticipant = z.object({
  /** Missing for some deleted accounts. */
  user: BitbucketAccount.nullish(),
  role: z.string(),
  approved: z.boolean(),
  /** "approved", "changes_requested", or null. */
  state: z.string().nullish(),
});

/** A PR's state and who's on it, for its status. */
export const BitbucketPullRequestStatus = z.object({
  /** OPEN, MERGED, DECLINED or SUPERSEDED. */
  state: z.string(),
  /** Missing on workspaces from before drafts. */
  draft: z.boolean().optional(),
  author: BitbucketAccount.nullish(),
  participants: z.array(BitbucketPullRequestParticipant),
});
export type BitbucketPullRequestStatus = z.infer<typeof BitbucketPullRequestStatus>;

/** One build status on a commit, as CI reports it. */
export const BitbucketBuildStatus = z.object({
  key: z.string().min(1),
  name: z.string().nullish(),
  /** SUCCESSFUL, FAILED, INPROGRESS or STOPPED. */
  state: z.string(),
  url: z.string().nullish(),
});
export type BitbucketBuildStatus = z.infer<typeof BitbucketBuildStatus>;

const DiffstatPath = z.object({ path: z.string().min(1) }).nullish();

/** A file that differs between two commits: both its paths, one for an added or removed file. */
export const BitbucketDiffstat = z.object({ old: DiffstatPath, new: DiffstatPath });
export type BitbucketDiffstat = z.infer<typeof BitbucketDiffstat>;
