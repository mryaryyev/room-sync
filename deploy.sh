#!/usr/bin/env bash
# Deploys the demo on the server: main of this repo and of ../room-sync-next, then compose.
# Run from anywhere: ./deploy.sh
set -euo pipefail

# Everything runs inside main(): bash reads a script while running it, and `git pull` below
# may replace this file. A function is read in full before it starts.
main() {
  cd "$(dirname "$0")"
  local web=../room-sync-next
  local compose=(docker compose -f compose.prod.yml --env-file .env.production)

  for repo in . "$web"; do
    local branch
    branch=$(git -C "$repo" branch --show-current)
    if [ "$branch" != main ]; then
      echo "$repo is on '$branch': deploy only from main" >&2
      exit 1
    fi
    if [ -n "$(git -C "$repo" status --porcelain --untracked-files=no)" ]; then
      echo "$repo has local changes: commit them in the repo, not on the server" >&2
      exit 1
    fi
    git -C "$repo" pull --ff-only
  done

  # One image at a time: building both at once needs more memory than the server has free.
  # migrate builds room-sync:latest, which api, worker and simulator also run.
  "${compose[@]}" build migrate
  "${compose[@]}" build web
  "${compose[@]}" up -d --remove-orphans

  # Each build leaves the previous image untagged; about 0.5 GB each.
  docker image prune -f
  "${compose[@]}" ps
}

main "$@"
