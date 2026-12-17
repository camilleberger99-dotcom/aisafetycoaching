# Advocacy coaching match

The public site: clients tick what they need, answer only the questions their coaches ask, and send an intro request. Coach profiles come from the **Live** view of the **Coaches** table in Airtable, read once each time the site is rebuilt. Intro requests arrive through Netlify Forms and are emailed to the project address.

Nothing here runs a server, and the Airtable token never reaches visitors' browsers.

## What is in this folder

| Path | What it is |
| --- | --- |
| `site.config.json` | Your details for the legal pages, the coach form link, how long requests are kept. **Fill this in first.** |
| `src/index.html` | The matching page |
| `src/privacy.html`, `src/legal.html` | Privacy notice and mentions légales, filled from `site.config.json` |
| `src/catalog.json` | Services, commitments and option names. They must match the Airtable options exactly. |
| `src/sample-coaches.json` | Fictional coaches, used only for a local preview |
| `scripts/build.mjs` | Reads Airtable and writes the finished site into `dist/` |
| `netlify.toml` | Tells Netlify how to build the site |

## Set it up (about an hour, once)

Use the project email address for every account below, so the project can be handed over later.

### 1. Fill in `site.config.json`

Replace every value that starts with `TO FILL`. The production build stops if one is left, so incomplete legal pages never go online.

- `coachFormUrl`: the share link of your Airtable form.
- `operator`: your full legal name, SIRET, postal address (or domiciliation address) and the project email address. `displayName` is the first name the site uses, as in “Camille puts you in touch”.
- `retention.requestsMonths`: how long you keep intro requests. 12 is a reasonable default.

### 2. Create an Airtable token

1. In Airtable, open the developer hub: <https://airtable.com/create/tokens>.
2. Create a token named `Coaching match site`.
3. Add two scopes: `data.records:read` and `schema.bases:read`.
4. Under access, add only the **Coaching match** base.
5. Copy the token and keep it somewhere safe. You will paste it into Netlify; never put it in this folder.
6. Note the base ID: open the base, and copy the part of the address that starts with `app` (for example `appAbC123xyz`).

The token can only read. Even if it leaked, nobody could change your data with it.

### 3. Put the folder on GitHub

1. Create a GitHub account, then a new **private** repository named `coaching-match-site`.
2. On the repository page, choose **Add file > Upload files**, and drag in everything in this folder (the files and the `src` and `scripts` folders). Don't upload `dist`.
3. Commit.

### 4. Deploy on Netlify

1. Create a Netlify account (the free plan is enough).
2. Choose **Add new project > Import an existing project > GitHub**, authorise Netlify, and pick `coaching-match-site`. Netlify reads the build settings from `netlify.toml`.
3. Before deploying, add two environment variables:
   - `AIRTABLE_TOKEN`: the token from step 2
   - `AIRTABLE_BASE_ID`: the base ID from step 2
4. Deploy. The site gets an address like `something.netlify.app`; you can rename it under **Project configuration > Change project name**, or connect your own domain later.

### 5. Turn on intro requests

1. In Netlify, open **Forms** and enable form detection.
2. Trigger a new deploy (**Deploys > Trigger deploy > Deploy project**). The form `intro-request` then appears under Forms.
3. Under **Project configuration > Notifications > Emails and webhooks**, add a **form submission notification** for `intro-request`, sent to the project address.
4. Send yourself a test request from the live site, check the email, then delete the test under Forms.

## Day to day

**A coach is approved or changed in Airtable.** The site doesn't update by itself. In Netlify, choose **Deploys > Trigger deploy > Deploy project**. The footer shows the date of the last update.

**An intro request arrives.** You get an email with the client's name and email, the coach, their needs, their answers and, if the coach asked, their views. Forward what the coach needs, introduce them, and delete the request from Netlify Forms after the period set in `retention.requestsMonths`.

**Credits.** The free plan includes 300 credits a month. Each production deploy uses 15, so about 20 deploys a month; a commit on GitHub also triggers one. Form submissions are free. Group your changes, and check usage under **Team settings > Billing** if in doubt.

**A build fails.** Open the failed deploy in Netlify and read the log. The build script says what is wrong in plain words: a missing environment variable, a `TO FILL` left in the config, an Airtable field or option it doesn't recognise. Lines starting with `WARNING` don't stop the build but point at something to fix in Airtable, such as a misspelt option a coach who ticked no language for accent coaching, or one who left their AI safety background empty.

## Changing option lists

- **Programs, readings, pledges, languages**: change them in Airtable only. The build reads the options from the base, so clients see the same lists as coaches.
- **Services, commitments, pricing, exclusions, organisation types**: these exist in Airtable *and* in `src/catalog.json`. Rename them in both places, with exactly the same spelling, or the build warns that it doesn't recognise the option.

## Preview on your own computer

With Node.js 20 or later installed, run `node scripts/build.mjs` in this folder, then open `dist/index.html` in a browser. Without an Airtable token it uses the fictional sample coaches and shows a yellow banner. Intro requests can't be sent from a local preview.
