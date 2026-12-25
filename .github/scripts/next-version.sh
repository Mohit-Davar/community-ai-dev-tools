#!/usr/bin/env bash
# Prints the version to release from HEAD, or nothing when the action itself
# hasn't changed since the last release.
#
# "!" or BREAKING CHANGE bumps the major version, feat the minor, the rest the patch.
set -euo pipefail

last=$(git tag --list 'v[0-9]*.[0-9]*.[0-9]*' --sort=-v:refname | head -n 1)
if [ -z "$last" ]; then
  echo "v1.0.0"
  exit
fi

# The tag is on a build commit beside the branch, so start from where they split
base=$(git merge-base "$last" HEAD)
range=("$base..HEAD" -- src action.yml package.json bun.lock)
subjects=$(git log --format=%s "${range[@]}")
if [ -z "$subjects" ]; then
  exit
fi

IFS=. read -r major minor patch <<<"${last#v}"
if grep -qE '^[a-z]+(\([^)]*\))?!:' <<<"$subjects" ||
  grep -q '^BREAKING CHANGE:' <<<"$(git log --format=%b "${range[@]}")"; then
  echo "v$((major + 1)).0.0"
elif grep -qE '^feat(\([^)]*\))?:' <<<"$subjects"; then
  echo "v$major.$((minor + 1)).0"
else
  echo "v$major.$minor.$((patch + 1))"
fi
