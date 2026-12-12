# Releasing and listing

## Published

- npm: `dsh-persistent-mode@0.1.0` — https://www.npmjs.com/package/dsh-persistent-mode
- GitHub: https://github.com/Matthew-Laplace/dsh-persistent-mode (topic `dsh-plugin`)
- DeepSeek Plugin Store submission: https://github.com/Ericwong5021/deepseek-plugin-store/issues/327

## Remaining: the awesome-dsh-plugin catalog

`awesome-dsh-plugin` is the catalog behind the community index that DSH's **Plugins → Discover** can add. Listing it requires a pull request that adds one file to
`awesome-dsh-plugin/awesome-dsh-plugin` at `data/plugins/Matthew-Laplace__dsh-persistent-mode.yml`.

The exact content is prepared in [`market/Matthew-Laplace__dsh-persistent-mode.yml`](market/Matthew-Laplace__dsh-persistent-mode.yml).

**Blocked until 2026-12-13 22:04 CST (repo age ≥ 1 day).** The catalog CI rejects a repository created less than one day before the PR. After that time:

```sh
gh repo fork awesome-dsh-plugin/awesome-dsh-plugin --clone
cp market/Matthew-Laplace__dsh-persistent-mode.yml awesome-dsh-plugin/data/plugins/
cd awesome-dsh-plugin
git checkout -b add-dsh-persistent-mode
git add data/plugins/Matthew-Laplace__dsh-persistent-mode.yml
git commit -m "Add Matthew-Laplace/dsh-persistent-mode"
git push origin add-dsh-persistent-mode
gh pr create --repo awesome-dsh-plugin/awesome-dsh-plugin \
  --title "Add Matthew-Laplace/dsh-persistent-mode" \
  --body "Adds Persistent mode for DSH. npm: dsh-persistent-mode, license MIT."
```

DSH Hub (dshhub.dev) indexes public repositories that carry the `dsh-plugin` topic on a daily crawl, so it needs no separate submission.

## Version notes

`npm stage` may stage a first publish (npm publishes the `0.0.0-stage` placeholder while the real version waits for 2FA approval). The 0.1.0 tarball became public without a manual approval in this release; if a later publish is staged, approve it from the npm website's Staged Packages tab.
