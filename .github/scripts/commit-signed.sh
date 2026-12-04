#!/usr/bin/env bash
# Usage: commit-signed.sh <branch> <message>
# Commits the staged changes on top of HEAD and force-points <branch> at it. The commit is
# created through the GitHub API (not git push) so GitHub signs it as the token's bot.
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

commit=$(jq -nc --arg m "$message" --arg t "$tree" --arg p "$base" '{message: $m, tree: $t, parents: [$p]}' |
  gh api "repos/$repo/git/commits" --input -)
sha=$(jq -r .sha <<<"$commit")
if [ "$(jq -r .verification.verified <<<"$commit")" != true ]; then
  echo "::error::Commit $sha is not signed ($(jq -r .verification.reason <<<"$commit")); not updating $branch"
  exit 1
fi

if gh api "repos/$repo/git/ref/heads/$branch" --silent 2>/dev/null; then
  gh api -X PATCH "repos/$repo/git/refs/heads/$branch" -f sha="$sha" -F force=true --silent
else
  gh api "repos/$repo/git/refs" -f ref="refs/heads/$branch" -f sha="$sha" --silent
fi
echo "Pushed signed commit $sha to $branch"
