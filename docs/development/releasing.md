# Releasing

[← Development](README.md)

Use the [release checklist](../../RELEASING.md) to prepare a candidate. The [direct release decision](../adr/0016-direct-firefox-release.md) explains why Firefox ships first.

## Releasing a version

1. Prepare Firefox 2.0 and the matching Chrome package on `release/2.0`. Apply launch fixes there and bring them back to `dev`. Keep the [YouTube queue changes](add-to-queue.md) on `dev` for the follow-up. Before the first bump, verify development signing under its own ID and check the effective workflows on `main` with submission disabled.
2. Set the stable version in `package.json` and write `store/release-notes/{version}.md`. For a patch, add the reviewer summary in `store/notes/hotfix/{version}.md`. Run the build-only rehearsal on this commit. Check the source rebuild and strict metadata, including private reviewer access.
3. Verify both packages and record the results. Only the redacted signed-in record belongs in the release tree. Hold the merge for every missing or failed [launch check](../../.scratch/feature-health/issues/16-launch-checks.md).
4. Confirm the store and draft state. Set `PUBLISH_AMO=true` and `PUBLISH_CWS=false` for submission. Merge into `main` with a merge commit. The first public version must be 2.0.0. Later releases require a new version above the highest verified stable tag.
5. Verify the draft files against the rehearsed packages. Submit Chrome manually during Firefox review with publication held. Verify the listed Firefox update before publishing the draft. Follow the [Chrome publication checks](../../.scratch/feature-health/issues/16-launch-checks.md#before-chrome-publication).

## Signed-in evidence

Record the [signed-in checks](../../.scratch/rebuild/spec/07-quality.md#756-the-signed-in-live-check-and-the-live-check-build) in `store/live-checks/{version}.json`. Keep raw results local. The [validator](../../scripts/check-live-record.ts) requires exactly these fields.

| Field | Value |
| --- | --- |
| `version` | Extension version as a string |
| `commit` | Full lowercase commit ID of the tested candidate. Commit the record afterward without changing anything else in the release tree. |
| `scope`, `affected` | Use `"full"` and `[]`. A patch that fixes specific YouTube jobs can use `"hotfix"` with the affected job names. |
| `chrome`, `firefox` | Each has a numeric browser `version` string, UTC `date` in ISO format with milliseconds and a `checks` object. |

Each check maps its name to `"pass"` or `"fail"`. List the full set with `bun -e 'import {requiredChecks} from "./scripts/check-live-record.ts"; console.log(requiredChecks([]).join("\n"))'`. A scoped run uses the same function with the affected jobs. Every required check must pass in both browsers within seven days. Check the committed result with `bun scripts/check-live-record.ts 2.0.0 major`, substituting the candidate version and kind.

### Run the signed-in check

The live check is a separate extension that uses Perchling's own code for every YouTube job. A person runs it once in Chrome and once in Firefox with a test account. It creates private playlists whose names start with "Perchling live check" and deletes them at the end. It also changes the like and library state of one song and restores both. It adds videos to YouTube's temporary play queue, which ends with the page. The watch history gains a few entries.

1. Check out the candidate commit with the release version already in `package.json` and no uncommitted changes. Run `bun install --frozen-lockfile` and `bun run build:livecheck`.
2. Load the build.
   - Chrome: open `chrome://extensions`, switch on **Developer mode**, press **Load unpacked** and choose `.output/chrome-mv3-livecheck`.
   - Firefox: open `about:debugging#/runtime/this-firefox`, press **Load Temporary Add-on** and choose `.output/firefox-mv3-livecheck/manifest.json`.
3. Turn off Perchling and any other extension that changes YouTube. Sign in to the test account on both YouTube and YouTube Music, in a normal window.
4. Press the **Perchling live check** toolbar button. Compare the version and commit on the page with the candidate.
5. Press **Check YouTube**. The check opens its own window. Return to the page, read the account name and handle and press **This is my test account** only if they're the right ones. Keep the check's window visible and leave it alone until the page shows the results. An ad can hold a check for up to two minutes.
6. Do the same with **Check YouTube Music**. Finish both sites in one browser before you start the other. Two runs at once can restore the song to the wrong state and still pass.
7. Press **Export Chrome results** or **Export Firefox results**. The button works only after every check on both sites has passed.
8. With both files, run `bun scripts/merge-live-record.ts <chrome file> <firefox file>` on the same checkout. It writes `store/live-checks/{version}.json`.
9. Run `bun scripts/check-live-record.ts 2.0.0 major` with the candidate's version and kind. Commit the record on its own.

If the cleanup fails, the page says what is left. Press **Finish cleanup** after fixing the cause, such as a changed account. Keep Firefox open until then, because closing it removes the temporary add-on and its list of leftovers. If that happens, delete every playlist whose name starts with "Perchling live check" by hand. Remove the live check from both browsers when the record is committed.

The run can't check how Perchling starts a play queue from a watch page, because Perchling does that only when nobody is signed in. The run starts that queue with the same YouTube command and checks reading it, adding to it and Undo.

## Local Windows record

Extract the build-only rehearsal artifact into an empty directory such as `dist`. On the candidate checkout, run `bun scripts/check-recovery.ts --candidate dist --template > ../recovery.json`. Use a new file outside the repository for each candidate. The command checks the commit and version, verifies both store ZIPs against `SHA256SUMS` and fills in the commit and hashes. Enter the numeric Windows and browser versions. Keep supporting evidence for each [scheduled observation](../../.scratch/feature-health/issues/13-windows-verification.md) locally, separate from the signed-in record.

For each native cycle, set `ready` only when the independent readiness signal is clear. Enter elapsed milliseconds for the button and key and the number of responses to each fresh input. Record whether rescue was necessary and whether any unsafe effect occurred. The forced popup case starts at popup opening. The planned opening itself counts as no rescue. Use `null` for unknown observations.

Record `pass`, `fail`, `inconclusive` or `not run`. Append a repeat under the same case ID. Never replace a failed result. Before submission, run `bun scripts/check-recovery.ts --candidate dist < ../recovery.json` against the same artifact. A hold lists the missing cases. A failure requires a replacement build. Omitting `--candidate` checks only the record. Neither command observes Windows or proves a browser test ran. They don't cover the [signed-in spot check](../../.scratch/feature-health/issues/13-windows-verification.md#signed-in-spot-check), so record and check those eight cycles separately.

## The site and existing updates

Run `bun scripts/build-site.ts --out _site --offline` with an empty output directory to preview the site. [Pages](../../.github/workflows/pages.yml) publishes the reviewed site from `main`. Its links stay on the existing listing while a draft is under review.

Set `PRIVACY_EFFECTIVE_DATE` to the verified date in `YYYY-MM-DD` format. Confirm coverage of existing installations and the first distribution before deployment. Test the original [privacy URL](https://alioun.github.io/yt-playlist-tools/privacy/) from an installed build.

Set `LEGACY_UPDATE_FEED` to `none` only after proving no installation depends on that address. Otherwise preserve the verified manifest at `site/beta/updates.json` and set the variable to its lowercase SHA-256. Verify a higher signed update with the same ID from the exact original URL before approving a replacement. A release upload never changes this feed.

## Retrying and holding

Retain `candidate.txt`, `SHA256SUMS`, both store ZIPs, the sources, manifests, notes and private metadata. Keep `amo-metadata.json` out of the public downloads. Inspect the existing tag, draft, files, store version, sources and signing channel before retrying an interrupted run. Verify hashes against the original candidate. Retry only missing steps with the same files. Hold on any unknown or conflicting result. A new run can skip an existing tag.

With the original artifacts in `dist/`, run `bun scripts/release-firefox.ts inspect` under the protected release environment. Supply `VERSION`, `AMO_GUID`, `AMO_SLUG` and the AMO credentials through that environment. A missing version after an interrupted upload needs investigation. If review is pending, rerun `verify-amo` after approval. Verify the signed package and the actual installed update before releasing downloads.

## Hotfixes

Cut `hotfix/X.Y.Z` from the last release tag, bump the patch version, and open its PR against `main`. Merging it releases. Then merge `main` back into `dev`.

## GitHub setup

Once, in the repository settings:

- **Environments** for listed and development signing. Require review for `amo`.
  - `amo`: the secrets `FIREFOX_JWT_ISSUER` and `FIREFOX_JWT_SECRET`, from addons.mozilla.org › Tools › Manage API Keys. The add-on's GUID and slug are in the workflow.
  - `amo-dev`: the same two secrets, for [signed Firefox dev builds](testing-and-ci.md#installing-a-dev-build). No required reviewer, so every push to `dev` signs unattended. Under **Deployment branches**, allow only `dev`, so no other branch can read the key.
- **Repository variables**
  - Keep `PUBLISH_AMO` disabled during rehearsal. Keep `PUBLISH_CWS=false` throughout launch and patches.
  - Set `SIGN_ISOLATED_DEV_BUILDS=true` only after verifying the separate development ID and signing setup.
- **A ruleset on `main`:** pull requests required, with at least one approval, review from Code Owners ([`.github/CODEOWNERS`](../../.github/CODEOWNERS)), approval of the most recent push, and stale approvals dismissed. The CI checks `build` and `g28-proof` are required, force pushes are blocked, and the bypass list holds only **Repository admin**. GitHub doesn't let a pull request's author approve it. The reviewer test account's setup below checks this.

### The reviewer test account

AMO's full and hotfix reviewer notes carry `{email}`, `{password}`, `{code1}` and `{code2}` (REL-STORE-21, REL-STORE-25). Under decision G28, two jobs in `release.yml` fill them from the secret `AMO_REVIEWER_LOGIN`. `check-reviewer-login` checks it before `submit-amo` sends anything, and `fill-reviewer-notes` puts it into the version's notes once AMO has the version. Both run only for stable releases, in the `amo-reviewer` environment, which no other job uses. [The design](../../.audit/2.0-build/ci-reviewer-credentials-design.md) explains how the login stays out of logs and files. A release stops at `check-reviewer-login` until this setup is complete.

Set it up in this order. Store nothing until every check in steps 2 and 3 prints `true`.

1. Under **Settings › Environments**, create `amo-reviewer`:
   - you as required reviewer, self-review allowed
   - under **Deployment branches and tags**, **Selected branches and tags** with the one rule `main`, a branch
   - **Allow administrators to bypass configured protection rules** turned off.
2. Check that only `main` can deploy to `amo-reviewer`, that you review it, that no administrator can skip your review, and that no repository variable stands in for the environment's digests, which `vars.` would read if the environment lacked them. GitHub reads variable names in any case. Each command prints `true` or `false`, and the last one line per page of variables:

   ```sh
   gh api repos/Alioun/yt-playlist-tools/environments/amo-reviewer --jq '.can_admins_bypass == false and .deployment_branch_policy == {"protected_branches": false, "custom_branch_policies": true} and [.protection_rules[] | select(.type == "required_reviewers") | .reviewers[].reviewer.login] == ["Alioun"]'
   gh api repos/Alioun/yt-playlist-tools/environments/amo-reviewer/deployment-branch-policies --jq '[.branch_policies[] | {name, type}] == [{"name": "main", "type": "branch"}]'
   gh api repos/Alioun/yt-playlist-tools/actions/variables --jq 'all(.variables[]; (.name | ascii_upcase) as $name | $name != "REVIEWER_NOTES_SHA256" and $name != "BUN_SHA256")' --paginate
   ```

3. Set up the `main` ruleset so that nothing reaches `main` without your review of its last push. Under **Settings › Rules › Rulesets**, its **Require a pull request before merging** needs at least one approval, **Dismiss stale pull request approvals when new commits are pushed**, **Require review from Code Owners** and **Require approval of the most recent reviewable push**. Its **Require status checks to pass** lists CI's `g28-proof` check, the job that runs the G28 tests. `release.yml` and `pages.yml` have `build` jobs too, so a check named `build` could come from either. Its bypass list holds **Repository admin**, which here is you alone, or nothing: no GitHub App, deploy key or other role. Without last-push approval, a commit pushed after your approval would merge without your review, and an agent could merge it. Then check it. The first command prints `true` or `false`, and the loop prints one such line for each ruleset on `main`, `false` for one `gh` can't read, or a single `false` when it finds none. It runs the same in zsh and bash:

   ```sh
   gh api repos/Alioun/yt-playlist-tools/rules/branches/main --jq 'any(.[]; .type == "pull_request" and .parameters.required_approving_review_count >= 1 and .parameters.dismiss_stale_reviews_on_push == true and .parameters.require_code_owner_review == true and .parameters.require_last_push_approval == true) and any(.[]; .type == "required_status_checks" and any(.parameters.required_status_checks[]; .context == "g28-proof"))'
   ids=$(gh api repos/Alioun/yt-playlist-tools/rules/branches/main --jq '[.[].ruleset_id] | unique | .[]')
   [ -n "$ids" ] || echo false
   printf '%s\n' "$ids" | while read -r id; do
     [ -n "$id" ] || continue
     gh api "repos/Alioun/yt-playlist-tools/rulesets/$id" --jq '.enforcement == "active" and (.bypass_actors | type == "array") and all(.bypass_actors[]; .actor_type == "RepositoryRole" and .actor_id == 5)' || echo false
   done
   ```

4. Store the variable `REVIEWER_NOTES_SHA256`, the SHA-256 of `scripts/amo-reviewer-notes.ts` at the commit you approved. The jobs run the script only at this digest, so a changed script waits for your approval again. The digest isn't secret:

   ```sh
   (set -euo pipefail
    digest=$(git show <approved commit>:scripts/amo-reviewer-notes.ts | shasum -a 256 | cut -d ' ' -f 1)
    gh variable set REVIEWER_NOTES_SHA256 --env amo-reviewer --repo Alioun/yt-playlist-tools --body "$digest")
   ```

   A failed `git show` stops it before `gh` starts. Without `pipefail`, `shasum` would hash the empty output, and the variable would hold the digest of nothing.
5. Optionally, store the variable `BUN_SHA256`, the SHA-256 of the `bun` binary that `oven-sh/setup-bun` installs for Bun 1.4.5 on `ubuntu-24.04`, the reviewer jobs' image. The jobs then run only that binary, and refuse to start if it differs. Take it from the release's `bun-linux-x64.zip`, after checking the zip against the release's signed `SHASUMS256.txt.asc`: `unzip -p bun-linux-x64.zip bun-linux-x64/bun | shasum -a 256`. Without it, the jobs skip that check.
6. Store the secrets `FIREFOX_JWT_ISSUER` and `FIREFOX_JWT_SECRET`, the same values as in `amo`.
7. Store `AMO_REVIEWER_LOGIN`, as below.

`AMO_REVIEWER_LOGIN` is four lines, in this order, with nothing else:

1. the reviewer account's e-mail address
2. its password, with no leading or trailing space
3. one unused backup code, 8 digits, as `12345678` or `1234 5678`
4. a second, different unused backup code

Store it without echoing any of it. One way is to paste the four lines into **Settings › Environments › amo-reviewer › Add environment secret**. The other is from 1Password:

```sh
(set -euo pipefail
 login=$(op read "op://<vault>/<item>/username" &&
   op read "op://<vault>/<item>/password" &&
   op read "op://<vault>/<item>/<backup code field 1>" &&
   op read "op://<vault>/<item>/<backup code field 2>")
 printf '%s\n' "$login" | gh secret set AMO_REVIEWER_LOGIN --env amo-reviewer --repo Alioun/yt-playlist-tools) >/dev/null 2>&1 && echo set || echo failed
```

`op read` ends each value with a newline, so `login` holds four lines. All four reads finish before `gh` starts, so a failed read stores nothing and the command prints `failed`. A pipe straight from the reads into `gh secret set` would store whatever lines arrived before the failure. After a submission whose codes were used, the same command stores two fresh codes (REL-CHK-24). `gh secret list --env amo-reviewer` shows only names and dates. `check-reviewer-login` checks the format before anything is submitted, and prints only a fixed line.

Each stable release then asks you to approve `amo-reviewer` twice: for the check before `submit-amo`, and for the fill after it. Betas ask for neither.
