#!/usr/bin/env bash
# Usage: commit-signed.sh <branch> <message> [<expected-tip>]
# Commits the staged changes on top of HEAD and moves <branch> to it. The commit is created
# through the GitHub API (not git push) so GitHub signs it as the token's bot. Rulesets may
# forbid force-pushes, so when <branch> holds commits HEAD lacks, the commit also takes the
# branch tip as a parent (merging HEAD into the branch) and the branch only moves forward.
# With <expected-tip> (empty = branch must not exist), refuses to update a branch that moved.
set -euo pipefail

branch=$1
message=$2
repo=${GITHUB_REPOSITORY:?}
base=$(git rev-parse HEAD)

entries=()
while IFS= read -r -d '' path; do
  info=$(git ls-files -s -- "$path")
  if [ -z "$info" ]; then
    entries+=("$(jq -nc --arg p "$path" '{path: $p, mode: "100644", type: "blob", sha: null}')")
    continue
  fi
  read -r mode blob _ <<<"$info"
  sha=$(git cat-file blob "$blob" | base64 -w0 | jq -Rc '{content: ., encoding: "base64"}' |
    gh api "repos/$repo/git/blobs" --input - --jq .sha)
  entries+=("$(jq -nc --arg p "$path" --arg m "$mode" --arg s "$sha" '{path: $p, mode: $m, type: "blob", sha: $s}')")
done < <(git diff --cached --name-only --no-renames -z)

tree=$(printf '%s\n' "${entries[@]}" | jq -sc --arg base "$(git rev-parse 'HEAD^{tree}')" '{base_tree: $base, tree: .}' |
  gh api "repos/$repo/git/trees" --input - --jq .sha)

current=$(gh api "repos/$repo/git/ref/heads/$branch" --jq .object.sha 2>/dev/null) || current=""
if [ -n "${3+x}" ] && [ "$current" != "$3" ]; then
  echo "::error::$branch is at ${current:-<missing>}, expected ${3:-<missing>}; not overwriting it"
  exit 1
fi
parents=("$base")
if [ -n "$current" ]; then
  # "ahead" or "identical": the branch is already part of HEAD, so a single parent fast-forwards it.
  case $(gh api "repos/$repo/compare/$current...$base" --jq .status) in
    ahead | identical) ;;
    *) parents=("$current" "$base") ;;
  esac
fi

commit=$(printf '%s\n' "${parents[@]}" | jq -Rn --arg m "$message" --arg t "$tree" '{message: $m, tree: $t, parents: [inputs]}' |
  gh api "repos/$repo/git/commits" --input -)
sha=$(jq -r .sha <<<"$commit")
if [ "$(jq -r .verification.verified <<<"$commit")" != true ]; then
  echo "::error::Commit $sha is not signed ($(jq -r .verification.reason <<<"$commit")); not updating $branch"
  exit 1
fi

if [ -n "$current" ]; then
  gh api -X PATCH "repos/$repo/git/refs/heads/$branch" -f sha="$sha" -F force=false --silent
else
  gh api "repos/$repo/git/refs" -f ref="refs/heads/$branch" -f sha="$sha" --silent
fi
echo "Pushed signed commit $sha to $branch"
