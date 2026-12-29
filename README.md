# TPR app

A phone app for a Saturday tutoring program. After each session, tutors file a short progress report on every child they taught. The program's three divisions use those reports to take attendance, prepare modules and plan the next session. It replaces a process built on Google Forms, Sheets and AppSheet.

**[Try the demo](https://tpr-demo.cloudflrxxvii.workers.dev)**. Pick a role, no sign-in needed. Everyone in it is made up, and nothing you type leaves your browser.

![Four screens: a tutor's report, attendance, the day's overview and a module](docs/screens.png)

**Status:** built, and being prepared for its first pilot. It has only held made-up data so far.

## What it does

| Role | What they do |
|---|---|
| **Tutors** | Report on their own tutees, read this week's module, and send feedback. They can't see anyone else's tutees. |
| **DEE** | Takes attendance and finds a substitute when a tutor is absent. |
| **DLR** | Uploads module PDFs, writes objectives, and sees how each module went without tutees' names. |
| **ERDA** | Runs the term: people, tiers, groups, sessions, assessments, and the handover to the next team. |

- **Works offline.** Tutors can file reports and open assigned modules without internet. Reports send themselves later.
- **Places each child.** A report moves the tutee to the next lesson, or keeps them where they are. The last lesson in a tier waits for an assessment.
- **Made to be handed over.** Each term is copied from the last, people join with a code or QR, and the handover guide is inside the app.

## Problems worth a look

**One report, sent twice.** On weak internet, a phone can send a report, miss the reply and send it again. Every change has an ID made on the phone. The server saves that ID together with the change, so a repeat gets the first answer back. ([sync.ts](apps/web/src/sync.ts), [reports.ts](apps/api/src/reports.ts))

**All or nothing, without transactions.** The database driver sends each query as its own web request. A change that touches several tables, such as a report, its answers, the tutee's next lesson and the log, is therefore written as one SQL statement. ([deleteVersion.ts](apps/api/src/deleteVersion.ts) is the longest.)

**Access checked on every request.** Roles come from the database each time, never from the phone. The tests list the access table by hand, so a mistake in the code can't hide. A record you can't see gives the same answer as one that doesn't exist. ([access.ts](packages/shared/src/access.ts))

**A public demo with nothing to attack.** The demo runs the real API and a real Postgres inside the visitor's browser. There is no shared database to fill with abuse, and no server to protect. ([backend.ts](apps/demo/src/backend.ts))

**Backups that prove themselves.** Each backup is encrypted, then restored into a temporary database and compared record by record. ([db/backup](db/backup))

**Speed after years of use.** `npm run speed` fills a temporary database with 20 made-up terms, about 39,000 reports, and times 22 screens. On a laptop, the slowest took 0.06 seconds. Without the main indexes, some took over 0.2 seconds. These times leave out the network.

## Built with

- **App:** React, TypeScript, Vite, Dexie (IndexedDB) and a service worker
- **API:** Hono on Cloudflare Workers, with Zod checking every request
- **Data:** Postgres on Neon, and Cloudflare R2 for photos and PDFs
- **Sign-in:** Google, limited to one school's accounts, plus a PIN on each device
- **Tests:** Vitest with PGlite, so the API tests run on a real Postgres in memory

```
apps/web         the app
apps/api         the API
apps/demo        the public demo
packages/shared  rules and data shapes that both sides use
db               migrations, sample data and backups
```

## Run it

You need Node 22.19 or newer.

```
npm install
npm test
npm run demo
```

`npm run demo` opens the demo on http://localhost:5174 and needs no accounts.

To run the full app, you also need a Google client ID, a Neon database and a Cloudflare R2 bucket.

1. Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` and fill it in.
2. Put your bucket's name in `apps/api/wrangler.jsonc`, then run `npx wrangler login`.
3. Run `npm run db:migrate`, then `npm run db:seed` to add made-up people.
4. Run `npm run db:role -- tutor` to give your own account a role.
5. Run `npm run dev` and open http://localhost:5173.

## Privacy

The app is made to hold children's records, so this repository has only made-up people. Health notes, contacts and report text never go in logs. Family contact details open only when asked for, each opening is recorded, and they are never kept on a phone. When a term is no longer needed, it can be deleted for good.
