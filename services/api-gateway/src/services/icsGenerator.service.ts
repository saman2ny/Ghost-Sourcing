/**
 * ============================================================================
 * RFC 5545 Calendar Invite (.ics) Generator (`icsGenerator.service.ts`)
 * ============================================================================
 * Security & Compliance:
 * - Strips \r and \n from all single-line properties (SUMMARY, LOCATION,
 *   ORGANIZER, ATTENDEE) to prevent header/CRLF injection.
 * - Escapes \, ;, , and converts newlines to literal \n in DESCRIPTION.
 * - Folds all lines to <= 75 UTF-8 octets using CRLF + single space (\r\n ).
 * - Delimits all lines strictly with CRLF (\r\n).
 * ============================================================================
 */

export interface IcsEventInput {
  uid: string;
  sequence: number;
  startsAt: string | Date;
  endsAt: string | Date;
  summary: string;
  description?: string | null;
  location?: string | null;
  organizerName?: string;
  organizerEmail?: string;
  attendeeEmail?: string;
  canceled?: boolean;
}

export function stripCrlf(value: unknown, max = 200): string {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function escapeIcsText(value: unknown, max = 1000): string {
  return String(value || '')
    .slice(0, max)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

function formatUtcTimestamp(input: string | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear().toString() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  );
}

/**
 * Fold a single RFC 5545 content line to <= 75 UTF-8 octets per physical line.
 */
export function foldIcsLine(line: string): string {
  const maxBytes = 75;
  if (Buffer.byteLength(line, 'utf8') <= maxBytes) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    const limit = parts.length === 0 ? maxBytes : maxBytes - 1; // leading space on continuation
    if (currentBytes + chBytes > limit && current.length > 0) {
      parts.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) parts.push(current);
  return parts.join('\r\n ');
}

export function generateInterviewIcs(input: IcsEventInput): string {
  const uid = stripCrlf(input.uid, 120) || `jobscout-${Date.now()}@jobscout.ai`;
  const summary = escapeIcsText(stripCrlf(input.summary, 160), 160);
  const location = escapeIcsText(stripCrlf(input.location || '', 240), 240);
  const description = escapeIcsText(input.description || '', 1000);
  const orgName = stripCrlf(input.organizerName || 'JobScout Scheduling', 80).replace(/["]/g, '');
  const orgEmail = stripCrlf(input.organizerEmail || 'no-reply@jobscout.ai', 120).replace(/[^a-zA-Z0-9._%+-@]/g, '');
  const attEmail = input.attendeeEmail
    ? stripCrlf(input.attendeeEmail, 120).replace(/[^a-zA-Z0-9._%+-@]/g, '')
    : '';

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//JobScout//Interview Scheduling//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${input.canceled ? 'CANCEL' : 'REQUEST'}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `SEQUENCE:${Math.max(0, Math.floor(Number(input.sequence || 0)))}`,
    `DTSTAMP:${formatUtcTimestamp(new Date())}`,
    `DTSTART:${formatUtcTimestamp(input.startsAt)}`,
    `DTEND:${formatUtcTimestamp(input.endsAt)}`,
    `SUMMARY:${summary}`,
  ];

  if (description) lines.push(`DESCRIPTION:${description}`);
  if (location) lines.push(`LOCATION:${location}`);
  lines.push(`ORGANIZER;CN="${orgName}":mailto:${orgEmail}`);
  if (attEmail) lines.push(`ATTENDEE;RSVP=TRUE:mailto:${attEmail}`);
  lines.push(`STATUS:${input.canceled ? 'CANCELLED' : 'CONFIRMED'}`);
  lines.push('END:VEVENT');
  lines.push('END:VCALENDAR');

  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
