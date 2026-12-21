# Should I build a shared inbox on Sent or use a hosted helpdesk?

Use a hosted helpdesk if you need routing rules, reporting, SLAs, macros, bots or other channels, or if nobody on your team wants to run a server. Build on Sent, as in this example, if you already send through Sent, you want the inbox to be code you can read and change, and a small team replying in one place is the whole requirement. This page was written by the maintainers of this example, who have a stake in the second choice, so treat it as a starting list and check each vendor yourself. Every fact below was read from the page named on 2026-12-18. Where I did not read a fact it says "Not checked".

## What this example does and does not do

It does: one thread per phone number across SMS, WhatsApp and RCS; replies from a team with one person holding a thread; internal notes; template replies; a WhatsApp 24 hour window indicator; a blocked indicator with Sent's reason; read and unread; staff accounts with two roles; SQLite or Postgres; deploy files for Docker, Render and Vercel.

It does not do: routing rules or round robin assignment, SLAs or timers, reporting or dashboards, macros or canned replies, bots or AI replies, voice, email, social channels, a customer profile or CRM, per thread permissions, an audit trail, or a mobile app. It was not run against a real Sent account sending or receiving ([Limitations](limitations.md)).

## Hosted and open source options I read

| | Twilio Flex | Front | respond.io | wacrm (open source) | Kapso WhatsApp inbox (open source) |
| --- | --- | --- | --- | --- | --- |
| What it is | "A digital engagement center for sales and customer support teams" ([Flex docs](https://www.twilio.com/docs/flex)) | A shared inbox and ticketing product; the pricing page lists "Shared inbox and ticketing" among the Starter features ([pricing](https://front.com/pricing)) | A customer conversation platform with a team inbox ([home](https://respond.io/), [pricing](https://respond.io/pricing)) | "Self-hostable CRM template for WhatsApp: shared inbox, contacts, sales pipelines, broadcasts, and no-code automations" ([README](https://github.com/ArnasDon/wacrm)) | "Open source Inbox for the official WhatsApp Cloud API" ([README](https://github.com/gokapso/whatsapp-cloud-inbox)) |
| SMS | The admin guide has a "Manage Conversations SMS addresses" page ([admin guide](https://www.twilio.com/docs/flex/admin-guide)) | Starter lists a single channel type, Professional and Enterprise list "email, SMS, social, WhatsApp" ([pricing](https://front.com/pricing)) | The pricing page lists SMS through connected providers such as Twilio and Telnyx ([pricing](https://respond.io/pricing)) | Not checked | Not checked |
| WhatsApp | The admin guide has a "Manage Conversations WhatsApp addresses" page. Pricing FAQ: session messages are included in the license, template messages are charged separately ([Flex pricing](https://www.twilio.com/en-us/flex/pricing)) | Native WhatsApp channel add-on on Professional and Enterprise, "Meta-billed WhatsApp costs + 20% admin fee" ([pricing](https://front.com/pricing)) | The pricing page links a WhatsApp pricing calculator ([pricing](https://respond.io/pricing)) | Yes, through the official Business API ([README](https://github.com/ArnasDon/wacrm)) | Yes, through Kapso and the Cloud API ([README](https://github.com/gokapso/whatsapp-cloud-inbox)) |
| Pricing model as published | Per monthly active user ($35 starting, plus metered usage), per named user (starting at $150 a month) or per active user hour (starting at $1), page "current as of December 2026" ([Flex pricing](https://www.twilio.com/en-us/flex/pricing)) | Per seat per month: Starter $25 (up to 10 seats), Professional $65, Enterprise $105, shown as billed annually ([pricing](https://front.com/pricing)) | Plans by month with a monthly active contact limit: Starter $79 a month and Growth $159 a month were shown. The contact tier behind those numbers was not checked ([pricing](https://respond.io/pricing)) | MIT license, free to run. Needs its own Supabase project ([README](https://github.com/ArnasDon/wacrm)) | MIT license, free to run. Needs a Kapso account and API key ([README](https://github.com/gokapso/whatsapp-cloud-inbox)) |
| Built on Sent | No | No | No | No | No |

Prices change. The ones above are what each page showed on 2026-12-18, copied as written, and I did not check taxes, minimums, contracts or what a given team's real bill would be.

## Twilio Flex, in particular

Flex is a contact center: its docs cover voice, routing, queues, IVR and reporting as well as messaging. If you want an inbox only, it is a large tool. Its pricing page says Flex's user fee covers the Flex platform only, and that messaging, numbers and other Twilio products are billed separately at standard rates on the user plus usage plan.

On whether Flex is going away: I found no end-of-life notice for Flex as a product. The pages I read list end-of-life dates by Flex UI version ([EOL reference](https://www.twilio.com/docs/flex/flex-ui-eol-reference), updated 2026-12-03, where 2.19.x was marked Supported) and an end of support for the Flex Mobile beta ([changelog dated 2025-09-30](https://www.twilio.com/en-us/changelog/flex-mobile-eos)). That is what I read, not a promise about the future. Check Twilio's own pages before you decide.

## When a hosted tool is the better choice

- You need routing rules, SLAs, reporting, macros, bots or an audit trail. This example has none of them.
- You need email, social channels, voice or live chat in the same inbox.
- More than a handful of people reply, or you need per thread permissions.
- Nobody wants to run a server, patch a database or watch a webhook.
- You need a vendor to be accountable for uptime.
- You are not on Sent. This example talks to Sent's API and to nothing else.

## When building on Sent makes sense

- You already send SMS, WhatsApp and RCS through Sent and want replies in the same place, with Sent's own reasons for a blocked message shown as they are.
- You want the rules (the WhatsApp window, opt out, template replies) in code you can read and test, and you can run a small server.
- You want to change the inbox: add a field, a rule, another store.
- You need the data in your own database.

## Open source inboxes that are not on Sent

wacrm and Kapso's inbox are free to run but are built for other WhatsApp connections (Supabase and the Business API directly, and Kapso's platform). Kapso's README says its inbox is "a shared, single-team app" with one shared credential for everyone; wacrm's lists team accounts with roles. I read both READMEs and did not run either, so I say nothing about how well they work. If you do not use Sent, one of them may fit better than this example.

Two more open source inboxes, read on 2026-12-21 and not run. `zavudev/zavu-inbox` describes itself as an "open source business phone and shared inbox, built on the Zavu API", for SMS, WhatsApp, email, Telegram, Instagram and Messenger, with assignment, internal notes, saved replies and tasks, under Apache-2.0 ([README](https://github.com/zavudev/zavu-inbox)). It uses Zavu's API, not Sent's. Chatwoot's README calls it "the modern customer support platform, an open-source alternative to Intercom, Zendesk, Salesforce Service Cloud etc." ([README](https://github.com/chatwoot/chatwoot)). I did not check which channels Chatwoot supports for SMS or WhatsApp, its price for a hosted plan, or how it handles opt out.

## What I did not check

I did not read: the SMS support of wacrm, Kapso's inbox or Chatwoot; the price of Respond.io's contact tiers or of WhatsApp conversations at Twilio, Front or Respond.io; any vendor's data residency, uptime or terms; Zendesk, Intercom or any other helpdesk; how any of them handle opt out. Sent's own pricing is not covered here either.
