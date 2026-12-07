#!/usr/bin/env bash
# Manual release from this Mac, for when GitHub Actions cannot run (design D12, task 3.6).
#
# Usage:
#   scripts/release-local.sh --check    preflight only, builds nothing
#   scripts/release-local.sh X.Y.Z      preflight, build, tag, upload, then restore the files
#
# Needs the Tauri updater key in TAURI_SIGNING_PRIVATE_KEY (key text or a path to the key file)
# or TAURI_SIGNING_PRIVATE_KEY_PATH (a path), plus TAURI_SIGNING_PRIVATE_KEY_PASSWORD.
# The key file must be outside the repo. This script never prints the key or the password.
set -euo pipefail

TARGET="aarch64-apple-darwin"
BUMPED_FILES=(package.json package-lock.json Cargo.toml Cargo.lock src-tauri/tauri.conf.json)

die() {
  echo "release-local: $*" >&2
  exit 1
}

usage() {
  echo "Usage: scripts/release-local.sh --check | X.Y.Z" >&2
  exit 2
}

ok() {
  echo "  ok: $*"
}

ROOT="$(git rev-parse --show-toplevel)" || die "run this inside the repo"
cd "$ROOT"

# Prints the absolute physical path of an existing file.
abs_path() {
  local dir
  dir="$(cd "$(dirname "$1")" && pwd -P)"
  echo "$dir/$(basename "$1")"
}

