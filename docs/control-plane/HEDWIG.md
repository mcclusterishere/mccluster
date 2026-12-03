# Hedwig email automation (draft only)

This is a control-plane adapter, not a second backend and not a second Worker.
The canonical API remains Worker `mccluster` (`workers/mccluster`). Hedwig
(https://github.com/gabrilator/hedwig, MIT) is a self-hosted sequencer that
sends from mailboxes you already own. McCluster talks to it server-side only.

**Nothing in this integration can start a campaign or send mail.** Campaigns
are created as drafts. A person presses start in Hedwig. If organized outreach
is ever approved later, every send must still obey
`docs/control-plane/OUTREACH-CRM-INVARIANT.md`: the McCluster CRM is the
source of truth.

General research, not legal advice: cold email is regulated (CAN-SPAM, GDPR,
CASL). Get consent or a lawful basis and keep unsubscribe working.

## Hedwig on the HP (leave this install as it is)

Hedwig is already running on Matthew's HP (the Prime PC):

- App: `C:\Users\Mattm\apps\hedwig`
- URL: http://localhost:3000
- Node 22: `C:\Users\Mattm\apps\tools\node`
- MongoDB 7: `C:\Users\Mattm\apps\tools\mongodb`, data in `C:\Users\Mattm\apps\hedwig-data\db`
- Start again: `powershell -File C:\Users\Mattm\apps\start-hedwig.ps1`
- Login: `mattmccluster@gmail.com`. The password and `HEDWIG_MASTER_KEY` are in
  `C:\Users\Mattm\apps\hedwig\.env`. Never change the master key after a mailbox
  is connected, or that mailbox becomes unreadable.

The production Worker at `api.mccluster.org` cannot reach the HP's localhost.
For local use, run `npx --no-install wrangler dev` from `workers/mccluster` on
the HP with `HEDWIG_BASE_URL=http://127.0.0.1:3000`. Do not deploy this as a
live sender until Hedwig is reachable from a reviewed, approved location.

## Connect the sending mailbox (human step only)

1. Turn on 2-step verification on `mattmccluster@gmail.com` and create a Google
   app password.
2. Open http://localhost:3000 and sign in with the `.env` password.
3. Go to Mailboxes and connect `mattmccluster@gmail.com` over IMAP/SMTP,
   entering the app password in Hedwig's own form. Do not paste that password
   anywhere else.
4. Keep the daily limit low. New mailboxes start at 10 a day.

## Configure the Worker (server-side only)

- `HEDWIG_BASE_URL` — not a secret. For local HP use: `http://127.0.0.1:3000`.
- `HEDWIG_ACCESS_TOKEN` — `wrangler secret put` only, never committed. Hedwig
  has no static API key; MCP access tokens last 15 minutes, so a token-refresh
  step is still a follow-up. Until both values are set, the write and list
  routes return 503 `HEDWIG_NOT_CONFIGURED`.

## Routes (house owner only)

| Method | Path | Notes |
| --- | --- | --- |
| GET | /v1/outreach | Status only. Reports whether Hedwig is configured. `sends` is always false. |
| GET | /v1/outreach/campaigns | List campaigns |
| POST | /v1/outreach/campaigns | `{name, timezone?}` creates a DRAFT |
| GET | /v1/outreach/campaigns/stats | `?campaignId&from=YYYY-MM-DD&to=YYYY-MM-DD` |
| POST | /v1/outreach/campaigns/enroll | `{campaignId, contactIds[], confirm:true}` enrolls existing Hedwig research contacts into a stopped campaign |

Start, test-send and reply tools are blocked in the client allowlist. There is
no start route that sends.

Code: `workers/mccluster/src/outreach/hedwig.js`,
`workers/mccluster/src/outreach/router.js`, tests in
`workers/mccluster/test/outreach-hedwig.test.mjs`.
