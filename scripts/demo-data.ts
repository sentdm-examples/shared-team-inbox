import type { MockSeed, SeedMessage, SeedTemplate } from './mock-sent';

// Fictional data for the offline demo: Maple Street Dental, numbers in the 212 555 01xx range reserved for fiction.
// The org's own numbers are +12125550100 (SMS) and +12125550101 (WhatsApp).

export interface DemoContact {
  phone: string;
  scenario: string;
  // The person label the demo runner sets on the thread in the app.
  label: string;
}

export const DEMO_CONTACTS: DemoContact[] = [
  { phone: '+12125550102', scenario: 'reschedule-unread', label: 'Maria Lopez' },
  { phone: '+12125550103', scenario: 'whatsapp-open', label: 'Daniel Okafor' },
  { phone: '+12125550104', scenario: 'whatsapp-closed', label: 'Priya Raman' },
  { phone: '+12125550105', scenario: 'sms-blocked', label: 'Tom Becker' },
  { phone: '+12125550106', scenario: 'opted-out', label: 'Grace Chen' },
  { phone: '+12125550107', scenario: 'rcs', label: 'Luis Herrera' },
  { phone: '+12125550108', scenario: 'two-channels', label: 'Aisha Bello' },
  { phone: '+12125550109', scenario: 'closed', label: 'Ken Watanabe' },
  { phone: '+12125550110', scenario: 'html-text', label: 'Sofia Rossi' },
  { phone: '+12125550111', scenario: 'media-only', label: 'Noah Adams' },
  { phone: '+12125550112', scenario: 'multi-line', label: 'Elena Petrova' },
  { phone: '+12125550113', scenario: 'new-patient', label: 'Marcus Reed' },
  { phone: '+12125550114', scenario: 'insurance', label: 'Hannah Berg' },
  { phone: '+12125550115', scenario: 'billing', label: 'Omar Haddad' },
  { phone: '+12125550116', scenario: 'directions', label: 'Chloe Martin' },
];

export const DEMO_TEMPLATES: SeedTemplate[] = [
  {
    name: 'appointment_reminder',
    category: 'UTILITY',
    status: 'APPROVED',
    channels: ['sms', 'whatsapp', 'rcs'],
    body: 'Hi {{customer_name}}, this is Maple Street Dental. Your appointment is on {{appointment_time}}. Reply here if you need to change it.',
    variables: [
      { name: 'customer_name', sample: 'Maria' },
      { name: 'appointment_time', sample: 'Tuesday at 10:00 AM' },
    ],
  },
  {
    name: 'reopen_conversation',
    category: 'UTILITY',
    status: 'APPROVED',
    channels: ['sms', 'whatsapp'],
    body: 'Hi {{customer_name}}, this is {{business_name}}. We are following up on your message. Reply here and a person will answer.',
    variables: [
      { name: 'customer_name', sample: 'Maria' },
      { name: 'business_name', sample: 'Maple Street Dental' },
    ],
  },
  {
    name: 'reschedule_offer',
    category: 'UTILITY',
    status: 'APPROVED',
    channels: ['sms', 'whatsapp', 'rcs'],
    body: 'Hi {{customer_name}}, we can move your visit to {{new_time}}. Reply YES to confirm or tell us a time that works better.',
    variables: [
      { name: 'customer_name', sample: 'Maria' },
      { name: 'new_time', sample: 'Thursday at 2:30 PM' },
    ],
  },
  {
    name: 'thanks_for_visiting',
    category: 'UTILITY',
    status: 'APPROVED',
    channels: ['sms', 'whatsapp', 'mms'],
    body: 'Hi {{customer_name}}, thank you for visiting Maple Street Dental today. We hope to see you again soon.',
    variables: [{ name: 'customer_name', sample: 'Maria' }],
  },
  {
    name: 'new_patient_welcome',
    category: 'UTILITY',
    status: 'DRAFT',
    channels: ['sms'],
    body: 'Welcome to Maple Street Dental, {{customer_name}}. Please arrive 15 minutes early for your first visit.',
    variables: [{ name: 'customer_name', sample: 'Marcus' }],
  },
  {
    name: 'insurance_update',
    category: 'UTILITY',
    status: 'PENDING',
    channels: ['sms', 'whatsapp'],
    body: 'Hi {{customer_name}}, please send us your new insurance card before your next visit.',
    variables: [{ name: 'customer_name', sample: 'Hannah' }],
  },
];

const MIN = 60_000;
const BLOCKED_REASON = 'No open conversation with this contact. Send an approved template to start one before sending free-form content.';
const WINDOW_REASON = 'Only a template message can be sent outside the 24-hour customer service window';

