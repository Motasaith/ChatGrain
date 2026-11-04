# ChatGrain: Work Plan for Approval

**Prepared:** 20 October 2026
**For:** CEO approval

---

## How this works

The work is split into **small batches, each half a day or less.** Approve one
batch at a time. When a batch is approved, the timer starts; it is delivered
within the agreed time, or reported back early with the reason. The next
batch is approved only after the previous one is delivered.

**Times assume one developer using Claude** (an AI coding assistant) to write,
test and review the code. Only working time is on the clock. Waiting on things
outside our control (a hosting provider setting up a server, DNS changes,
email domain verification) pauses the timer, and each pause is reported.

---

## Summary

| Batch | What it delivers | Time |
|---|---|---|
| **1** | Stop the outages | **3 h** |
| **2** | Alerts when anything breaks | **3 h** |
| **3** | ChatGrain on its own server | **4 h** |
| **4** | Faster answers | **2 h** |
| **5** | Ready for a second server | **3.5 h** |
| **6** | Automatic "low mode" under heavy load | **5 h** |
| **7** | Free and paid plans, with limits | **6 h** |
| **8** | Customer notifications and security updates | **4 h** |
| **9** | Dark mode | **3 h** |
| | **Total, all batches** | **33.5 h (about 4 working days)** |

**Recommended first approval: Batches 1 and 2 (6 hours).** They fix this
month's outages and make sure we hear about the next problem before a customer
does.

---

## Batch 1: Stop the outages (3 h)

This month ChatGrain went down without anyone noticing: the app restarted
2,000+ times on the wrong port, and the hosting provider switched the database
off.

| Task | Time |
|---|---|
| Fix the server setup: correct port, every process restarts by itself after a reboot, no leftover copies | 0.5 h |
| Stop the database from being switched off when idle | 0.5 h |
| Automatic daily database backups kept for 14 days, plus one test restore to prove they work | 1.5 h |
| Make the deploy stop with a clear message when the database or port is wrong, instead of failing silently | 0.5 h |

## Batch 2: Alerts when anything breaks (3 h)

The rule: **we find out before a customer tells us.**

| Task | Time |
|---|---|
| Turn on error tracking (Sentry) in production and prove it reports. The code already exists. | 0.5 h |
| Email alerts from Sentry: new errors, error spikes | 0.5 h |
| Uptime monitor: checks the site, the chat widget, the database and the worker every minute; emails on down and on recovery | 0.5 h |
| Server alerts: email when CPU, memory or disk stays high for 10 minutes | 1 h |
| Set up outbound email so tickets and alerts are actually delivered | 0.5 h |

Running cost: free tiers cover all of this at our size.

## Batch 3: ChatGrain on its own server (4 h)

The current server gets **only about 13% of the CPU it pays for** (the rest
goes to other customers of the hosting company), and it is shared with three
other apps.

| Task | Time |
|---|---|
| Move ChatGrain to a dedicated-CPU server near the database | 3 h |
| Load test: measure how many chats at once it handles | 1 h |

**Decision needed:** a new server, about $20 to $50 a month.

## Batch 4: Faster answers (2 h)

Answers take **10 seconds on average** today. Find where the time goes (AI
model, search, database) and fix the biggest part, for example a faster model
or showing the first words sooner.

## Batch 5: Ready for a second server (3.5 h)

Problems found while reviewing the code, which would break as soon as we add a
second server.

| Task | Time |
|---|---|
| Spam protection currently counts per server; move it to the database so two servers do not double the allowance | 1 h |
| The nightly cleanup runs once per worker; make it run once | 0.5 h |
| Website crawls take turns between customers, so one large crawl cannot hold up everyone else for hours | 1.5 h |
| Write down how to add a second server and load balancer, for when the load test says we need it | 0.5 h |

## Batch 6: Automatic "low mode" (5 h)

