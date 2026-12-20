#!/usr/bin/env bash
# Rebuilds the synthetic big PR's repository: Hono at its base commit, the PR on top (tag
# `reviewed`, what the reviewer saw), then the author's push after the review (tag `now`).
# Usage: evals/fix-check-big/synthetic/build.sh <empty or missing directory>
set -euo pipefail

BASE=e85c476c9122ce509be4d42e0f0500d45df02597
here="$(cd "$(dirname "$0")" && pwd)"
dir="${1:?the directory to build in}"

mkdir -p "$dir"
cd "$dir"
git init --quiet
git remote add origin https://github.com/honojs/hono.git
git fetch --quiet --depth 1 origin "$BASE"
git checkout --quiet -b feat/rate-limit FETCH_HEAD
git tag base
export GIT_COMMITTER_NAME="Avery Author" GIT_COMMITTER_EMAIL=avery@example.com
git am --quiet --committer-date-is-author-date "$here"/patches/pr/*.patch
git tag reviewed
git am --quiet --committer-date-is-author-date "$here"/patches/push/*.patch
git tag now
git diff --shortstat base reviewed
git diff --shortstat reviewed now