export function demoSeed(now: number): MockSeed {
  const ago = (minutes: number) => now - minutes * MIN;
  const hours = (h: number) => h * 60;
  const days = (d: number) => d * 24 * 60;
  const messages: SeedMessage[] = [];

  const inbound = (phone: string, channel: SeedMessage['channel'], minutes: number, text: string) => {
    messages.push({ phone, direction: 'INBOUND', channel, text, status: 'RECEIVED', at: ago(minutes) });
  };
  const outbound = (phone: string, channel: SeedMessage['channel'], minutes: number, text: string, status = 'DELIVERED', extra: Partial<SeedMessage> = {}) => {
    messages.push({ phone, direction: 'OUTBOUND', channel, text, status, at: ago(minutes), ...extra });
  };
  const template = (phone: string, channel: SeedMessage['channel'], minutes: number, templateName: string, text: string, status = 'DELIVERED') => {
    outbound(phone, channel, minutes, text, status, { templateName });
  };

  // 1. Unread SMS, staff have not answered yet.
  const maria = '+12125550102';
  template(maria, 'sms', days(3), 'appointment_reminder', 'Hi Maria, this is Maple Street Dental. Your appointment is on Tuesday at 10:00 AM. Reply here if you need to change it.');
  inbound(maria, 'sms', days(3) - 25, 'Got it, thank you.');
  inbound(maria, 'sms', 12, 'Can I move my cleaning from Tuesday to Thursday?');

  // 2. WhatsApp, window open for about 21 more hours.
  const daniel = '+12125550103';
  inbound(daniel, 'whatsapp', days(2) + 90, 'Hello, do you take walk in patients for a broken filling?');
  outbound(daniel, 'whatsapp', days(2) + 80, 'Hello Daniel, yes. Come in any weekday before 4 PM and we will fit you in.', 'READ');
  inbound(daniel, 'whatsapp', days(1) + 30, 'I can come tomorrow at 3. Is that fine?');
  outbound(daniel, 'whatsapp', days(1) + 10, 'Yes, 3 PM tomorrow works. Please bring your insurance card.', 'READ');
  inbound(daniel, 'whatsapp', hours(3), 'Great, I am on my way now. Where do I park?');

  // 3. WhatsApp window closed, the last free-form reply was refused.
  const priya = '+12125550104';
  inbound(priya, 'whatsapp', days(3), 'Hi, do you have any Saturday openings?');
  outbound(priya, 'whatsapp', days(3) - 20, 'We do. Saturday at 9 AM or 11 AM are both free.', 'READ');
  inbound(priya, 'whatsapp', hours(30), 'Saturday at 9 AM works for me.');
  outbound(priya, 'whatsapp', hours(28), 'Great, you are booked for Saturday at 9 AM. See you then.', 'FAILED', { reasonCode: 'WHATSAPP_TEMPLATE_REQUIRED', reason: WINDOW_REASON });

  // 4. SMS contact who never replied, the free-form message was blocked.
  const tom = '+12125550105';
  template(tom, 'sms', days(12), 'appointment_reminder', 'Hi Tom, this is Maple Street Dental. Your appointment is on Monday at 9:00 AM. Reply here if you need to change it.');
  template(tom, 'sms', days(9), 'appointment_reminder', 'Hi Tom, this is Maple Street Dental. Your appointment is on Friday at 4:15 PM. Reply here if you need to change it.');
  outbound(tom, 'auto', days(2), 'Hi Tom, we missed you on Friday. Would you like to book another time?', 'BLOCKED', { reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', reason: BLOCKED_REASON });

  // 5. Opted out.
  const grace = '+12125550106';
  template(grace, 'sms', days(8), 'appointment_reminder', 'Hi Grace, this is Maple Street Dental. Your appointment is on Wednesday at 1:00 PM. Reply here if you need to change it.');
  inbound(grace, 'sms', days(5), 'STOP');
  outbound(grace, 'auto', days(1), 'Hi Grace, your results are ready. Call us when you can.', 'FILTERED', { reasonCode: 'BUSINESS_004', reason: 'The recipient has opted out of messages' });

  // 6. RCS in both directions.
  const luis = '+12125550107';
  template(luis, 'rcs', days(2) + 5, 'appointment_reminder', 'Hi Luis, this is Maple Street Dental. Your appointment is on Thursday at 8:30 AM. Reply here if you need to change it.', 'READ');
  inbound(luis, 'rcs', days(2), 'Tapped: Confirm');
  outbound(luis, 'rcs', days(2) - 10, 'Thank you Luis, you are confirmed for Thursday at 8:30 AM.', 'READ');
  inbound(luis, 'rcs', 95, 'Can my daughter come with me? She needs a checkup too.');
  outbound(luis, 'rcs', 80, 'Of course. We can book her right after you at 9:15 AM.', 'DELIVERED');
  inbound(luis, 'rcs', 75, 'Perfect, thanks.');

  // 7. One contact on two channels.
  const aisha = '+12125550108';
  inbound(aisha, 'sms', days(2), 'Hi, this is Aisha. I need to reschedule my cleaning.');
  outbound(aisha, 'sms', days(2) - 15, 'Hi Aisha, which day works best for you next week?');
  inbound(aisha, 'sms', days(2) - 40, 'Maybe Wednesday afternoon.');
  outbound(aisha, 'sms', days(2) - 55, 'Wednesday at 2 PM is open. Should I book it?');
  inbound(aisha, 'whatsapp', hours(5), 'Hello, I am writing from WhatsApp now. Yes, please book Wednesday at 2 PM.');
  outbound(aisha, 'whatsapp', hours(4) + 40, 'Done. You are booked for Wednesday at 2 PM.', 'READ');

  // 8. A closed conversation.
  const ken = '+12125550109';
  inbound(ken, 'sms', days(6), 'Hi, can I get a copy of my X-ray sent to my email?');
  outbound(ken, 'sms', days(6) - 30, 'Yes, we sent it to the email on file just now.');
  inbound(ken, 'sms', days(6) - 45, 'Got it, thank you.');
  outbound(ken, 'sms', days(6) - 50, 'You are welcome, Ken. Have a good week.');

  // 9. HTML looking text must render as plain text.
  const sofia = '+12125550110';
  inbound(sofia, 'sms', days(2), 'Hi, how much is a whitening treatment?');
  outbound(sofia, 'sms', days(2) - 20, 'Whitening is 199 dollars for one visit.');
  inbound(sofia, 'sms', hours(2), 'Is <b>this</b> price right? <script>alert(1)</script>');

  // 10. A WhatsApp message with no text, like a media only message.
  const noah = '+12125550111';
  inbound(noah, 'whatsapp', hours(2) + 10, 'Hi, my front tooth chipped last night.');
  outbound(noah, 'whatsapp', hours(2), 'Sorry to hear that, Noah. Can you send a photo so the dentist can look?', 'READ');
  inbound(noah, 'whatsapp', 40, '');

  // 11. A multi line body.
  const elena = '+12125550112';
  inbound(elena, 'sms', 200, 'Hello,\nI changed my insurance.\nNew provider: Northside Health\nMember ID is on the card I will bring.\nThanks');
  outbound(elena, 'sms', 185, 'Thanks Elena. Please bring the card to your next visit and we will update your file.');

  // 12. New patient asking questions over SMS.
  const marcus = '+12125550113';
  inbound(marcus, 'sms', days(1) + 200, 'Hi, I just moved here. Are you taking new patients?');
  outbound(marcus, 'sms', days(1) + 180, 'Welcome, Marcus. Yes, we are. A first visit takes about an hour.');
  inbound(marcus, 'sms', days(1) + 170, 'What do I need to bring?');
  outbound(marcus, 'sms', days(1) + 160, 'A photo ID, your insurance card if you have one, and a list of any medicines you take.');
  inbound(marcus, 'sms', days(1) + 150, 'Do you have anything on Monday morning?');
  outbound(marcus, 'sms', days(1) + 140, 'Monday at 8:45 AM is open. Shall I book it?');
  inbound(marcus, 'sms', 55, 'Yes please. Marcus Reed, date of birth March 3 1991.');

  // 13. WhatsApp insurance questions, window open.
  const hannah = '+12125550114';
  inbound(hannah, 'whatsapp', hours(9), 'Good morning. Does my plan cover a crown?');
  outbound(hannah, 'whatsapp', hours(8) + 40, 'Good morning Hannah. Which plan do you have?', 'READ');
  inbound(hannah, 'whatsapp', hours(8) + 20, 'Northside Health Silver.');
  outbound(hannah, 'whatsapp', hours(8), 'That plan covers about half of a crown. We can send you a written estimate.', 'READ');
  inbound(hannah, 'whatsapp', hours(7) + 50, 'Yes, please send the estimate.');
  outbound(hannah, 'whatsapp', hours(7) + 30, 'We will email it today.', 'READ');
  inbound(hannah, 'whatsapp', 150, 'Thank you. I got the email and it looks fine.');

  // 14. A billing question from nine days ago.
  const omar = '+12125550115';
  inbound(omar, 'sms', days(9), 'I think I was charged twice for my last visit.');
  outbound(omar, 'sms', days(9) - 25, 'Sorry about that, Omar. We are checking the account and will text you today.');
  outbound(omar, 'sms', days(9) - 240, 'We found the extra charge and refunded it. It will show up in 3 to 5 days.');
  inbound(omar, 'sms', days(8) + 300, 'Thanks for fixing it so fast.');

  // 15. A fresh WhatsApp message, four minutes old.
  const chloe = '+12125550116';
  inbound(chloe, 'whatsapp', days(4), 'Hi, what time do you close on Fridays?');
  outbound(chloe, 'whatsapp', days(4) - 10, 'We close at 5 PM on Fridays.', 'READ');
  inbound(chloe, 'whatsapp', 20, 'Is there a bus stop near the office?');
  outbound(chloe, 'whatsapp', 12, 'Yes, the number 14 stops right outside on Maple Street.', 'DELIVERED');
  inbound(chloe, 'whatsapp', 4, 'Perfect, see you at 2.');

  // More history on a few threads so that the list has some depth.
  template(daniel, 'whatsapp', days(7), 'appointment_reminder', 'Hi Daniel, this is Maple Street Dental. Your appointment is on Monday at 11:30 AM. Reply here if you need to change it.', 'READ');
  template(hannah, 'whatsapp', days(6), 'appointment_reminder', 'Hi Hannah, this is Maple Street Dental. Your appointment is on Friday at 3:00 PM. Reply here if you need to change it.', 'READ');
  template(marcus, 'sms', days(2), 'reschedule_offer', 'Hi Marcus, we can move your visit to Monday at 8:45 AM. Reply YES to confirm or tell us a time that works better.');
  template(ken, 'sms', days(6) + 120, 'thanks_for_visiting', 'Hi Ken, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(sofia, 'sms', days(10), 'thanks_for_visiting', 'Hi Sofia, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(elena, 'sms', days(5), 'appointment_reminder', 'Hi Elena, this is Maple Street Dental. Your appointment is on Tuesday at 2:00 PM. Reply here if you need to change it.');
  inbound(elena, 'sms', days(5) - 10, 'I will be there.');
  template(noah, 'whatsapp', days(8), 'appointment_reminder', 'Hi Noah, this is Maple Street Dental. Your appointment is on Thursday at 4:30 PM. Reply here if you need to change it.', 'READ');
  inbound(noah, 'whatsapp', days(8) - 20, 'See you Thursday.');
  template(omar, 'sms', days(14), 'appointment_reminder', 'Hi Omar, this is Maple Street Dental. Your appointment is on Tuesday at 9:30 AM. Reply here if you need to change it.');
  template(chloe, 'whatsapp', days(11), 'thanks_for_visiting', 'Hi Chloe, thank you for visiting Maple Street Dental today. We hope to see you again soon.', 'READ');
  template(aisha, 'sms', days(9), 'appointment_reminder', 'Hi Aisha, this is Maple Street Dental. Your appointment is on Tuesday at 11:00 AM. Reply here if you need to change it.');
  template(luis, 'sms', days(9), 'appointment_reminder', 'Hi Luis, this is Maple Street Dental. Your appointment is on Thursday at 8:30 AM. Reply here if you need to change it.');
  template(priya, 'whatsapp', days(15), 'appointment_reminder', 'Hi Priya, this is Maple Street Dental. Your appointment is on Monday at 3:00 PM. Reply here if you need to change it.', 'READ');
  template(daniel, 'sms', days(20), 'thanks_for_visiting', 'Hi Daniel, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(maria, 'sms', days(30), 'thanks_for_visiting', 'Hi Maria, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(hannah, 'sms', days(21), 'thanks_for_visiting', 'Hi Hannah, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(tom, 'sms', days(40), 'thanks_for_visiting', 'Hi Tom, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(grace, 'sms', days(35), 'thanks_for_visiting', 'Hi Grace, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(luis, 'rcs', days(25), 'thanks_for_visiting', 'Hi Luis, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(aisha, 'sms', days(28), 'thanks_for_visiting', 'Hi Aisha, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(chloe, 'sms', days(33), 'thanks_for_visiting', 'Hi Chloe, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
  template(noah, 'sms', days(18), 'thanks_for_visiting', 'Hi Noah, thank you for visiting Maple Street Dental today. We hope to see you again soon.');

  return {
    contacts: DEMO_CONTACTS.map((c) => ({
      phone: c.phone,
      optOut: c.scenario === 'opted-out',
      availableChannels: c.scenario === 'rcs' ? 'sms,whatsapp,rcs' : 'sms,whatsapp',
    })),
    messages,
    templates: DEMO_TEMPLATES,
  };
}