check_key_file() {
  local file="$1"
  [[ -r "$file" ]] || die "the updater key file cannot be read"
  case "$(abs_path "$file")" in
    "$(pwd -P)"/*) die "the updater key file is inside the repo: move it outside" ;;
  esac
}

check_signing_key() {
  if [[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]]; then
    # The variable holds the key text or a path. Check the path case only.
    if [[ -f "$TAURI_SIGNING_PRIVATE_KEY" ]]; then
      check_key_file "$TAURI_SIGNING_PRIVATE_KEY"
    fi
  elif [[ -n "${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ]]; then
    check_key_file "$TAURI_SIGNING_PRIVATE_KEY_PATH"
    # tauri build reads TAURI_SIGNING_PRIVATE_KEY, which also accepts a path.
    export TAURI_SIGNING_PRIVATE_KEY="$TAURI_SIGNING_PRIVATE_KEY_PATH"
  else
    die "set TAURI_SIGNING_PRIVATE_KEY or TAURI_SIGNING_PRIVATE_KEY_PATH (the updater key)"
  fi
  ok "updater signing key found (not shown)"
  # Fail now, not after a long build. A key without a password needs the variable set to "".
  [[ -n "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD+set}" ]] ||
    die "set TAURI_SIGNING_PRIVATE_KEY_PASSWORD (use an empty value for a key without a password)"
  ok "updater key password variable set (not shown)"
}

preflight() {
  echo "Preflight:"
  [[ "$(git branch --show-current)" == "main" ]] || die "check out main first"
  ok "on main"
  [[ -z "$(git status --porcelain)" ]] || die "the working tree is not clean"
  ok "working tree clean"
  gh auth status >/dev/null 2>&1 || die "gh is not signed in: run 'gh auth login'"
  ok "gh signed in"
  git fetch --quiet origin main --tags || die "cannot fetch origin"
  [[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/main)" ]] || die "main differs from origin/main: pull or push first"
  ok "main matches origin/main"
  check_signing_key
  rustup target list --installed | grep -qx "$TARGET" || die "run 'rustup target add $TARGET'"
  ok "Rust target $TARGET installed"
}

restore_files() {
  local tracked
  tracked="$(git ls-files -- "${BUMPED_FILES[@]}")"
  if [[ -n "$tracked" ]]; then
    # shellcheck disable=SC2086 # file names have no spaces; split on purpose
    git checkout -- $tracked
    echo "Restored the version files to their committed state."
  fi
}

# Prints the one file in folder $1 that matches the glob pattern $2, or fails.
single_file() {
  local matches=()
  local f
  for f in "$1"/$2; do
    [[ -e "$f" ]] && matches+=("$f")
  done
  [[ ${#matches[@]} -eq 1 ]] || die "expected 1 file matching $2 in $1, found ${#matches[@]}"
  echo "${matches[0]}"
}

write_latest_json() {
  local version="$1" sig_file="$2" url="$3" notes_file="$4" out="$5"
  VERSION="$version" SIG_FILE="$sig_file" URL="$url" NOTES_FILE="$notes_file" node --input-type=module > "$out" <<'EOF'
import { readFileSync } from "node:fs";
const { VERSION, SIG_FILE, URL, NOTES_FILE } = process.env;
const latest = {
  version: VERSION,
  notes: readFileSync(NOTES_FILE, "utf8").trim(),
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  platforms: {
    "darwin-aarch64": { signature: readFileSync(SIG_FILE, "utf8").trim(), url: URL },
  },
};
console.log(JSON.stringify(latest, null, 2));
EOF
}

release() {
  local version="$1" tag="v$1"
  if git rev-parse -q --verify "refs/tags/$tag" >/dev/null || [[ -n "$(git ls-remote --tags origin "refs/tags/$tag")" ]]; then
    die "tag $tag already exists"
  fi

  trap restore_files EXIT
  node scripts/bump-version.mjs "$version"
  npm run tauri build -- --target "$TARGET"

  local target_dir bundle dmg tarball repo stage name asset_tar asset_dmg
  target_dir="$(cargo metadata --format-version 1 --no-deps | node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>console.log(JSON.parse(s).target_directory))')"
  bundle="$target_dir/$TARGET/release/bundle"
  dmg="$(single_file "$bundle/dmg" "*_${version}_aarch64.dmg")"
  tarball="$(single_file "$bundle/macos" "*.app.tar.gz")"
  [[ -f "$tarball.sig" ]] || die "no updater signature next to the .app.tar.gz (is createUpdaterArtifacts on?)"

  # Asset names without spaces, in the style tauri-action uses.
  repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
  stage="$(mktemp -d)"
  name="$(basename "$tarball" .app.tar.gz)"
  name="${name// /.}"
  asset_tar="${name}_aarch64.app.tar.gz"
  asset_dmg="$(basename "$dmg")"
  asset_dmg="${asset_dmg// /.}"
  cp "$dmg" "$stage/$asset_dmg"
  cp "$tarball" "$stage/$asset_tar"
  cp "$tarball.sig" "$stage/$asset_tar.sig"
  local last_tag notes_file
  last_tag="$(git tag --list 'v*' --sort=-v:refname | head -1 || true)"
  notes_file="$stage/release-notes.md"
  if [[ -n "$last_tag" ]]; then
    node scripts/resolve-release-notes.mjs --version "$version" --last-tag "$last_tag" > "$notes_file"
  else
    node scripts/resolve-release-notes.mjs --version "$version" > "$notes_file"
  fi
  write_latest_json "$version" "$tarball.sig" \
    "https://github.com/$repo/releases/download/$tag/$asset_tar" "$notes_file" "$stage/latest.json"

  git tag "$tag"
  git push origin "$tag"
  gh release create "$tag" --verify-tag --title "Activity Vault $tag" --notes-file "$notes_file" \
    "$stage/$asset_dmg" "$stage/$asset_tar" "$stage/$asset_tar.sig" "$stage/latest.json" ||
    die "the tag $tag is pushed but the release failed: fix the cause, then run gh release create again"
  echo "Released $tag: https://github.com/$repo/releases/tag/$tag"
}

[[ $# -eq 1 ]] || usage
case "$1" in
  --check)
    preflight
    echo "Preflight passed. Nothing was built."
    ;;
  *)
    [[ "$1" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || usage
    preflight
    release "$1"
    ;;
esac
