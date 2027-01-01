# Releasing `@abedmurrar/objection`

Releases are published to npm by GitHub Actions when a version tag is pushed. Nothing is published from a laptop.

## Versions

The package follows [semver](https://semver.org). `4.0.0` is the first stable release, after `4.0.0-alpha.0` and the `4.0.0-beta.N` prereleases. Releases use `npm run release -- patch` for fixes and `npm run release -- minor` for new features. A prerelease of the next version, like `npm run release -- 4.1.0-beta.0`, goes to `next`. Releases are made from `main`. A prerelease of the next major version can also be made from its branch, like `release/5.0`, and is pushed with `git push origin release/5.0 --follow-tags`, so that `main` keeps the current major version.

| Version                      | npm dist-tag | Install with                             |
| ---------------------------- | ------------ | ---------------------------------------- |
| prerelease (`4.0.0-alpha.1`) | `next`       | `npm install @abedmurrar/objection@next` |
| release (`4.0.0`)            | `latest`     | `npm install @abedmurrar/objection`      |

Breaking changes need a major version, including breaking changes to the TypeScript types.

## Changelog

Every change that users can notice gets a line under `## Unreleased` in [doc/release-notes/changelog.md](doc/release-notes/changelog.md), in the same commit as the change. Use the existing groups: `### Security`, `### Breaking changes` and `### What's new`. Breaking changes also get a section in [doc/release-notes/migration.md](doc/release-notes/migration.md) with a before and after.

The release script turns `## Unreleased` into `## <version> (<date>)`. The GitHub release gets the notes of that section.

## One-time setup

1. In the GitHub repository `abedmurrar/objection.js`, enable GitHub Actions (forks have them turned off).
2. On npmjs.com, signed in as [`abedmurrar`](https://www.npmjs.com/~abedmurrar), open the settings of `@abedmurrar/objection` and add a [trusted publisher](https://docs.npmjs.com/trusted-publishers): GitHub Actions, user `abedmurrar`, repository `objection.js`, workflow `release.yml`, no environment. Check "Allow npm publish" and leave "Allow npm dist-tag" unchecked. It works on GitHub-hosted runners, with npm 11.5.1 or later, which Node.js 24 has. A new trusted publisher must be used by a release within 2 days, or it expires and has to be created again.

The `release` workflow then publishes with a short-lived token that npm issues for that workflow run, so no npm token is stored in GitHub. Provenance is created for each release, which needs the repository to be public and the `repository` URL in `package.json` to stay `https://github.com/abedmurrar/objection.js`. The trusted publisher's fields are case-sensitive, and the workflow name includes `.yml`. Once publishing works this way, the package can be set to require 2FA and disallow tokens.

## Making a release

1. Make sure `main` has everything that should be released, and that CI is green on it.
2. Prepare the release. This bumps the version in `package.json`, dates the changelog, and makes a commit and a tag. It doesn't push anything, and it runs no checks: the `release` workflow runs lint, every test and the typings check before it publishes, and publishes nothing when they fail.

   ```sh
   npm run release -- 4.0.0-alpha.0   # an exact version
   npm run release -- prerelease      # 4.0.0-alpha.0 -> 4.0.0-alpha.1
   npm run release -- major           # 4.0.0-alpha.3 -> 4.0.0
   npm run release -- prerelease --dry-run
   ```

3. Push the commit and the tag:

   ```sh
   git push origin main --follow-tags
   ```

4. The `release` workflow runs all tests (SQLite, Postgres, MySQL 8.4 and MariaDB 10.6, 11.4 and 13.1, on Node.js 24 and 26), checks that the tag matches `package.json`, publishes to npm with provenance under the dist-tag from the table above, and creates the GitHub release. Release runs can finish out of order when several tags are pushed close together. A release older than npm's `latest` is published under the `previous` dist-tag, so that `latest` never goes back. The trusted publisher can't change dist-tags afterwards.

   The package is built in a job without any rights, as it runs the development packages. Another job gets the finished `.tgz` and publishes it, and is the only one that npm accepts. Keep it that way: don't add `npm ci` to the `publish` job.

The actions of the workflows are pinned to commits, with their version in a comment. To update one, take the commit of its tag from the action's repository.

If the workflow fails before publishing, fix the problem on `main`, delete the tag (`git push origin :refs/tags/v<version>` and `git tag -d v<version>`), and release the next version. A published version can't be republished.

## Releasing `@abedmurrar/objection-soft-delete`

The plugin in `packages/objection-soft-delete` has its own version and changelog (`packages/objection-soft-delete/CHANGELOG.md`). Its tests run with the tests of this package.

The first version is published by hand, because npm configures a trusted publisher on a package that exists:

```bash
cd packages/objection-soft-delete
npm publish --access public
```

Then, on npmjs.com, add a trusted publisher to the package: GitHub Actions, repository `abedmurrar/objection.js`, workflow `release-soft-delete.yml`.

After that, a release is: set the version in `packages/objection-soft-delete/package.json`, move the changelog's "Unreleased" entries under it, commit, then tag and push:

```bash
git tag objection-soft-delete-v1.0.1
git push origin main objection-soft-delete-v1.0.1
```

The `release-soft-delete` workflow runs the tests and publishes it with provenance.

## Releasing `@abedmurrar/objection-optimistic-lock`

The plugin in `packages/objection-optimistic-lock` has its own version and changelog (`packages/objection-optimistic-lock/CHANGELOG.md`). Its tests run with the tests of this package.

The first version is published by hand, because npm configures a trusted publisher on a package that exists:

```bash
cd packages/objection-optimistic-lock
npm publish --access public
```

Then, on npmjs.com, add a trusted publisher to the package: GitHub Actions, repository `abedmurrar/objection.js`, workflow `release-optimistic-lock.yml`.

After that, a release is: set the version in `packages/objection-optimistic-lock/package.json`, move the changelog's "Unreleased" entries under it, commit, then tag and push:

```bash
git tag objection-optimistic-lock-v1.0.1
git push origin main objection-optimistic-lock-v1.0.1
```

The `release-optimistic-lock` workflow runs the tests and publishes it with provenance.
