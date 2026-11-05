# GitHub Release consistency

The authoritative package version is `package.json.version` on `main`.

1. Update the plugin code, `package.json` version, and the **first** `CHANGELOG.md` section in a branch.
2. Merge the version's code into `main`. The release workflow checks that the corresponding `vX.Y.Z` tag exists and that its commit belongs to `main` history.
3. Create and push an annotated version tag `vX.Y.Z` that points to the release's actual commit. It must match `main`'s `package.json.version`. If the tag already exists, **do not move or recreate it**.
4. The `Sync latest GitHub Release` workflow runs on `main` and version-tag pushes. It validates the changelog, aligns the version label in the README, creates missing GitHub Releases using changelog notes, and explicitly marks the release as Latest. The operation is idempotent.
5. **The existing npm publication workflow stays unchanged.** Its tag-push, GitHub Release and manual triggers remain enabled, with a version-exists check to prevent trying to republish an immutable npm version. Camera.UI reads npm; GitHub Releases show the corresponding code and changelog. GitHub Actions events created using the repository `GITHUB_TOKEN` may not trigger other workflows; therefore a newly pushed version tag remains the normal npm trigger.

If a tag was created before the code was merged into `main`, merge the matching code first. The next `main` push (or a manual workflow dispatch) can then backfill its GitHub Release. A failure is preferable to publishing a Release whose source differs from `main`.

Historical changelog entries and older GitHub Releases are intentionally preserved. Never overwrite tags or amend published history just to update the Latest label.
