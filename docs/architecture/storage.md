# Storage

SQLite at `~/.megareviewer/db.sqlite`:

| Table | Holds |
|---|---|
| `analyses` | host, repo, PR number, head SHA, pipeline version, status, result JSON |
| `point_reviews` | analysis, point ID, state (open / raised / dismissed), updated time |
| `clarifications` | ID, analysis, point ID, order, question, answer, state (answering / answered / failed), error, asked and ended times, the model call and its usage as JSON |
| `fix_checks` | analysis, the last review's head, thread ID, state (checking / done / failed), verdict, reason, the lines it rests on as JSON, error, started and ended times, the model call and its usage as JSON (see [Re-review](re-review.md#the-fix-check)) |
| `published_comments` | analysis, publication number, comment key (a line or the summary; a decision on old ones), host comment ID, published time |
| `publications` | analysis, number, the ID the page chose for it, review URL, published time |
| `file_contents` | host, repo, commit SHA, path, content (or none, when the file isn't at that commit), fetched time |
| `thread_posts` | analysis, kind (a reply or a comment posted now), posted time |
| `preferences` | ID, kind (look-for / dont-flag), text, scope (a repository, or none for everywhere), source (written / learned / imported), enabled, created and updated times |
| `preference_proposals` | ID, kind, text, scope, source (learned / imported), evidence lines, status (pending / accepted / rejected), created time |
| `review_signals` | what made it (its key), kind (dismissed / raised / comment), time, PR, the point's kind, title, text, file |
| `guideline_switches` | host, owner, repo, path of a guideline file or any other file of the harness, enabled |
| `last_model_option` | the model option the last model call used, and when |
| `known_checkouts` | host, owner, repo, folder it was read from, last read time |
| `harnesses` | host, owner, repo, commit SHA, loaded time, the limit that cut it, the files skipped with why, the paths that weren't there |
| `harness_files` | a harness's files in order: path, blob hash, bytes, lines, how it was found, the first file that links it, headings, its links to the others |
| `harness_blobs` | host, owner, repo, blob hash, content, last used time |
| `past_changes` | host, owner, repo, commit SHA, when the base branch took it, PR number, subject (see [Line history](line-history.md#whats-kept)) |
| `past_change_tickets` | a past change's ticket keys, in order |
| `ticket_summaries` | Jira site, key, summary and type, or Jira's refusal, fetched time |
| `line_history_reads` | analysis, read / cut / none, why there was none, the checkout and base commit, git's and Jira's time and calls |
| `line_origins` | analysis, hunk ID, old lines, the commit that last wrote them |
| `hunk_changes` | analysis, hunk ID, position, the commit: a hunk's recent past changes, newest first |
| `feature_flags` | name, enabled, updated time: only flags the reviewer switched (see [Feature flags](line-history.md#feature-flags)) |

The pipeline version changes whenever prompts or schemas change, which invalidates cached analyses.

megareviewer's copies of repositories are beside the database, in `~/.megareviewer/repos` (see [megareviewer's own copy](local-checkout.md#megareviewers-own-copy)).

Each model call's **transcript** is a text file beside the database too, in `~/.megareviewer/transcripts/<analysis ID>/<pass>-<attempt>-<start in ms>.txt`, which only the reviewer's account can read. The call's record names it (`ModelCall.transcript`), and an analysis's folder is removed at startup once nothing has been written to it for 30 days. Beside them, `input.json` is the input the analysis's last model run gave its passes, with whether it asked for the tour and had the reader, which a question about a point sends again (see [Model passes](model-passes.md#questions-about-a-point)); it's parsed when read, and one that doesn't parse is no input. Files, not the database: a pass's transcript holds the whole PR, so a run's five calls are megabytes, which the page would load with every analysis in its result JSON; and a file is served to the browser as it is, and opens in any editor. A table read by its own route was the alternative, for the same bytes in a database the reviewer can't open. They hold the PR's code and the harness's files, as the database does, and never leave the machine.

`clarifications` is a table of its own, not part of the analysis, whose JSON is written whole on every save, 1.7 MB on graal #15134; a new run and Remove AI review clear an analysis's rows, as they do its point reviews.

`fix_checks` is apart from the analysis too, for the same reason. A row is keyed by the last review's head as well as the thread, since a new review moves the last review: the checks of the old one stay, and aren't shown. A new run of the AI review leaves them: the check reads the PR and the threads, not the run. At startup a row still checking is failed, as a clarification left answering.

`past_changes`, `past_change_tickets` and `ticket_summaries` don't reference `analyses` either: a past change is the repository's and a ticket Jira's, for every PR on that code. The other three history tables are an analysis's and go with it.

The four preference tables don't reference `analyses`: a preference is for every pull request, and a signal outlives its analysis. Nor does `known_checkouts`: a folder is the repository's, for any pull request. Nor do the harness's: a harness is for every pull request on its base commit.

`file_contents` keeps every file fetched from a host. A file at a commit never changes, so an analysis that failed partway, or another analysis of the same commits, doesn't fetch it again. Rows older than 30 days are dropped when megareviewer starts. A file over 1 MB isn't kept, because the analysis doesn't use it.