When the server is under strain, ChatGrain **automatically does less expensive
work** instead of slowing down for everyone, and returns to normal by itself.
**Paying customers are protected first.**

| Task | Time |
|---|---|
| Record server health every 15 seconds, with a live chart on the admin dashboard | 1.5 h |
| Switch automatically between Normal, Busy and Critical, with an email on each change and a manual override | 1.5 h |
| Busy: free plans' new crawls and voice wait. Critical: free-plan chat shows "busy, try again shortly" while paid plans keep full service | 1.5 h |
| Simulate overload and prove each level switches on and back off | 0.5 h |

## Batch 7: Free and paid plans, with limits (6 h)

**Today every customer has unlimited use, and every answer costs us money.**

What competitors do:

| | Free tier | When limits run out |
|---|---|---|
| **Chatbase** (closest competitor) | 50 messages a month, 1 agent, their branding; inactive agents deleted after 14 days. Paid $32 to $400 a month. | Buy extra messages ($40 per 1,000) |
| **Intercom Fin** | None, 14-day trial. $0.99 per resolved conversation plus seats. | Pay per use |
| **Tidio** | Chat widget only, no AI. AI is about $39 a month extra. | Upgrade |

Proposed for ChatGrain (numbers for the CEO to decide; prices left out, as
billing is not in this plan):

| | Free | Starter | Pro | Business |
|---|---|---|---|---|
| Messages a month | 100 | 2,000 | 10,000 | Custom |
| Agents | 1 | 2 | 5 | Custom |
| Remove "Powered by ChatGrain" | No | No | Yes | Yes |
| Protected in low mode | No | Yes | Yes | Yes |

| Task | Time |
|---|---|
| Plan definitions in one place | 1 h |
| Count messages per month; email at 80% and 100%; at the limit, the widget offers the contact form instead of an error | 2.5 h |
| Usage meter in the customer dashboard | 1 h |
| Pause free agents unused for 30 days (not deleted), with a warning email | 0.5 h |
| Admin can change a customer's plan or a single limit, recorded in the audit trail | 1 h |

## Batch 8: Customer notifications and security updates (4 h)

| Task | Time |
|---|---|
| New leads and tickets sent to customers by email and webhook (Slack, CRM) as they arrive | 2 h |
| Weekly summary email to customers: chats, leads, unanswered questions | 1 h |
| Update the 30 libraries with known security issues (1 critical), and add a weekly automatic check | 1 h |

## Batch 9: Dark mode (3 h)

Dark mode across the whole dashboard.

---

## Already done (for reference)

The admin dashboard was rebuilt in the last cycle: overview with charts,
per-customer pages, answer quality, visitors waiting on a person, maintenance
mode, CSV export, retention controls and audit details.

---

## Approval

Billing (Stripe) is deliberately left out of this plan.

| Approved | Batch | Time | Start | Due |
|---|---|---|---|---|
| ☐ | 1. Stop the outages | 3 h | | |
| ☐ | 2. Alerts when anything breaks | 3 h | | |
| ☐ | 3. Own server (needs $20 to $50 a month) | 4 h | | |
| ☐ | 4. Faster answers | 2 h | | |
| ☐ | 5. Ready for a second server | 3.5 h | | |
| ☐ | 6. Automatic low mode | 5 h | | |
| ☐ | 7. Free and paid plans (limits to be decided) | 6 h | | |
| ☐ | 8. Notifications and security updates | 4 h | | |
| ☐ | 9. Dark mode | 3 h | | |

**Approved by:** ______________________  **Date:** ____________

---

*Competitor figures from [Chatbase pricing](https://www.chatbase.co/pricing),
[a Chatbase free plan summary](https://costbench.com/software/ai-chatbot-platforms/chatbase/free-plan/),
[Intercom pricing](https://www.intercom.com/pricing) and
[a Tidio comparison](https://boei.help/blog/best-free-ai-chatbots/), checked
20 October 2026. Prices change often.*
