# RELEASE.md: how a version reaches the customers

```text
merge to main -> tests -> one build per environment -> staging -> smoke test, two companies kept apart
   Ismail Ahmed approves -> 10 percent of production -> smoke test of that version -> 100 percent -> smoke test
   (anything fails after the 10 percent: the old version comes back by itself)
```

It runs only while the repository variable `STEP_21_RELEASES` is `on`. The very first deploy of each environment is made by hand (`SETUP.md`).

## Before a merge

- [ ] `package.json` has a new version, and `CHANGELOG.md` says what changes for a user
- [ ] A database change only **adds**, and is applied by hand first: `node scripts/migrate.mjs --staging`, later `--production`
- [ ] A changed tool was tried again in Claude and ChatGPT

## Which version is live?

`npm run release -- production status`, or the page `/version` of the server.

## Rollback

```powershell
npm run release -- production rollback
node scripts/smoke.mjs production --version <the ID it printed>
```

It takes back the code only: not the data, database changes or secrets. Cloudflare refuses it when a Durable Object class was added or removed in between.
Then fix or revert the change in git, or the next merge releases it again.

## Releases and practice

| Release | Commit | Version | Date | What was seen |
| --- | --- | --- | --- | --- |
| 1.1.0 | `8058dc8` | `ecf88ce3-9891-45d1-b54e-21a56f658a93` | 2027-01-01 | All jobs green. But production did not wait for an approval: GitHub has none on record, so the reviewer rule was not in force |
| 1.1.1 | `d7eaed5` | `7448c40d-2da2-4560-9476-d0cca3792321` | 2027-01-01 | All jobs green. Again no approval |
| 1.1.2 | `5e869bd` | `8dc80981-0dcd-4545-87ff-e9d3beef17b5` | 2027-01-01 | All jobs green. Again no approval, so the rule is not in force on `inventory-production` |
| 1.1.3 | `8fd7077` | `f9ad8502-c056-4017-a656-7e928e106aca` | 2027-01-02 | All jobs green, and the smoke test passed at 10 and at 100 percent. Still no approval: on the settings page "Required reviewers" turned out not to be ticked |
| 1.1.4 | `511ecbb` | `b71149e7-75dc-4d3f-824a-a14012863dc4` | 2027-01-02 | The rule works now: production waited about four minutes until Ismail Ahmed approved it. All jobs green |

| Practice rollback | Date | From | To | Newer version back |
| --- | --- | --- | --- | --- |
| 1 | 2027-01-02 | 1.1.3 `f9ad8502-c056-4017-a656-7e928e106aca` | 1.1.2 `8dc80981-0dcd-4545-87ff-e9d3beef17b5`, smoke test passed | 1.1.3 again, smoke test passed |
