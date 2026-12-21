# How do I stop two teammates answering the same customer?

Give every thread one holder. In this inbox a teammate takes a thread, replying to a thread someone else holds asks "take it over?" first, and taking is a compare and set, so two people pressing Take at the same moment get one winner and a message telling the other to open the thread again.

## What the inbox does

A thread has one holder at a time. Take, Release and Assign set the holder. An agent can take a free thread and release or hand over one they hold, and an admin can do any of it.

Replying to a free thread claims it. Replying to a thread someone else holds asks for an explicit take over first, so nobody answers over a colleague by accident.

Each reply carries a request id, and the same id is never sent twice, so a double click or a retry does not send the same text two times.

Internal notes stay inside the app. They are never sent to the contact.

## What it does not do

Read state is shared, not per person, and the browser polls every few seconds, with no push. Two people looking at the same free thread may not see each other until the next poll.

There is no round robin, no routing rules and no timers. The [comparison](shared-inbox-or-hosted-helpdesk.md) says when a hosted helpdesk is the better choice for that. [Limitations](limitations.md) is the full list.

## Where it is in the code

`src/inbox.ts` holds the take, release, assign, note and reply rules, and [features](features.md) lists them as the user sees them.
