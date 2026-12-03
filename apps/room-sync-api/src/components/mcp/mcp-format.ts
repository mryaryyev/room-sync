import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ActiveBlock, BlockPreview, OverlappingHold } from '@app/operator';

/** An instant as local time at the property with its offset: '2026-12-07T14:00+09:00'. */
export function localTime(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  const offset = (get('timeZoneName') ?? 'GMT').replace('GMT', '') || '+00:00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}${offset}`;
}

/** Tool output: JSON text the model reads. */
export function toolResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] };
}

/** A tool error the model can act on (the user-facing message only, never a stack trace). */
export function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

const hold = (h: OverlappingHold, tz: string) =>
  `${h.kind === 'STAY' ? `stay ${h.booking ? `${h.booking.channel} ${h.booking.externalId}` : ''}` : `block ${h.reason}`}` +
  ` ${localTime(h.start, tz)} – ${localTime(h.end, tz)}`;

/** The sentence the person confirms; the same facts the tool returns. */
export function describeBlock(p: BlockPreview): string {
  const tz = p.timezone;
  const what = p.reason === 'MAINTENANCE' ? 'maintenance' : 'stop-sell';
  const lines = [
    `Block room ${p.room.number} (${p.room.roomType}) for ${what}`,
    `from ${localTime(p.start, tz)} to ${localTime(p.end, tz)} (${tz}).`,
  ];
  if (p.overlapping.length > 0) {
    lines.push(`The room is not free: ${p.overlapping.map((h) => hold(h, tz)).join('; ')}.`);
  } else {
    lines.push('No stay or block in that time.');
  }
  lines.push(
    p.channels.length > 0
      ? `${p.channels.length} channel(s) get an inventory update: ${p.channels.join(', ')}.`
      : 'No channel receives inventory updates.',
  );
  return lines.join(' ');
}

export function describeRelease(b: ActiveBlock, channels: string[]): string {
  const tz = b.timezone;
  return (
    `Release block ${b.id}: room ${b.room.number} (${b.room.roomType}), ${b.reason}, ` +
    `${localTime(b.start, tz)} – ${localTime(b.end, tz)} (${tz}). The room goes back on sale` +
    (channels.length > 0
      ? ` and ${channels.length} channel(s) get an update: ${channels.join(', ')}.`
      : '.')
  );
}
