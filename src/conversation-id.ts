import { createHash } from 'node:crypto';

// The namespace in Sent's conversation history reference (https://docs.sent.dm/reference/two-way-messaging#conversation-ids).
const NAMESPACE = '9f4e6a2c-0b1d-4c3e-8a5f-2d7e6c1b0a99';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// An RFC 4122 version 5 UUID: SHA-1 over the namespace bytes and the name.
export function uuidV5(name: string, namespace: string): string {
  const hash = createHash('sha1').update(Buffer.from(namespace.replace(/-/g, ''), 'hex')).update(name, 'utf8').digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// The id of the conversation between an account and a contact: one thread across every channel. Sent does not return it as a field.
export function conversationIdFor(customerId: string, contactId: string): string | null {
  const customer = customerId.toLowerCase();
  const contact = contactId.toLowerCase();
  return UUID.test(customer) && UUID.test(contact) ? uuidV5(`${customer}:${contact}`, NAMESPACE) : null;
}
