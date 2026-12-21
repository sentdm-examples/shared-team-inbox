# What happens when a customer texts STOP in a shared inbox?

Sent stops delivering to that contact on every channel, and this inbox shows an opted out banner and removes the reply form until a START arrives. The inbox learns of it from the `contact.opt_out` event.

## What the thread shows

The thread shows an opted out banner and offers no reply on any channel. A send that Sent withheld shows as `FILTERED` with the code `BUSINESS_004`. The inbox can also learn of an opt out from that `message.filtered` event, or from a Refresh of the thread that reads the contact's `opt_out`.

A START lifts it once Sent sends `contact.opt_in`, and the banner goes away and the reply form comes back.

## What was and was not observed

On 2026-12-21 a real handset sent STOP and then START on SMS, and the events arrived as described above. An opt out on WhatsApp was not observed.

A STOP message is not treated as a reply by the SMS, RCS and auto-detect rule. Custom opt out keywords set in your Sent dashboard are not known to the window rule here, so the thread learns of them from the contact event or from Refresh this thread. [Limitations](limitations.md) has the full list.

See also [How do I show why a message was blocked?](how-do-i-show-why-a-message-was-blocked.md) and the [FAQ](faq.md).
